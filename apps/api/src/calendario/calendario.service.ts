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
  /** Eventos aplicáveis ao tribunal/comarca de `de` até 3 anos depois (cobre qualquer prazo real). */
  async eventos(c: pg.PoolClient, de: string, tribunalId: number | null, comarcaId: number | null): Promise<EventoCalendario[]> {
    const { rows } = await c.query<LinhaEvento>(
      `select id, descricao, efeito, data_inicio, data_fim
         from ref.eventos_aplicaveis($1::smallint, $2::integer, $3::date, $4::date)`,
      [tribunalId, comarcaId, somarDias(de, -7), somarDias(de, 3 * 366)],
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
