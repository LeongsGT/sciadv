import { Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';

// Catálogo de feriados (backlog 143): estaduais, municipais das capitais e móveis do expediente
// forense. O escritório confere na fonte e importa; as datas fixas e as móveis são renovadas para o
// ano seguinte a partir de 1º de dezembro (rotina "feriados").

export type RegraMovel = 'carnaval_segunda' | 'carnaval_terca' | 'quarta_santa' | 'quinta_santa' | 'corpus_christi';
const DESLOCAMENTO: Record<RegraMovel, number> = { carnaval_segunda: -48, carnaval_terca: -47, quarta_santa: -4, quinta_santa: -3, corpus_christi: 60 };

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher, calendário gregoriano). */
export function pascoa(ano: number): string {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

const somar = (iso: string, dias: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};

export interface ItemCatalogo { id: number; abrangencia: 'estadual' | 'municipal' | 'movel'; uf: string | null; municipio: string | null; dia: number | null; mes: number | null; regra: RegraMovel | null; descricao: string; fonte: string }

/** Data do feriado no ano (fixo ou móvel). */
export function dataNoAno(item: Pick<ItemCatalogo, 'dia' | 'mes' | 'regra'>, ano: number): string {
  if (item.regra) return somar(pascoa(ano), DESLOCAMENTO[item.regra]);
  return `${ano}-${String(item.mes).padStart(2, '0')}-${String(item.dia).padStart(2, '0')}`;
}

/** Escopo do evento importado: estadual vale na UF; municipal, na comarca; móvel, onde o escritório escolher. */
export function escopoDoItem(item: ItemCatalogo, o: { comarca?: string | null; tribunalId?: number | null }) {
  if (item.abrangencia === 'estadual') return { abrangencia: 'uf', uf: item.uf, tribunalId: null, comarca: null };
  if (item.abrangencia === 'municipal') return { abrangencia: 'comarca', uf: null, tribunalId: null, comarca: item.municipio };
  if (o.comarca) return { abrangencia: 'comarca', uf: null, tribunalId: o.tribunalId ?? null, comarca: o.comarca };
  if (o.tribunalId) return { abrangencia: 'tribunal', uf: null, tribunalId: o.tribunalId, comarca: null };
  return { abrangencia: 'todos', uf: null, tribunalId: null, comarca: null };
}

/** Importa o feriado no ano, no escopo escolhido (dentro da sessão do escritório). Devolve false se já existia. */
export async function importarItem(c: pg.PoolClient, item: ItemCatalogo, ano: number, escopo: ReturnType<typeof escopoDoItem>): Promise<boolean> {
  const data = dataNoAno(item, ano);
  const r = await c.query(
    `insert into app.calendario_escritorio (descricao, efeito, data_inicio, data_fim, abrangencia, uf, tribunal_id, comarca, fonte, criado_por, catalogo_id)
     values ($1, 'dia_nao_util', $2, $2, $3, $4, $5, $6, $7, app.usuario_atual(), $8)
     on conflict do nothing`,
    [item.descricao, data, escopo.abrangencia, escopo.uf, escopo.tribunalId, escopo.comarca, `${item.fonte} (catálogo SciAdv, conferido pelo escritório)`, item.id]);
  return (r.rowCount ?? 0) > 0;
}

@Injectable()
export class FeriadosService {
  private readonly log = new Logger('Feriados');
  private ultima = 0;

  constructor(private readonly banco: BancoService) {}

  /**
   * Renovação anual (rotina "feriados", uma vez por dia): a partir de 1º de dezembro, cada feriado
   * importado do catálogo no ano corrente ganha a ocorrência do ano seguinte, no mesmo escopo.
   */
  async renovar(hoje = new Date()): Promise<number> {
    if (this.ultima && Date.now() - this.ultima < 24 * 60 * 60 * 1000) return 0;
    this.ultima = Date.now();
    if (hoje.getUTCMonth() !== 11) return 0;
    const ano = hoje.getUTCFullYear();
    return this.banco.comoSistema(async (c) => {
      const linhas = (await c.query<ItemCatalogo & { escritorio_id: string; ev_abrangencia: string; ev_uf: string | null; ev_tribunal: number | null; ev_comarca: string | null; criado_por: string }>(
        `select f.*, c.escritorio_id, c.abrangencia ev_abrangencia, c.uf ev_uf, c.tribunal_id ev_tribunal, c.comarca ev_comarca, c.criado_por
           from app.calendario_escritorio c join ref.feriados_catalogo f on f.id = c.catalogo_id
          where extract(year from c.data_inicio) = $1
            and not exists (select 1 from app.calendario_escritorio n where n.escritorio_id = c.escritorio_id and n.catalogo_id = c.catalogo_id
                              and extract(year from n.data_inicio) = $1 + 1 and coalesce(n.comarca, '') = coalesce(c.comarca, '')
                              and n.abrangencia = c.abrangencia and n.tribunal_id is not distinct from c.tribunal_id)`, [ano])).rows;
      let n = 0;
      for (const l of linhas) {
        const data = dataNoAno(l, ano + 1);
        const r = await c.query(
          `insert into app.calendario_escritorio (escritorio_id, descricao, efeito, data_inicio, data_fim, abrangencia, uf, tribunal_id, comarca, fonte, criado_por, catalogo_id)
           values ($1, $2, 'dia_nao_util', $3, $3, $4, $5, $6, $7, $8, $9, $10) on conflict do nothing`,
          [l.escritorio_id, l.descricao, data, l.ev_abrangencia, l.ev_uf, l.ev_tribunal, l.ev_comarca, `${l.fonte} (catálogo SciAdv, renovado para ${ano + 1})`, l.criado_por, l.id]);
        n += r.rowCount ?? 0;
      }
      if (n) this.log.log(`${n} feriado(s) do catálogo renovado(s) para ${ano + 1}`);
      return n;
    });
  }
}
