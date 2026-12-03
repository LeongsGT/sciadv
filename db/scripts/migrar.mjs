// Aplica as migrações pendentes num PostgreSQL de verdade e termina (backlog 123 e 128).
// Uso: SCIADV_POSTGRES_URL=postgres://... node db/scripts/migrar.mjs [--com-demonstracao]
// O app de desktop com PostgreSQL faz isso sozinho ao abrir (servidor-dev.mjs); este script é para a
// versão hospedada (Docker) e para quem administra o PostgreSQL.
import { aplicarPendentes } from './aplicar.mjs';
import { abrirPostgres } from './postgres.mjs';

const url = process.env.SCIADV_POSTGRES_URL;
if (!url) {
  console.error('Defina SCIADV_POSTGRES_URL (ex.: postgres://sciadv:senha@servidor:5432/sciadv).');
  process.exit(2);
}
const pg = await abrirPostgres(url);
try {
  const pastas = process.argv.includes('--com-demonstracao') ? ['migrations', 'seeds', 'dev'] : ['migrations', 'seeds'];
  const aplicados = await aplicarPendentes(pg, pastas);
  console.log(`[db] ${pg.descricao}: ${aplicados.length} arquivo(s) aplicado(s)${aplicados.length ? `: ${aplicados.join(', ')}` : ' (já estava em dia)'}`);
} finally {
  await pg.fechar();
}
