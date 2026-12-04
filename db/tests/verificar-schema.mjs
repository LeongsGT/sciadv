// Aplica migrações e seeds num Postgres em memória (PGlite) e verifica as garantias do schema:
// isolamento entre escritórios, sigilo interno, trava de evidência, auditoria e esteiras.
// Uso: npm run db:verificar
import { PGlite } from '@electric-sql/pglite';
import { aplicarPendentes, aplicarSql } from '../scripts/aplicar.mjs';

const db = new PGlite();

let falhas = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FALHOU'} ${msg}`);
  if (!cond) falhas++;
};
const falhaCom = async (msg, fn, trecho) => {
  try {
    await fn();
    ok(false, `${msg} (deveria ter sido recusado)`);
  } catch (e) {
    ok(!trecho || e.message.includes(trecho), `${msg} → recusado: ${e.message}`);
  }
};

// Número CNJ válido: DV = 98 - (N AAAA J TR OOOO 00 mod 97)
const cnj = (seq, ano = '2026', j = '8', tr = '13', orgao = '0024') => {
  const n = String(seq).padStart(7, '0');
  const dv = 98n - (BigInt(n + ano + j + tr + orgao + '00') % 97n);
  return n + String(dv).padStart(2, '0') + ano + j + tr + orgao;
};

// Contexto da sessão como a API faz (aqui no nível da sessão, pois o PGlite tem uma conexão só).
const como = async (papelBanco, tenant, usuario) => {
  await db.exec('reset role');
  await db.query(`select set_config('app.tenant_id', $1, false), set_config('app.user_id', $2, false)`,
    [tenant ?? '', usuario ?? '']);
  await db.exec(`set role ${papelBanco}`);
};
const um = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const contar = async (sql, params = []) => Number((await um(sql, params)).n);

// 1. Migrações e seeds -------------------------------------------------------------
try {
  await aplicarSql(db, ['migrations', 'seeds']);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
ok(true, 'migrações e seeds aplicadas');

// 2. Número CNJ --------------------------------------------------------------------
ok((await um(`select app.cnj_valido($1) v`, [cnj(1234)])).v === true, 'CNJ com DV correto é aceito');
const errado = cnj(1234).slice(0, 7) + '00' + cnj(1234).slice(9);
ok((await um(`select app.cnj_valido($1) v`, [errado])).v === false, 'CNJ com DV errado é recusado');
ok((await um(`select app.cnj_formatar($1) f`, [cnj(1234)])).f.match(/^\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}$/),
  'formatação NNNNNNN-DD.AAAA.J.TR.OOOO');

// 3. Dois escritórios criados pelo fluxo de cadastro -------------------------------
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const socioA = '00000000-0000-4000-8000-0000000000a1';
const assocA = '00000000-0000-4000-8000-0000000000a2';
const socioB = '00000000-0000-4000-8000-0000000000b1';

for (const [esc, socio, nome] of [[A, socioA, 'Escritório A'], [B, socioB, 'Escritório B']]) {
  await como('sciadv_app', esc, socio);
  await db.query(`insert into app.escritorios (id, nome) values ($1, $2)`, [esc, nome]);
  await db.query(`insert into app.usuarios (id, nome, email, papel) values ($1, 'Sócia', $2, 'socio_admin')`,
    [socio, `socia@${esc.slice(-1)}.test`]);
  await db.query(`select app.semear_escritorio()`);
}
await como('sciadv_app', A, socioA);
await db.query(`insert into app.usuarios (id, nome, email, papel) values ($1, 'Associado', 'assoc@a.test', 'associado')`, [assocA]);
ok(await contar(`select count(*) n from app.esteira_modelos`) === 6, '6 modelos de esteira semeados por escritório');
ok(await contar(`select count(*) n from app.tipos_prazo`) === 13, 'tipos de prazo globais visíveis ao escritório');

