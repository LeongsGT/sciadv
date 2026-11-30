import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import type { ContextoRequisicao } from '../auth/contexto.js';
import { decifrar } from '../cifra.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { Asaas, ErroAsaas, statusCobranca, statusNota, type CobrancaAsaas, type NotaAsaas } from './asaas.js';

// Cobranças e notas em aberto são consultadas no Asaas a cada 30 minutos (o app, no computador
// do escritório, não recebe os avisos do Asaas pela internet).
const INTERVALO_MS = Number(process.env.SCIADV_COBRANCA_INTERVALO_MS) || 30 * 60 * 1000;

type Config = { chave: string; ambiente: 'producao' | 'sandbox' };

/** Converte erros do Asaas em mensagem para a tela. */
export async function amigavel<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof ErroAsaas) throw new BadRequestException(erro.message);
    throw erro;
  }
}

/** Só quem tem a permissão "financeiro" (o banco também barra pela RLS). */
export function comGestao<T>(banco: BancoService, ctx: ContextoRequisicao, fn: (c: pg.PoolClient) => Promise<T>) {
  return banco.comEscritorio(ctx, async (c) => {
    await exigirPermissao(c, 'financeiro', 'Você não tem permissão para o financeiro. Fale com o sócio administrador.');
    return fn(c);
  });
}

/** Configuração do Asaas do escritório atual (dentro de uma conexão já aberta). */
export async function configAsaas(c: pg.PoolClient): Promise<Config | null> {
  const r = (await c.query<{ asaas_chave_cifrada: string | null; asaas_ambiente: 'producao' | 'sandbox' }>(
    'select asaas_chave_cifrada, asaas_ambiente from app.config_cobranca')).rows[0];
  if (!r?.asaas_chave_cifrada) return null;
  try {
    return { chave: decifrar(r.asaas_chave_cifrada, 'asaas'), ambiente: r.asaas_ambiente };
  } catch {
    return null;
  }
}

const FORMA_PAGAMENTO: Record<string, string> = { PIX: 'pix', BOLETO: 'boleto', CREDIT_CARD: 'cartao', DEBIT_CARD: 'cartao', TRANSFER: 'transferencia', DEPOSIT: 'transferencia' };

@Injectable()
export class CobrancasService {
  private readonly log = new Logger('Cobrancas');

  constructor(private readonly banco: BancoService) {}

