import { Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';

// Catálogo de feriados (backlog 143): estaduais, municipais das capitais e móveis do expediente
// forense. O escritório confere na fonte e importa; as datas fixas e as móveis são renovadas para o
// ano seguinte a partir de 1º de dezembro (rotina "feriados").

import { dataNoAno, type ItemCatalogo } from './datas-moveis.js';

export { dataNoAno, type ItemCatalogo } from './datas-moveis.js';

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
    const ano = hoje.getUTCFullYear();
    // Backlog 231: o calendário nacional do ano seguinte existe sempre (prazos longos atravessam o ano).
    await this.banco.comoSistema((c) => c.query('select app.gerar_calendario_nacional($1), app.gerar_calendario_nacional($1 + 1)', [ano]));
    // Em novembro e dezembro, a gestão é lembrada de revisar o calendário do ano seguinte.
    if (hoje.getUTCMonth() >= 10) {
      await this.banco.comoSistema((c) => c.query(
        `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
         select u.escritorio_id, u.id, 'medio', 'revisar_calendario', 'Revise o calendário de ' || $1::text,
                'Confira os feriados do tribunal e da comarca e as portarias de ' || $1::text || ' em Prazos › Calendário e marque como conferido.',
                'calendario:' || $1::text
           from app.usuarios u
          where u.ativo and u.papel in ('socio_admin', 'coordenador')
            and not exists (select 1 from app.calendario_revisoes r where r.escritorio_id = u.escritorio_id and r.ano = $1::int)
         on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`, [ano + 1]));
    }
    if (hoje.getUTCMonth() !== 11) return 0;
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