// 4. Isolamento ---------------------------------------------------------------------
const proc = (await um(
  `insert into app.processos (numero_cnj, origem, responsavel_id, criado_por) values ($1, 'cnj', $2, $2) returning id`,
  [cnj(1), socioA])).id;
await como('sciadv_app', B, socioB);
ok(await contar(`select count(*) n from app.processos`) === 0, 'escritório B não vê processos de A');
ok(await contar(`select count(*) n from app.usuarios`) === 1, 'escritório B só vê seus usuários');
await falhaCom('B não grava linha com escritorio_id de A',
  () => db.query(`insert into app.pessoas (escritorio_id, tipo, nome) values ($1, 'fisica', 'X')`, [A]),
  'row-level security');
await como('sciadv_app', null, null);
ok(await contar(`select count(*) n from app.processos`) === 0, 'sem tenant na sessão, nada é visível');
await como('sciadv_worker', null, null);
ok(await contar(`select count(*) n from app.escritorios`) === 2, 'worker enxerga todos os escritórios');

// 5. Sigilo interno -----------------------------------------------------------------
await como('sciadv_app', A, socioA);
const tipoApelacao = (await um(`select id from app.tipos_prazo where codigo = 'apelacao'`)).id;
const prazo = (await um(
  `insert into app.prazos (processo_id, tipo_prazo_id, descricao, quantidade, unidade, data_inicio_contagem,
                           vencimento_calculado, data_vencimento, memoria_calculo, versao_motor, responsavel_id, criado_por)
   values ($1, $2, 'Apelação', 15, 'dias_uteis', '2026-03-02', '2026-03-20', '2026-03-20', '{}', 'teste', $3, $3)
   returning id`, [proc, tipoApelacao, socioA])).id;
await db.query(`insert into app.processo_acessos (processo_id, usuario_id) values ($1, $2)`, [proc, socioA]);
await db.query(`update app.processos set sigiloso_interno = true where id = $1`, [proc]);
ok(await contar(`select count(*) n from app.processos`) === 1, 'sócia designada vê o processo sigiloso');
await como('sciadv_app', A, assocA);
ok(await contar(`select count(*) n from app.processos`) === 0, 'associado não designado não vê o processo sigiloso');
ok(await contar(`select count(*) n from app.prazos`) === 0, '… nem os prazos dele');
await como('sciadv_app', A, socioA);
await db.query(`update app.processos set sigiloso_interno = false where id = $1`, [proc]);

// 6. Trava de evidência (RF-M5.7) ---------------------------------------------------
await como('sciadv_app', A, assocA);
await falhaCom('prazo cumprido sem comprovante',
  () => db.query(`update app.prazos set status = 'cumprido' where id = $1`, [prazo]), 'comprovante');
await falhaCom('associado baixa sem comprovante',
  () => db.query(`update app.prazos set status = 'cumprido_sem_comprovante', justificativa_baixa = 'Protocolado no balcão, recibo perdido' where id = $1`, [prazo]),
  'sócio ou coordenador');
const doc = (await um(
  `insert into app.documentos (processo_id, tipo, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por)
   values ($1, 'peca', 'apelacao.pdf', 'k1', 'application/pdf', 1000, repeat('a', 64), $2) returning id`, [proc, assocA])).id;
await falhaCom('documento que não é comprovante de protocolo',
  () => db.query(`update app.prazos set status = 'cumprido', comprovante_id = $2 where id = $1`, [prazo, doc]),
  'comprovante_protocolo');
const recibo = (await um(
  `insert into app.documentos (processo_id, tipo, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por)
   values ($1, 'comprovante_protocolo', 'recibo.pdf', 'k2', 'application/pdf', 1000, repeat('b', 64), $2) returning id`, [proc, assocA])).id;
