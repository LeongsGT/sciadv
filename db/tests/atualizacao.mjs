// Atualização entre versões (backlog 202). Para cada versão publicada registrada em db/versoes:
// 1. nenhum arquivo do banco que ela levou mudou depois (o banco instalado já rodou aquele texto);
// 2. um banco daquela versão, com dados, atualiza até a versão atual sem erro e sem perder nada;
// 3. rodar a atualização de novo não faz nada.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { aplicarPendentes, raizDb } from '../scripts/aplicar.mjs';

let falhas = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FALHA'} ${msg}`); if (!cond) falhas++; };
const hash = (b) => createHash('sha256').update(b.toString('utf8').replace(/\r\n/g, '\n')).digest('hex');

const versoes = readdirSync(join(raizDb, 'versoes')).filter((f) => f.endsWith('.json')).sort();
ok(versoes.length > 0, `versões publicadas registradas: ${versoes.join(', ')}`);
const ultimaMigracao = readdirSync(join(raizDb, 'migrations')).filter((f) => f.endsWith('.sql')).sort().at(-1);

for (const nomeArquivo of versoes) {
  const { versao, arquivos } = JSON.parse(readFileSync(join(raizDb, 'versoes', nomeArquivo), 'utf8'));
  const lista = Object.keys(arquivos);

  // 1. Arquivos publicados intactos.
  const alterados = lista.filter((a) => !existsSync(join(raizDb, a)) || hash(readFileSync(join(raizDb, a))) !== arquivos[a]);
  ok(alterados.length === 0, `${versao}: os ${lista.length} arquivos do banco publicados não mudaram${alterados.length ? ` (mudaram: ${alterados.join(', ')})` : ''}`);

  // 2. Banco daquela versão, com os dados de demonstração e um escritório de verdade.
  const db = new PGlite();
  for (const a of lista) await db.exec(readFileSync(join(raizDb, a), 'utf8'));
  const temRegistro = versao !== 'v0.2.1'; // o registro de migrações entrou depois da v0.2.1
  if (temRegistro) {
    await db.exec('create table public.sciadv_migracoes (arquivo text primary key, aplicado_em timestamptz not null default now())');
    for (const a of lista) await db.query('insert into public.sciadv_migracoes (arquivo) values ($1)', [a]);
  }
  const contar = async () => (await db.query(`select (select count(*) from app.processos)::int processos, (select count(*) from app.usuarios)::int usuarios,
      (select count(*) from app.prazos)::int prazos, (select count(*) from app.andamentos)::int andamentos`)).rows[0];
  const antes = await contar();
  ok(antes.processos > 0 && antes.usuarios > 0, `${versao}: banco da versão com dados (${antes.processos} processos, ${antes.usuarios} pessoas)`);

  let aplicados = [];
  try {
    aplicados = await aplicarPendentes(db);
    // A versão que está sendo publicada agora já leva a última migração: não há o que atualizar.
    if (lista.includes(`migrations/${ultimaMigracao}`)) {
      ok(aplicados.length === 0, `${versao}: já está na última migração (${ultimaMigracao}), nada a aplicar`);
    } else {
      ok(aplicados.includes(`migrations/${ultimaMigracao}`), `${versao}: atualizou até ${ultimaMigracao} (${aplicados.length} arquivos)`);
    }
  } catch (e) {
    ok(false, `${versao}: atualização falhou: ${e.message}`);
  }
  ok(!aplicados.some((a) => lista.includes(a)), `${versao}: nada da versão antiga rodou de novo`);
  const depois = await contar();
  ok(depois.processos >= antes.processos && depois.usuarios >= antes.usuarios && depois.prazos >= antes.prazos && depois.andamentos >= antes.andamentos,
    `${versao}: nenhum dado perdido (${JSON.stringify(antes)} → ${JSON.stringify(depois)})`);
  ok((await aplicarPendentes(db)).length === 0, `${versao}: rodar de novo não aplica nada`);
  await db.close();
}

if (falhas) {
  console.error(`\n${falhas} verificação(ões) falharam`);
  process.exit(1);
}
console.log('\natualização entre versões: tudo certo');
