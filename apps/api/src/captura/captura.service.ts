import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { calcularPrazo } from '@sciadv/prazos';
import { BancoService } from '../banco/banco.service.js';
import { CalendarioService } from '../calendario/calendario.service.js';
import { cnjValido, htmlParaTexto } from './texto.js';

// API pública do DJEN (Comunica PJe, CNJ). Limite observado: 20 consultas por minuto.
const URL_DJEN = process.env.SCIADV_DJEN_URL ?? 'https://comunicaapi.pje.jus.br/api/v1/comunicacao';
const POR_PAGINA = 100;
const MAX_PAGINAS = 10;
const PAUSA_MS = 3500;
const DIAS_PARA_TRAS = 7;
const INTERVALO_AUTOMATICO_H = 6;

interface ItemDjen {
  id: number;
  data_disponibilizacao: string;
  siglaTribunal?: string;
  tipoComunicacao?: string;
  nomeOrgao?: string;
  numero_processo?: string;
  texto?: string;
  link?: string;
  hash?: string;
  destinatarioadvogados?: { advogado?: { numero_oab?: string | number; uf_oab?: string } ; numero_oab?: string; uf_oab?: string }[];
  destinatarios?: { nome?: string }[];
}

export interface ResultadoCaptura { recebidas: number; novas: number; mensagem: string }

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Captura de publicações do DJEN por OAB (PRD, seção 3, camada 1).
 * Busca os últimos 7 dias, guarda o bruto em ingest.capturas_brutas, deduplica em
 * ingest.publicacoes e cria a intimação do escritório (vinculada ao processo se ele já está
 * na carteira). A consulta à internet acontece fora da transação do banco.
 */
@Injectable()
export class CapturaService {
  private readonly log = new Logger('Captura DJEN');
  private emAndamento = new Set<string>();

  constructor(
    private readonly banco: BancoService,
    private readonly calendario: CalendarioService,
  ) {}

