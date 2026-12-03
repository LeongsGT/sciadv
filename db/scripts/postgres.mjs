// Conexão com um PostgreSQL de verdade (backlog 123), no formato que aplicar.mjs espera
// (exec e query, como o PGlite). Uma trava (advisory lock) garante que só um processo aplica as
// migrações por vez, mesmo com várias APIs subindo juntas (versão hospedada).
import pg from 'pg';

export async function abrirPostgres(url) {
  const cliente = new pg.Client({ connectionString: url, application_name: 'sciadv-migracoes' });
  try {
    await cliente.connect();
  } catch (erro) {
    throw new Error(`Não foi possível conectar ao PostgreSQL (${new URL(url).host}): ${erro.message}`);
  }
  await cliente.query('select pg_advisory_lock(7240123)');
  const versao = (await cliente.query('show server_version_num')).rows[0].server_version_num;
  if (Number(versao) < 150000) {
    await cliente.end();
    throw new Error(`O SciAdv precisa do PostgreSQL 15 ou mais novo (este é ${versao}).`);
  }
  return {
    descricao: `${new URL(url).host}${new URL(url).pathname}`,
    exec: (sql) => cliente.query(sql),
    query: (sql, params) => cliente.query(sql, params),
    fechar: async () => {
      await cliente.query('select pg_advisory_unlock(7240123)').catch(() => {});
      await cliente.end();
    },
  };
}
