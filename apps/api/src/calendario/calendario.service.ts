import { Injectable } from '@nestjs/common';
import type pg from 'pg';
import { somarDias, type EventoCalendario } from '@sciadv/prazos';

interface LinhaEvento {
  id: string;
  descricao: string;
  efeito: EventoCalendario['efeito'];
  data_inicio: string;
  data_fim: string;
}

/** Lê do banco os eventos do calendário forense que o motor de prazos precisa. */
@Injectable()
export class CalendarioService {
  /**
   * Eventos que valem para o processo, de `de` até 3 anos depois (cobre qualquer prazo real):
   * calendário de referência (nacional, estadual, tribunal) + o calendário do próprio escritório
   * (feriados locais e portarias), filtrado por UF, tribunal e comarca.
   * `escritorioId` só é necessário em rotinas de sistema, que não têm escritório na sessão.
   */
  async eventos(c: pg.PoolClient, de: string, tribunalId: number | null, comarcaId: number | null,
                comarca: string | null = null, escritorioId: string | null = null): Promise<EventoCalendario[]> {
    const { rows } = await c.query<LinhaEvento>(
      `select id, descricao, efeito, data_inicio::text data_inicio, data_fim::text data_fim
         from app.eventos_calendario($1::smallint, $2::integer, $3::text, $4::date, $5::date, $6::uuid)`,
      [tribunalId, comarcaId, comarca, somarDias(de, -7), somarDias(de, 3 * 366), escritorioId],
    );
    return rows.map((r) => ({
      id: r.id,
      descricao: r.descricao,
      efeito: r.efeito,
      dataInicio: r.data_inicio,
      dataFim: r.data_fim,
    }));
  }
}
