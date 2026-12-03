import { Injectable } from '@nestjs/common';
import { BancoService } from './banco/banco.service.js';

/**
 * Estado temporário guardado no banco (backlog 124): logins com Google/Microsoft em andamento e
 * limites de tentativas. Antes ficava na memória da API e se perdia ao reiniciar; no banco vale
 * também com mais de um processo da API (PostgreSQL, versão hospedada).
 */
@Injectable()
export class EstadoService {
  constructor(private readonly banco: BancoService) {}

  /** Guarda um valor por `ms` milissegundos. */
  async guardar(chave: string, valor: unknown, ms: number): Promise<void> {
    await this.banco.comoSistema((c) => c.query(
      `insert into app.estado_temporario (chave, valor, expira_em) values ($1, $2, now() + $3 * interval '1 millisecond')
       on conflict (chave) do update set valor = excluded.valor, expira_em = excluded.expira_em`,
      [chave, JSON.stringify(valor), ms]));
  }

  /** Lê e apaga (uso único). Devolve null se não existe ou venceu. */
  async tomar<T>(chave: string): Promise<T | null> {
    return this.banco.comoSistema(async (c) => (await c.query<{ valor: T }>(
      'delete from app.estado_temporario where chave = $1 and expira_em > now() returning valor', [chave])).rows[0]?.valor ?? null);
  }

  /** Minutos que ainda faltam de um bloqueio por tentativas (0 = liberado). */
  async bloqueio(chave: string): Promise<number> {
    const r = await this.banco.comoSistema(async (c) => (await c.query<{ ate: string | null }>(
      `select valor->>'ate' ate from app.estado_temporario where chave = $1 and expira_em > now()`, [chave])).rows[0]);
    const ate = r?.ate ? Date.parse(r.ate) : 0;
    return ate > Date.now() ? Math.ceil((ate - Date.now()) / 60_000) : 0;
  }

  /**
   * Conta uma falha. Com `limite` falhas dentro de `janelaMs`, bloqueia por `bloqueioMs` e zera a
   * contagem. Devolve os minutos de bloqueio (0 se ainda não bloqueou).
   */
  async falha(chave: string, o: { limite: number; janelaMs: number; bloqueioMs: number }): Promise<number> {
    return this.banco.comoSistema(async (c) => {
      const atual = (await c.query<{ valor: { n: number; desde: string; ate?: string } }>(
        'select valor from app.estado_temporario where chave = $1 and expira_em > now() for update', [chave])).rows[0]?.valor;
      const agora = Date.now();
      const dentro = atual && agora - Date.parse(atual.desde) < o.janelaMs;
      let v: { n: number; desde: string; ate?: string } = dentro ? { ...atual, n: atual.n + 1 } : { n: 1, desde: new Date(agora).toISOString() };
      if (v.n >= o.limite) v = { n: 0, desde: new Date(agora).toISOString(), ate: new Date(agora + o.bloqueioMs).toISOString() };
      await c.query(
        `insert into app.estado_temporario (chave, valor, expira_em) values ($1, $2, now() + $3 * interval '1 millisecond')
         on conflict (chave) do update set valor = excluded.valor, expira_em = excluded.expira_em`,
        [chave, JSON.stringify(v), Math.max(o.janelaMs, o.bloqueioMs)]);
      return v.ate ? Math.ceil(o.bloqueioMs / 60_000) : 0;
    });
  }

  async apagar(chave: string): Promise<void> {
    await this.banco.comoSistema((c) => c.query('delete from app.estado_temporario where chave = $1', [chave]));
  }

  /** Limpeza periódica (vigia). */
  async limparVencidos(): Promise<number> {
    return this.banco.comoSistema(async (c) => (await c.query('delete from app.estado_temporario where expira_em <= now()')).rowCount ?? 0);
  }
}
