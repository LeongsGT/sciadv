// Apagar a demonstração (backlog 205): some tudo do escritório de demonstração, o escritório de
// verdade fica intacto, a auditoria continua e as próximas atualizações não tentam recriá-la.
import { PGlite } from '@electric-sql/pglite';
import { aplicarPendentes } from '../scripts/aplicar.mjs';

let falhas = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FALHA'} ${msg}`); if (!cond) falhas++; };
const DEMO = '5c1ad000-0000-4000-8000-000000000001';
const REAL = '0b5e0000-0000-4000-8000-000000000001';
const SOCIO = '0b5e0000-0000-4000-8000-0000000000a1';

const db = new PGlite();
await aplicarPendentes(db);

// Um escritório de verdade, criado como o primeiro acesso faz.
await db.query(`select set_config('app.tenant_id', $1, false), set_config('app.user_id', $2, false)`, [REAL, SOCIO]);
await db.query(`insert into app.escritorios (id, nome) values ($1, 'Escritório de Verdade')`, [REAL]);
await db.query(`insert into app.usuarios (id, nome, email, papel) values ($1, 'Sócia', 'socia@verdade.test', 'socio_admin')`, [SOCIO]);
await db.query('select app.semear_escritorio()');
await db.query(`insert into app.oabs (numero, uf, nome_advogado) values ('12345', 'MG', 'Sócia')`);
await db.query(`select set_config('app.tenant_id', '', false), set_config('app.user_id', '', false)`);

const tabelas = (await db.query(`
  select format('%I.%I', s.nspname, c.relname) nome from pg_class c join pg_namespace s on s.oid = c.relnamespace
   where c.relkind in ('r', 'p') and s.nspname in ('app', 'auth', 'ingest')
     and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'escritorio_id' and not a.attisdropped)`)).rows.map((r) => r.nome);
const linhasDe = async (id) => {
  let n = 0;
  for (const t of tabelas) n += Number((await db.query(`select count(*)::int n from ${t} where escritorio_id = $1`, [id])).rows[0].n);
  return n;
};
const demoAntes = await linhasDe(DEMO);
const realAntes = await linhasDe(REAL);
const auditAntes = Number((await db.query('select count(*)::int n from audit.logs')).rows[0].n);
ok(demoAntes > 50, `demonstração tem dados (${demoAntes} linhas)`);

// A API não pode chamar; só o papel de sistema.
await db.exec('set role sciadv_app');
try {
  await db.query('select app.apagar_demonstracao()');
  ok(false, 'API chamando apagar_demonstracao deveria ser recusada');
} catch (e) {
  ok(/permission denied|permissão negada/.test(e.message), `API não pode apagar a demonstração (${e.message})`);
}
await db.exec('reset role');

await db.exec('set role sciadv_worker');
const apagadas = Number((await db.query('select app.apagar_demonstracao() n')).rows[0].n);
await db.exec('reset role');
ok(apagadas >= demoAntes, `apagou ${apagadas} linhas`);
ok((await linhasDe(DEMO)) === 0, 'nada do escritório de demonstração ficou');
ok((await db.query('select 1 from app.escritorios where id = $1', [DEMO])).rows.length === 0, 'o escritório de demonstração sumiu');
ok((await db.query(`select 1 from app.usuarios where email like '%@demo.sciadv.test'`)).rows.length === 0, 'as contas de demonstração sumiram');
ok((await linhasDe(REAL)) === realAntes, `o escritório de verdade ficou intacto (${realAntes} linhas)`);
ok(Number((await db.query('select count(*)::int n from audit.logs')).rows[0].n) > auditAntes, 'a auditoria continua e registrou as remoções');

await db.exec('set role sciadv_worker');
ok(Number((await db.query('select app.apagar_demonstracao() n')).rows[0].n) === 0, 'chamar de novo não faz nada');
await db.exec('reset role');

// Atualização seguinte: arquivos de demonstração ainda não aplicados ficam registrados sem rodar.
await db.query(`delete from public.sciadv_migracoes where arquivo = 'dev/demo_clientes.sql'`);
const aplicados = await aplicarPendentes(db);
ok(aplicados.length === 0, 'atualização depois de apagar não recria a demonstração');
ok((await db.query(`select 1 from public.sciadv_migracoes where arquivo = 'dev/demo_clientes.sql'`)).rows.length === 1, 'o arquivo de demonstração fica registrado');

await db.close();
if (falhas) {
  console.error(`\n${falhas} verificação(ões) falharam`);
  process.exit(1);
}
console.log('\napagar a demonstração: tudo certo');
