import { BadRequestException, Injectable } from '@nestjs/common';
import type pg from 'pg';
import type { ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { comGestao } from './cobrancas.service.js';
import { FinanceiroRotinasService } from './financeiro-rotinas.service.js';

// Base dos controles do financeiro da segunda rodada (backlog 171 a 180, divididos por assunto no
// backlog 218): constantes e auxiliares comuns.

export const CATEGORIAS = ['honorarios', 'exito', 'sucumbencia', 'reembolso', 'custas', 'pericia', 'deslocamento', 'copias', 'aluguel',
  'salarios', 'impostos', 'sistemas', 'tarifas', 'outros'] as const;
export const FORMAS = ['pix', 'boleto', 'transferencia', 'dinheiro', 'cartao', 'cheque', 'outro'] as const;
export const AREAS = ['civel', 'trabalhista', 'previdenciario', 'tributario', 'criminal', 'familia', 'consumidor', 'administrativo', 'empresarial', 'outra'] as const;
export const FIXAS = ['aluguel', 'salarios', 'sistemas', 'impostos'];
export const centavos = (v: unknown) => Math.round(Number(v ?? 0) * 100);

@Injectable()
export abstract class FinanceiroBase {
  constructor(protected readonly banco: BancoService, protected readonly rotinas: FinanceiroRotinasService) {}

  protected gestao<T>(ctx: ContextoRequisicao, fn: (c: pg.PoolClient) => Promise<T>) {
    return comGestao(this.banco, ctx, fn);
  }

  protected async hoje(c: pg.PoolClient) {
    return (await c.query<{ d: string }>('select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;
  }

  /** Baixa igual à da tela (gera os repasses da divisão de honorários). */
  protected async baixar(c: pg.PoolClient, id: string, pagoEm: string, valor: number, forma: string) {
    const r = await c.query(
      `update app.lancamentos set pago_em = $2, valor_pago = $3, forma_pagamento = $4
        where id = $1 and pago_em is null and cancelado_em is null`, [id, pagoEm, valor, forma]);
    if (!r.rowCount) throw new BadRequestException('O lançamento já está baixado ou foi cancelado.');
    await c.query('select app.gerar_repasses($1)', [id]);
  }
}