await db.query(`update app.prazos set status = 'cumprido', comprovante_id = $2 where id = $1`, [prazo, recibo]);
const baixa = await um(`select status, baixado_por from app.prazos where id = $1`, [prazo]);
ok(baixa.status === 'cumprido' && baixa.baixado_por === assocA, 'baixa com comprovante registra quem baixou');
await falhaCom('associado reabre prazo baixado',
  () => db.query(`update app.prazos set status = 'aberto' where id = $1`, [prazo]), 'reabrir');
await falhaCom('API apaga prazo',
  () => db.query(`delete from app.prazos where id = $1`, [prazo]), 'permission denied');
await falhaCom('vencimento alterado sem justificativa',
  () => db.query(`update app.prazos set data_vencimento = '2026-03-23' where id = $1`, [prazo]), 'check constraint');

// 7. Auditoria ----------------------------------------------------------------------
ok(await contar(`select count(*) n from audit.logs`) === 0, 'associado não lê a auditoria');
await como('sciadv_app', A, socioA);
const logs = await contar(`select count(*) n from audit.logs where tabela = 'app.prazos' and registro_id = $1`, [prazo]);
ok(logs >= 2, `auditoria registrou criação e baixa do prazo (${logs} registros)`);
const ultimo = await um(`select usuario_id, campos_alterados from audit.logs where tabela = 'app.prazos' order by id desc limit 1`);
ok(ultimo.usuario_id === assocA && ultimo.campos_alterados.includes('status'), 'log guarda autor e campos alterados');
await falhaCom('API insere direto na auditoria',
  () => db.query(`insert into audit.logs (tabela, registro_id, operacao) values ('x', '1', 'INSERT')`), 'permission denied');
await como('postgres', null, null);
await falhaCom('nem o dono altera a auditoria',
  () => db.query(`update audit.logs set operacao = 'DELETE'`), 'somente inserção');
await como('sciadv_app', B, socioB);
const logsB = await um(`select count(*) n, count(*) filter (where escritorio_id <> $1) outros from audit.logs`, [B]);
ok(Number(logsB.n) > 0 && Number(logsB.outros) === 0, `sócio de B vê só a auditoria de B (${logsB.n} registros)`);

// 8. Esteira: concluir uma etapa libera a próxima -----------------------------------
await como('sciadv_app', A, socioA);
const t1 = (await um(`insert into app.tarefas (processo_id, titulo, responsavel_id, criado_por) values ($1, 'Redigir', $2, $2) returning id`, [proc, assocA])).id;
const t2 = (await um(`insert into app.tarefas (processo_id, titulo, responsavel_id, depende_de_id, status, criado_por)
                      values ($1, 'Revisar', $2, $3, 'bloqueada', $2) returning id`, [proc, socioA, t1])).id;
await db.query(`update app.tarefas set status = 'concluida', concluida_em = now() where id = $1`, [t1]);
ok((await um(`select status from app.tarefas where id = $1`, [t2])).status === 'a_fazer', 'etapa seguinte liberada ao concluir a anterior');

// 9. Alertas e calendário -----------------------------------------------------------
await falhaCom('desligar alerta crítico',
  () => db.query(`insert into app.preferencias_alerta (usuario_id, nivel, canal, ativo) values ($1, 'critico', 'whatsapp', false)`, [socioA]),
  'check constraint');
const tjmg = (await um(`select id from ref.tribunais where sigla = 'TJMG'`)).id;
const evs = await contar(`select count(*) n from ref.eventos_aplicaveis($1::smallint, null, '2026-12-01', '2027-01-31')`, [tjmg]);
ok(evs === 3, `calendário de dez/2026 a jan/2027 traz Natal, recesso e 1º de janeiro (${evs})`);
await falhaCom('API altera calendário de referência',
  () => db.query(`delete from ref.calendario_eventos`), 'permission denied');