  /**
   * Consulta no Asaas as cobranças e notas em aberto e atualiza o SciAdv: cobrança paga dá baixa
   * no lançamento (e gera os repasses da divisão de honorários); nota autorizada ganha número e PDF.
   * Lê tudo, fecha a conexão, consulta a internet e só então grava (o banco aceita uma conexão por vez).
   */
  async atualizarPendentes(opcoes: { escritorioId?: string; forcar?: boolean } = {}) {
    const intervalo = opcoes.forcar ? 0 : INTERVALO_MS;
    const { cobrancas, notas } = await this.banco.comoSistema(async (c) => {
      const filtro = 'and ($1::uuid is null or x.escritorio_id = $1) and (x.consultado_em is null or x.consultado_em < now() - $2 * interval \'1 millisecond\')';
      const cobrancas = (await c.query<{ id: string; escritorio_id: string; externo_id: string; lancamento_id: string; cifrada: string; ambiente: 'producao' | 'sandbox' }>(
        `select x.id, x.escritorio_id, x.externo_id, x.lancamento_id, cfg.asaas_chave_cifrada cifrada, cfg.asaas_ambiente ambiente
           from app.cobrancas x join app.config_cobranca cfg on cfg.escritorio_id = x.escritorio_id and cfg.asaas_chave_cifrada is not null
          where x.status in ('pendente', 'vencida') ${filtro}
          order by x.consultado_em nulls first limit 100`, [opcoes.escritorioId ?? null, intervalo])).rows;
      const notas = (await c.query<{ id: string; escritorio_id: string; externo_id: string; cifrada: string; ambiente: 'producao' | 'sandbox' }>(
        `select x.id, x.escritorio_id, x.externo_id, cfg.asaas_chave_cifrada cifrada, cfg.asaas_ambiente ambiente
           from app.notas_fiscais x join app.config_cobranca cfg on cfg.escritorio_id = x.escritorio_id and cfg.asaas_chave_cifrada is not null
          where x.status = 'processando' and x.provedor = 'asaas' and x.externo_id is not null ${filtro}
          order by x.consultado_em nulls first limit 100`, [opcoes.escritorioId ?? null, intervalo])).rows;
      return { cobrancas, notas };
    });
    if (!cobrancas.length && !notas.length) return { pagas: 0, notas: 0 };

    const cliente = (cifrada: string, ambiente: 'producao' | 'sandbox') => new Asaas(decifrar(cifrada, 'asaas'), ambiente);
    const respostasCobranca: { id: string; lancamento_id: string; r: CobrancaAsaas | null }[] = [];
    for (const cb of cobrancas) {
      try {
        respostasCobranca.push({ id: cb.id, lancamento_id: cb.lancamento_id, r: await cliente(cb.cifrada, cb.ambiente).cobranca(cb.externo_id) });
      } catch (erro) {
        this.log.warn(`Cobrança ${cb.id}: ${(erro as Error).message}`);
        respostasCobranca.push({ id: cb.id, lancamento_id: cb.lancamento_id, r: null });
      }
    }
    const respostasNota: { id: string; r: NotaAsaas | null }[] = [];
    for (const n of notas) {
      try {
        respostasNota.push({ id: n.id, r: await cliente(n.cifrada, n.ambiente).nota(n.externo_id) });
      } catch (erro) {
        this.log.warn(`Nota ${n.id}: ${(erro as Error).message}`);
        respostasNota.push({ id: n.id, r: null });
      }
    }

    return this.banco.comoSistema(async (c) => {
      let pagas = 0;
      let emitidas = 0;
      for (const { id, lancamento_id, r } of respostasCobranca) {
        if (!r) { await c.query('update app.cobrancas set consultado_em = now() where id = $1', [id]); continue; }
        const status = statusCobranca(r.status);
        await c.query('update app.cobrancas set status = $2, consultado_em = now() where id = $1', [id, status]);
        if (status !== 'paga') continue;
        const pagoEm = (r.clientPaymentDate ?? r.paymentDate ?? new Date().toISOString()).slice(0, 10);
        const baixa = await c.query(
          `update app.lancamentos set pago_em = $2, valor_pago = $3, forma_pagamento = $4
            where id = $1 and pago_em is null and cancelado_em is null`,
          [lancamento_id, pagoEm, r.value, FORMA_PAGAMENTO[r.billingType] ?? 'outro']);
        if (baixa.rowCount) {
          await c.query('select app.gerar_repasses($1)', [lancamento_id]);
          pagas++;
        }
      }
      for (const { id, r } of respostasNota) {
        if (!r) { await c.query('update app.notas_fiscais set consultado_em = now() where id = $1', [id]); continue; }
        const status = statusNota(r.status);
        await c.query(
          `update app.notas_fiscais set status = $2, numero = coalesce($3, numero), link_pdf = coalesce($4, link_pdf),
                  link_xml = coalesce($5, link_xml), mensagem = $6, consultado_em = now(),
                  emitida_em = case when $2 = 'emitida' then coalesce(emitida_em, $7::date, current_date) else emitida_em end
            where id = $1`,
          [id, status, r.number ?? null, r.pdfUrl ?? null, r.xmlUrl ?? null, status === 'erro' ? r.statusDescription ?? 'A prefeitura recusou a nota.' : null, r.effectiveDate ?? null]);
        if (status === 'emitida') emitidas++;
      }
      return { pagas, notas: emitidas };
    });
  }
}
