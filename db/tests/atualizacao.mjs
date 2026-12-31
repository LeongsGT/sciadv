// Atualização entre versões (backlog 202). Para cada versão publicada registrada em db/versoes:
// 1. nenhum arquivo do banco que ela levou mudou depois (o banco instalado já rodou aquele texto);
// 2. um banco daquela versão, com dados, atualiza até a versão atual sem erro e sem perder nada;
// 3. rodar a atualização de novo não faz nada.
// 4. o mesmo vale para um banco que já foi usado: com escritório de verdade, contas da
//    demonstração desligadas e alertas escalados pelo vigia. Foi um banco assim que a 0.9.4 não
//    abriu (um arquivo de demonstração apagava um alerta que um alerta escalado apontava).
// 5. o processo do banco do app de desktop sobe por cima de um banco usado e fica no ar.
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { aplicarPendentes, raizDb } from '../scripts/aplicar.mjs';

let falhas = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FALHA'} ${msg}`); if (!cond) falhas++; };
const hash = (b) => createHash('sha256').update(b.toString('utf8').replace(/\r\n/g, '\n')).digest('hex');

const versoes = readdirSync(join(raizDb, 'versoes')).filter((f) => f.endsWith('.json')).sort();
ok(versoes.length > 0, `versões publicadas registradas: ${versoes.join(', ')}`);
const ultimaMigracao = readdirSync(join(raizDb, 'migrations')).filter((f) => f.endsWith('.sql')).sort().at(-1);

/** Banco de uma versão publicada, com os arquivos dela e o registro de migrações. */
async function bancoDaVersao(versao, lista, opcoes) {
  const db = await PGlite.create(opcoes);
  for (const a of lista) await db.exec(readFileSync(join(raizDb, a), 'utf8'));
  if (versao !== 'v0.2.1') { // o registro de migrações entrou depois da v0.2.1
    await db.exec('create table public.sciadv_migracoes (arquivo text primary key, aplicado_em timestamptz not null default now())');
    for (const a of lista) await db.query('insert into public.sciadv_migracoes (arquivo) values ($1)', [a]);
  }
  return db;
}

/**
 * O que acontece com um banco no escritório depois de semanas de uso: o vigia escala cada alerta
 * (o escalonamento aponta para o alerta de origem) e, com escritorioDeVerdade, alguém cria o
 * escritório pelo primeiro acesso e as contas da demonstração ficam desligadas.
 */
async function usar(db, { escritorioDeVerdade }) {
  // O vigia avisa de cada prazo aberto perto do fim, com a chave que ele usa (prazo_fatal_24h:<prazo>).
  await db.exec(`insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup, prazo_id)
                 select p.escritorio_id, u.id, 'critico', 'prazo_fatal_24h', 'Prazo fatal amanhã', 'Aviso do vigia',
                        'prazo_fatal_24h:' || p.id, p.id
                   from app.prazos p
                   join lateral (select id from app.usuarios where escritorio_id = p.escritorio_id order by papel = 'socio_admin' desc limit 1) u on true
                  where p.status = 'aberto'
                 on conflict do nothing`);
  await db.exec(`insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup, escalado_de_id)
                 select a.escritorio_id, a.destinatario_id, 'critico', 'escalonamento', left('Escalado: ' || a.titulo, 200), 'Escalado pelo vigia',
                        'escalado:' || a.id, a.id
                   from app.alertas a where a.escalado_de_id is null`);
  if (!escritorioDeVerdade) return;
  const [escritorio, socio] = [randomUUID(), randomUUID()];
  await db.exec('begin');
  await db.query(`select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)`, [escritorio, socio]);
  await db.query('insert into app.escritorios (id, nome) values ($1, $2)', [escritorio, 'Escritório de verdade']);
  await db.query(`insert into app.usuarios (id, escritorio_id, nome, email, papel) values ($1, $2, 'Sócia de verdade', 'socia@verdade.test', 'socio_admin')`, [socio, escritorio]);
  await db.exec('commit');
  await db.query("update app.usuarios set ativo = false where escritorio_id = '5c1ad000-0000-4000-8000-000000000001'");
}