// 9b. Senhas: cada um troca a sua; só sócio define a de outra pessoa ----------------
{
  const hash = 'scrypt$16384$8$1$AAAA$BBBB';
  await como('sciadv_app', A, assocA);
  await db.query('select auth.definir_senha($1, $2)', [assocA, hash]);
  ok((await um('select auth.hash_minha_senha() h')).h === hash, 'associado troca a própria senha');
  await falhaCom('associado define senha da sócia',
    () => db.query('select auth.definir_senha($1, $2)', [socioA, hash]), 'Somente sócio');
  await falhaCom('API lê credenciais direto',
    () => db.query('select * from auth.credenciais'), 'permission denied');
  await como('sciadv_app', A, socioA);
  await db.query('select auth.definir_senha($1, $2)', [assocA, hash.replace('BBBB', 'CCCC')]);
  ok(true, 'sócia define a senha de alguém da equipe');
  await falhaCom('sócia de A define senha de usuário de B',
    () => db.query('select auth.definir_senha($1, $2)', [socioB, hash]), 'não encontrado');
}

// 10. Dados de demonstração carregam sobre o schema ------------------------------------
await db.exec('reset role');
try {
  await aplicarSql(db, ['dev']);
  await como('sciadv_app', '5c1ad000-0000-4000-8000-000000000001', '5c1ad000-0000-4000-8000-0000000000a1');
  ok(await contar(`select count(*) n from app.processos`) === 4, 'dados de demonstração carregados (4 processos)');
} catch (e) {
  ok(false, `dados de demonstração: ${e.message}`);
}

// 11. Atualização de um banco da v0.2.1 (sem registro de migrações) ----------------------
try {
  const antigo = new PGlite();
  // Banco como a v0.2.1 deixava: migrações 0001 a 0012, seeds e demo.sql, sem registro.
  const fs = await import('node:fs');
  const ler = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
  for (const f of fs.readdirSync(new URL('../migrations', import.meta.url)).filter((x) => x < '0013').sort()) {
    await antigo.exec(ler(`migrations/${f}`));
  }
  // Sementes que existiam na v0.2.1 (0001 a 0003); as posteriores entram pela atualização.
  for (const f of fs.readdirSync(new URL('../seeds', import.meta.url)).filter((x) => x < '0004').sort()) {
    await antigo.exec(ler(`seeds/${f}`));
  }
  await antigo.exec((await import('node:fs')).readFileSync(new URL('../dev/demo.sql', import.meta.url), 'utf8'));
  const aplicados = await aplicarPendentes(antigo);
  // Esperado: toda migração posterior à 0012 e todo arquivo de dev/ além do demo.sql original.
  const esperados = [
    ...fs.readdirSync(new URL('../migrations', import.meta.url)).filter((x) => x >= '0013').map((x) => `migrations/${x}`),
    ...fs.readdirSync(new URL('../seeds', import.meta.url)).filter((x) => x >= '0004').map((x) => `seeds/${x}`),
    ...fs.readdirSync(new URL('../dev', import.meta.url)).filter((x) => x.endsWith('.sql') && x !== 'demo.sql').map((x) => `dev/${x}`),
  ];
  ok(aplicados.length === esperados.length && esperados.every((x) => aplicados.includes(x)),
    `banco da v0.2.1 recebe só o que falta (${aplicados.join(', ') || 'nada'})`);
  const segunda = await aplicarPendentes(antigo);
  ok(segunda.length === 0, 'segunda abertura não reaplica nada');
  const senhas = Number((await antigo.query('select count(*) n from auth.credenciais')).rows[0].n);
  ok(senhas === 4, `usuários da demonstração ganharam senha (${senhas})`);
  const novo = new PGlite();
  const tudo = await aplicarPendentes(novo);
  ok(tudo.includes('dev/demo.sql') && tudo.includes('dev/demo_senhas.sql'), `banco novo recebe tudo (${tudo.length} arquivos)`);
} catch (e) {
  ok(false, `migrações incrementais: ${e.message}`);
}

await db.exec('reset role');
console.log(falhas === 0 ? '\nTodas as verificações passaram.' : `\n${falhas} verificação(ões) falharam.`);
process.exit(falhas === 0 ? 0 : 1);
