import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { config } from '../config.js';
import type { ContextoRequisicao } from '../auth/contexto.js';

// Datas (tipo date, OID 1082) chegam como texto 'AAAA-MM-DD', sem conversão para Date com fuso.
pg.types.setTypeParser(1082, (v: string) => v);
// bigint/numeric chegam como texto; contagens são convertidas onde usadas.

const PAPEL_VALIDO = /^[a-z_][a-z0-9_]*$/;

@Injectable()
export class BancoService implements OnModuleDestroy {
  private readonly log = new Logger(BancoService.name);
  private readonly pool = new pg.Pool({ connectionString: config.bancoUrl, max: config.poolMax });

  constructor() {
    if (!PAPEL_VALIDO.test(config.papelBanco)) {
      throw new Error(`DB_ROLE inválido: ${config.papelBanco}`);
    }
    this.pool.on('error', (e) => this.log.error(`Erro em conexão ociosa: ${e.message}`));
  }

  /**
   * Executa fn numa transação com o contexto do escritório aplicado.
   * Tudo o que fn consultar passa pela Row-Level Security do banco.
   */
  async comEscritorio<T>(ctx: ContextoRequisicao, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('begin');
      await cliente.query(`set local role ${config.papelBanco}`);
      await cliente.query(
        `select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true), set_config('app.ip', $3, true)`,
        [ctx.escritorioId, ctx.usuarioId, ctx.ip ?? ''],
      );
      const resultado = await fn(cliente);
      await cliente.query('commit');
      return resultado;
    } catch (erro) {
      await cliente.query('rollback').catch(() => undefined);
      throw erro;
    } finally {
      cliente.release();
    }
  }

  /** Consultas sem escritório (saúde, dados de referência). Também roda com o papel da API. */
  async semEscritorio<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('begin');
      await cliente.query(`set local role ${config.papelBanco}`);
      const resultado = await fn(cliente);
      await cliente.query('commit');
      return resultado;
    } catch (erro) {
      await cliente.query('rollback').catch(() => undefined);
      throw erro;
    } finally {
      cliente.release();
    }
  }

  /**
   * Rotinas de sistema que atravessam escritórios (vigia de prazos, escalonamento).
   * Usa o papel sciadv_worker (BYPASSRLS). Nunca chamar a partir de uma requisição de usuário.
   */
  async comoSistema<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const papel = process.env.DB_ROLE_SISTEMA ?? 'sciadv_worker';
    if (!PAPEL_VALIDO.test(papel)) throw new Error(`DB_ROLE_SISTEMA inválido: ${papel}`);
    const cliente = await this.pool.connect();
    try {
      await cliente.query('begin');
      await cliente.query(`set local role ${papel}`);
      const resultado = await fn(cliente);
      await cliente.query('commit');
      return resultado;
    } catch (erro) {
      await cliente.query('rollback').catch(() => undefined);
      throw erro;
    } finally {
      cliente.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
