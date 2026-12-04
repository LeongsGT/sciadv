// Arquivo morto (backlog 229): o processo arquivado há anos sai do dia a dia (andamentos compactados,
// texto dos documentos fora da busca) e volta inteiro quando é reativado.
import { PGlite } from '@electric-sql/pglite';
import { aplicarPendentes } from '../scripts/aplicar.mjs';

let falhas = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FALHA'} ${msg}`); if (!cond) falhas++; };
const ESC = '5c1ad000-0000-4000-8000-000000000001';
const HELENA = '5c1ad000-0000-4000-8000-0000000000a1';

const db = new PGlite();
await aplicarPendentes(db);
const um = async (sql, p = []) => (await db.query(sql, p)).rows[0];

const proc = (await um('select id from app.processos where escritorio_id = $1 order by id limit 1', [ESC])).id;
await db.query(`select set_config('app.tenant_id', $1, false), set_config('app.user_id', $2, false)`, [ESC, HELENA]);
await db.query(`insert into app.andamentos (escritorio_id, processo_id, data_hora, descricao)
  select $1, $2, now() - (i || ' days')::interval, 'Andamento ' || i from generate_series(1, 3) i`, [ESC, proc]);
const andamentos = Number((await um('select count(*)::int n from app.andamentos where processo_id = $1', [proc])).n);
ok(andamentos >= 3, `processo com ${andamentos} andamento(s)`);

const doc = (await um(
  `insert into app.documentos (escritorio_id, processo_id, tipo, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por, texto, texto_status)
   values ($1, $2, 'outro', 'peticao.pdf', 'arquivo-morto/teste.pdf', 'application/pdf', 10, repeat('a', 64), $3, 'texto da petição inicial guardada', 'extraido')
   returning id`, [ESC, proc, HELENA])).id;
await db.query(`update app.processos set status = 'arquivado' where id = $1`, [proc]);
await db.query(`select set_config('app.tenant_id', '', false), set_config('app.user_id', '', false)`);

await db.exec('set role sciadv_worker');
const saiu = Number((await um('select app.arquivar_processo($1) n', [proc])).n);
await db.exec('reset role');
ok(saiu >= andamentos + 1, `${saiu} registro(s) saíram do dia a dia`);
ok(Number((await um('select count(*)::int n from app.andamentos where processo_id = $1', [proc])).n) === 0, 'andamentos compactados');
ok((await um('select texto from app.documentos where id = $1', [doc])).texto === null, 'texto do documento fora da busca');
ok((await um('select texto from app.documentos_texto_arquivado where documento_id = $1', [doc]))?.texto === 'texto da petição inicial guardada', 'texto guardado no arquivo');
ok((await um('select arquivo_morto_em from app.processos where id = $1', [proc])).arquivo_morto_em !== null, 'processo marcado no arquivo morto');

await db.query(`select set_config('app.tenant_id', $1, false), set_config('app.user_id', $2, false)`, [ESC, HELENA]);
await db.query(`update app.processos set status = 'ativo' where id = $1`, [proc]);
await db.query(`select set_config('app.tenant_id', '', false), set_config('app.user_id', '', false)`);
ok(Number((await um('select count(*)::int n from app.andamentos where processo_id = $1', [proc])).n) === andamentos, 'reativar devolve os andamentos');
ok((await um('select texto from app.documentos where id = $1', [doc])).texto === 'texto da petição inicial guardada', 'reativar devolve o texto para a busca');
ok(!(await um('select 1 x from app.documentos_texto_arquivado where documento_id = $1', [doc])), 'arquivo do texto limpo');
ok((await um('select arquivo_morto_em from app.processos where id = $1', [proc])).arquivo_morto_em === null, 'processo fora do arquivo morto');

await db.close();
if (falhas) {
  console.error(`\n${falhas} verificação(ões) falharam`);
  process.exit(1);
}
console.log('\narquivo morto: tudo certo');