  private async buscarDjen(numero: string, uf: string, de: string, ate: string): Promise<ItemDjen[]> {
    const itens: ItemDjen[] = [];
    for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
      if (pagina > 1) await esperar(PAUSA_MS);
      const url = `${URL_DJEN}?${new URLSearchParams({
        numeroOab: numero, ufOab: uf, dataDisponibilizacaoInicio: de, dataDisponibilizacaoFim: ate,
        itensPorPagina: String(POR_PAGINA), pagina: String(pagina),
      })}`;
      const resp = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
      if (resp.status === 429) throw new Error('O DJEN pediu para aguardar (limite de consultas). Tente de novo em 1 minuto.');
      if (!resp.ok) throw new Error(`O DJEN respondeu ${resp.status}.`);
      const json = (await resp.json()) as { items?: ItemDjen[] };
      const lote = json.items ?? [];
      itens.push(...lote);
      if (lote.length < POR_PAGINA) break;
    }
    return itens;
  }

  /** Captura uma OAB. Pode ser chamada pelo botão "Buscar agora" ou pelo vigia. */
  async capturarOab(oabId: string): Promise<ResultadoCaptura> {
    if (this.emAndamento.has(oabId)) return { recebidas: 0, novas: 0, mensagem: 'Já há uma busca em andamento para esta OAB.' };
    this.emAndamento.add(oabId);
    try {
      const oab = await this.banco.comoSistema(async (c) => (await c.query<{
        id: string; escritorio_id: string; numero: string; uf: string; usuario_id: string | null; de: string; ate: string;
      }>(
        `select o.id, o.escritorio_id, o.numero, o.uf, o.usuario_id,
                ((now() at time zone e.fuso_horario)::date - $2::int)::text de, (now() at time zone e.fuso_horario)::date::text ate
           from app.oabs o join app.escritorios e on e.id = o.escritorio_id where o.id = $1`, [oabId, DIAS_PARA_TRAS])).rows[0]);
      if (!oab) return { recebidas: 0, novas: 0, mensagem: 'OAB não encontrada.' };

      let itens: ItemDjen[];
      try {
        itens = await this.buscarDjen(oab.numero, oab.uf, oab.de, oab.ate);
      } catch (erro) {
        const mensagem = `Falha ao consultar o DJEN: ${(erro as Error).message}`;
        await this.banco.comoSistema((c) => c.query(
          'update app.oabs set ultima_captura_em = now(), ultima_captura_resultado = $2 where id = $1', [oabId, mensagem]));
        return { recebidas: 0, novas: 0, mensagem };
      }

      const novas = await this.banco.comoSistema((c) => this.gravar(c, oab, itens));
      const mensagem = itens.length === 0
        ? `Nenhuma publicação para ${oab.numero}/${oab.uf} entre ${br(oab.de)} e ${br(oab.ate)}.`
        : `${itens.length} publicação(ões) de ${br(oab.de)} a ${br(oab.ate)}; ${novas} nova(s) na Central de Intimações.`;
      await this.banco.comoSistema((c) => c.query(
        'update app.oabs set ultima_captura_em = now(), ultima_captura_resultado = $2 where id = $1', [oabId, mensagem]));
      if (novas) this.log.log(`OAB ${oab.numero}/${oab.uf}: ${novas} nova(s)`);
      return { recebidas: itens.length, novas, mensagem };
    } finally {
      this.emAndamento.delete(oabId);
    }
  }

  private async gravar(c: pg.PoolClient, oab: { id: string; escritorio_id: string; usuario_id: string | null; numero: string; uf: string },
                       itens: ItemDjen[]): Promise<number> {
    const tribunais = new Map<string, number | null>();
    let novas = 0;
    for (const item of itens) {
      await c.query(
        `insert into ingest.capturas_brutas (fonte, provedor, id_externo, payload, status, processado_em)
         values ('djen', 'cnj-comunica', $1, $2, 'processada', now()) on conflict (provedor, id_externo) do nothing`,
        [String(item.id), JSON.stringify(item)]);

      const sigla = item.siglaTribunal ?? '';
      if (!tribunais.has(sigla)) {
        tribunais.set(sigla, (await c.query<{ id: number }>('select id from ref.tribunais where sigla = $1', [sigla])).rows[0]?.id ?? null);
      }
      const tribunalId = tribunais.get(sigla) ?? null;
      const numero = cnjValido(item.numero_processo);
      const teor = htmlParaTexto(item.texto ?? '') || '(sem texto)';
      const disp = item.data_disponibilizacao.slice(0, 10);
      const eventos = await this.calendario.eventos(c, disp, tribunalId, null, null, oab.escritorio_id);
      const publicacao = calcularPrazo({ dataDisponibilizacao: disp, quantidade: 1, unidade: 'dias_uteis', eventos }).dataPublicacao;
      const oabs = (item.destinatarioadvogados ?? [])
        .map((d) => {
          const n = d.advogado?.numero_oab ?? d.numero_oab;
          const u = d.advogado?.uf_oab ?? d.uf_oab;
          return n && u ? `${n}/${u}` : null;
        })
        .filter((x): x is string => !!x);
      const hash = createHash('sha256').update(`${numero ?? item.numero_processo ?? ''}|${disp}|${teor.replace(/\s+/g, ' ').toLowerCase()}`).digest('hex');
      const fonte = JSON.stringify([{ provedor: 'cnj-comunica', id_externo: String(item.id), link: item.link ?? null }]);

      const pub = await c.query<{ id: string }>(
        `insert into ingest.publicacoes (hash_dedup, numero_cnj, tribunal_id, orgao, tipo_comunicacao,
                                         data_disponibilizacao, data_publicacao, teor, oabs_citadas, nomes_citados, fontes)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         on conflict (hash_dedup) do update
           set fontes = case when ingest.publicacoes.fontes @> excluded.fontes then ingest.publicacoes.fontes
                             else ingest.publicacoes.fontes || excluded.fontes end
         returning id`,
        [hash, numero, tribunalId, item.nomeOrgao ?? null, item.tipoComunicacao ?? null, disp, publicacao, teor,
          oabs, (item.destinatarios ?? []).map((d) => d.nome).filter(Boolean), fonte]);

      const intim = await c.query(
        `insert into app.intimacoes (escritorio_id, publicacao_id, processo_id, oab_id, numero_cnj, orgao, tipo_comunicacao,
                                     data_disponibilizacao, data_publicacao, teor, criterio_match, status, fontes)
         select $1, $2, (select id from app.processos where escritorio_id = $1 and numero_cnj = $3), $4, $3, $5, $6,
                $7, $8, $9, 'oab_uf', 'pendente', $10
         on conflict (escritorio_id, publicacao_id) do nothing
         returning id`,
        [oab.escritorio_id, pub.rows[0]!.id, numero, oab.id, item.nomeOrgao ?? null, item.tipoComunicacao ?? null,
          disp, publicacao, teor, fonte]);
      novas += intim.rowCount ?? 0;
    }

    if (novas > 0) {
      const destinatarios = oab.usuario_id
        ? [oab.usuario_id]
        : (await c.query<{ id: string }>(
            `select id from app.usuarios where escritorio_id = $1 and ativo and papel in ('socio_admin', 'coordenador')`,
            [oab.escritorio_id])).rows.map((r) => r.id);
      for (const d of destinatarios) {
        await c.query(
          `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
           values ($1, $2, 'alto', 'nova_intimacao', $3, $4, $5)
           on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
          [oab.escritorio_id, d, `${novas} nova(s) intimação(ões) no DJEN`,
            `Publicações para a OAB ${oab.numero}/${oab.uf} chegaram à Central de Intimações.`,
            `nova_intimacao:${oab.id}:${Date.now()}`]);
      }
    }
    return novas;
  }

  /** Chamado pelo vigia: OABs monitoradas sem busca há mais de 6 horas, uma por vez. */
  async capturarPendentes(): Promise<void> {
    if (process.env.SCIADV_CAPTURA === 'desligada') return;
    const oabs = await this.banco.comoSistema(async (c) => (await c.query<{ id: string }>(
      `select id from app.oabs
        where monitorar and (ultima_captura_em is null or ultima_captura_em < now() - make_interval(hours => $1))
        order by ultima_captura_em nulls first limit 5`, [INTERVALO_AUTOMATICO_H])).rows);
    for (const [i, o] of oabs.entries()) {
      if (i > 0) await esperar(PAUSA_MS);
      await this.capturarOab(o.id);
    }
  }
}

const br = (d: string) => d.split('-').reverse().join('/');
