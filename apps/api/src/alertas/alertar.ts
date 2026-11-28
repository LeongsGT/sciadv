import type pg from 'pg';

export type NivelAlerta = 'critico' | 'alto' | 'medio' | 'informativo';

export interface NovoAlerta {
  destinatarioId: string | null | undefined;
  nivel: NivelAlerta;
  tipo: string;
  titulo: string;
  corpo: string;
  /** Evita repetir o mesmo aviso: ex. 'tarefa_atribuida:<tarefa>:<pessoa>'. */
  chave: string;
  processoId?: string | null;
  prazoId?: string | null;
  tarefaId?: string | null;
  intimacaoId?: string | null;
}

/**
 * Grava um alerta para alguém do escritório da sessão (RF-M8). Não avisa a própria pessoa
 * que fez a ação. Repetições (mesma chave para o mesmo destinatário) são ignoradas.
 * Críticos ganham prazo de escalonamento conforme o escritório (padrão 4 horas).
 */
export async function alertar(c: pg.PoolClient, a: NovoAlerta): Promise<void> {
  if (!a.destinatarioId) return;
  await c.query(
    `insert into app.alertas (destinatario_id, nivel, tipo, titulo, corpo, chave_dedup,
                              processo_id, prazo_id, tarefa_id, intimacao_id, escalonar_em)
     select $1::uuid, $2::app.nivel_alerta, $3::text, $4::text, $5::text, $6::text,
            $7::uuid, $8::uuid, $9::uuid, $10::uuid,
            case when $2::app.nivel_alerta = 'critico' then now() + e.escalonar_critico_apos end
       from app.escritorios e
      where e.id = app.tenant_atual() and $1::uuid is distinct from app.usuario_atual()
     on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
    [a.destinatarioId, a.nivel, a.tipo, a.titulo, a.corpo, a.chave,
      a.processoId ?? null, a.prazoId ?? null, a.tarefaId ?? null, a.intimacaoId ?? null],
  );
}

/** Nome curto de quem está agindo, para o texto do alerta. */
export async function quemSouEu(c: pg.PoolClient): Promise<string> {
  const r = await c.query<{ nome: string }>('select nome from app.usuarios where id = app.usuario_atual()');
  return r.rows[0]?.nome.split(' ')[0] ?? 'Alguém';
}