const contar = async (db) => (await db.query(`select (select count(*) from app.processos)::int processos, (select count(*) from app.usuarios)::int usuarios,
    (select count(*) from app.prazos)::int prazos, (select count(*) from app.andamentos)::int andamentos, (select count(*) from app.alertas)::int alertas`)).rows[0];

for (const nomeArquivo of versoes) {
  const { versao, arquivos } = JSON.parse(readFileSync(join(raizDb, 'versoes', nomeArquivo), 'utf8'));
  const lista = Object.keys(arquivos);

  // 1. Arquivos publicados intactos.
  const alterados = lista.filter((a) => !existsSync(join(raizDb, a)) || hash(readFileSync(join(raizDb, a))) !== arquivos[a]);
  ok(alterados.length === 0, `${versao}: os ${lista.length} arquivos do banco publicados não mudaram${alterados.length ? ` (mudaram: ${alterados.join(', ')})` : ''}`);

  // 4. Banco usado: só a demonstração, e com escritório de verdade.
  for (const escritorioDeVerdade of [false, true]) {
    const rotulo = `${versao}, banco usado ${escritorioDeVerdade ? 'com escritório de verdade' : 'só com a demonstração'}`;
    const db = await bancoDaVersao(versao, lista);
    try {
      await usar(db, { escritorioDeVerdade });
      const antes = await contar(db);
      await aplicarPendentes(db);
      const depois = await contar(db);
      ok(Object.keys(antes).every((k) => depois[k] >= antes[k]), `${rotulo}: atualizou sem perder nada (${JSON.stringify(antes)} → ${JSON.stringify(depois)})`);
    } catch (e) {
      ok(false, `${rotulo}: atualização falhou: ${e.message}`);
    }
    await db.close();
  }

  // 2. Banco daquela versão, com os dados de demonstração.
  const db = await bancoDaVersao(versao, lista);
  const antes = await contar(db);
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
  const depois = await contar(db);
  ok(depois.processos >= antes.processos && depois.usuarios >= antes.usuarios && depois.prazos >= antes.prazos && depois.andamentos >= antes.andamentos,
    `${versao}: nenhum dado perdido (${JSON.stringify(antes)} → ${JSON.stringify(depois)})`);
  ok((await aplicarPendentes(db)).length === 0, `${versao}: rodar de novo não aplica nada`);
  await db.close();
}

// 5. O processo do banco do app de desktop (servidor-dev.mjs) sobe por cima de um banco usado da
//    versão publicada mais antiga, gravado em pasta como no computador do escritório.
{
  const { versao, arquivos } = JSON.parse(readFileSync(join(raizDb, 'versoes', versoes[0]), 'utf8'));
  const pasta = mkdtempSync(join(tmpdir(), 'sciadv-banco-'));
  const db = await bancoDaVersao(versao, Object.keys(arquivos), { dataDir: pasta });
  await usar(db, { escritorioDeVerdade: true });
  await db.close();
  const saida = await new Promise((resolve) => {
    const filho = spawn(process.execPath, [join(raizDb, 'scripts', 'servidor-dev.mjs')], {
      env: { ...process.env, SCIADV_DB_DIR: pasta, DB_PORTA: String(40000 + Math.floor(Math.random() * 20000)) }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let texto = '';
    const prazo = setTimeout(() => { filho.kill(); resolve({ ok: false, texto: `${texto}\n(não ficou pronto em 120 s)` }); }, 120_000);
    const ler = (d) => {
      texto += d;
      if (texto.includes('[db] Postgres em')) { clearTimeout(prazo); filho.kill(); resolve({ ok: true, texto }); }
    };
    filho.stdout.on('data', ler);
    filho.stderr.on('data', ler);
    filho.on('exit', (codigo) => { clearTimeout(prazo); resolve({ ok: texto.includes('[db] Postgres em'), texto: `${texto}\n(saiu com ${codigo})` }); });
  });
  ok(saida.ok, `o banco do app sobe por cima de um banco usado da ${versao}${saida.ok ? '' : `:\n${saida.texto}`}`);
  rmSync(pasta, { recursive: true, force: true });
}

if (falhas) {
  console.error(`\n${falhas} verificação(ões) falharam`);
  process.exit(1);
}
console.log('\natualização entre versões: tudo certo');
