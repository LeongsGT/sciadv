// Testes dos módulos do app de desktop (backlog 113) que não precisam do Electron aberto:
// porta de acesso externo, modo offline, assinatura de código e a chave trazida da cópia externa.
// Rodam com `node --test`.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { abrirPortaExterna } = require('../src/externo.cjs');
const { criarOffline } = require('../src/offline.cjs');
const assinar = require('../scripts/assinar.cjs');

const registro = { info() {}, erro() {} };
const ouvir = (srv) => new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(srv.address().port)));
const pedir = (porta, cabecalhos = {}) => new Promise((ok, falha) => {
  http.get({ host: '127.0.0.1', port: porta, path: '/x', headers: cabecalhos }, (r) => {
    let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => ok({ status: r.statusCode, corpo: b, cabecalhos: r.headers }));
  }).on('error', falha);
});

test('porta externa: marca todo pedido como "de fora" e o navegador não consegue tirar a marca', async () => {
  const web = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json', 'x-teste': 'ok' }); res.end(JSON.stringify(req.headers)); });
  const portaWeb = await ouvir(web);
  const ext = abrirPortaExterna({ portaWeb, porta: 0, registro });
  await new Promise((r) => ext.once('listening', r));
  const r = await pedir(ext.address().port, { host: 'escritorio.ts.net', 'x-sciadv-externo': '0' });
  const h = JSON.parse(r.corpo);
  assert.equal(r.cabecalhos['x-teste'], 'ok');
  assert.equal(h['x-sciadv-externo'], '1');
  assert.equal(h['x-forwarded-proto'], 'https');
  assert.equal(h['x-forwarded-host'], 'escritorio.ts.net');
  assert.equal(ext.address().address, '127.0.0.1', 'só aceita conexão deste computador');
  web.close();
  const fora = await pedir(ext.address().port);
  assert.equal(fora.status, 502);
  ext.close();
});

function offlineFalso(respostas) {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'sciadv-offline-'));
  const pedidos = [];
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (t) => Buffer.from(`CIFRADO:${Buffer.from(t).toString('base64')}`),
    decryptString: (b) => Buffer.from(b.toString().replace('CIFRADO:', ''), 'base64').toString(),
  };
  const session = { defaultSession: { fetch: async (url, init = {}) => { pedidos.push({ url, init }); return respostas.shift() ?? new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }); } } };
  return { o: criarOffline({ pastaDados: pasta, registro, safeStorage, session }), pasta, pedidos };
}
const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });

test('offline: guarda o pacote cifrado e mostra sem servidor', async () => {
  const { o, pasta } = offlineFalso([json({ usuario: 'Helena', prazos: [{ descricao: 'Réplica' }] })]);
  assert.equal(o.temPacote(), false);
  assert.equal(await o.atualizar('http://servidor:47800'), true);
  assert.equal(o.temPacote(), true);
  assert.match(fs.readFileSync(path.join(pasta, 'offline', 'pacote.bin'), 'utf8'), /^CIFRADO:/, 'nada em texto aberto no disco');
  assert.equal(o.dados().pacote.prazos[0].descricao, 'Réplica');
  // Sem sessão (o servidor devolve a tela de entrada), o pacote guardado não é trocado.
  assert.equal(await o.atualizar('http://servidor:47800'), false);
  assert.equal(o.dados().pacote.usuario, 'Helena');
});

test('offline: anota tarefas e envia uma vez só quando o servidor volta', async () => {
  const { o, pedidos } = offlineFalso([new Response('<html>entrar</html>', { headers: { 'content-type': 'text/html' } }), json({ recebidos: 2, novos: 2 })]);
  assert.deepEqual(o.anotar({ titulo: '   ' }), { erro: 'Escreva o que precisa ser feito.' });
  o.anotar({ titulo: 'Ligar para o cliente', data: '2026-12-10' });
  o.anotar({ titulo: 'Pegar cópia no fórum', data: 'data errada' });
  const [a, b] = o.dados().pendentes;
  assert.equal(a.data, '2026-12-10');
  assert.equal(b.data, null);
  assert.notEqual(a.id, b.id);
  assert.equal(await o.sincronizar('http://servidor:47800'), null, 'sem sessão: guarda para depois');
  assert.equal(o.dados().pendentes.length, 2);
  assert.equal(await o.sincronizar('http://servidor:47800'), 2);
  assert.equal(o.dados().pendentes.length, 0);
  assert.equal(JSON.parse(pedidos.at(-1).init.body).itens.length, 2);
  assert.equal(await o.sincronizar('http://servidor:47800'), 0, 'nada pendente');
});

test('assinatura: sem configuração não assina; comando recebe o arquivo; erros claros', async () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'sciadv-assinar-'));
  const exe = path.join(pasta, 'SciAdv Setup.exe');
  fs.writeFileSync(exe, 'MZ');
  const antes = { ...process.env };
  try {
    delete process.env.SCIADV_ASSINATURA;
    await assinar({ path: exe });
    process.env.SCIADV_ASSINATURA = 'comando';
    process.env.SCIADV_ASSINAR_CMD = `node -e "require('fs').appendFileSync(process.argv[1], ' ASSINADO')" {arquivo}`;
    await assinar({ path: exe });
    assert.equal(fs.readFileSync(exe, 'utf8'), 'MZ ASSINADO');
    process.env.SCIADV_ASSINATURA = 'pfx';
    await assert.rejects(assinar({ path: exe, cscInfo: null }), /CSC_LINK/);
    process.env.SCIADV_ASSINATURA = 'azure';
    await assert.rejects(assinar({ path: exe }), /AZURE_TENANT_ID/);
    process.env.SCIADV_ASSINATURA = 'outro';
    await assert.rejects(assinar({ path: exe }), /desconhecida/);
  } finally {
    process.env = antes;
  }
});

test('cópia externa: a chave dos anexos trazida de outro computador é importada antes de abrir', () => {
  const { importarChavePendente } = require('../src/manutencao.cjs');
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'sciadv-chave-'));
  fs.mkdirSync(path.join(dados, 'backups'));
  const atual = Buffer.alloc(32, 1).toString('base64');
  const trazida = Buffer.alloc(32, 2).toString('base64');
  fs.writeFileSync(path.join(dados, 'chave-anexos'), atual);
  assert.equal(importarChavePendente(dados, registro), false, 'sem pendência, nada muda');
  fs.writeFileSync(path.join(dados, 'backups', 'chave-anexos.importar'), 'curta');
  assert.equal(importarChavePendente(dados, registro), false, 'chave inválida é ignorada');
  assert.equal(fs.readFileSync(path.join(dados, 'chave-anexos'), 'utf8'), atual);
  fs.writeFileSync(path.join(dados, 'backups', 'chave-anexos.importar'), trazida);
  assert.equal(importarChavePendente(dados, registro), true);
  assert.equal(fs.readFileSync(path.join(dados, 'chave-anexos'), 'utf8'), trazida);
  assert.equal(fs.readFileSync(path.join(dados, 'chave-anexos.anterior'), 'utf8'), atual, 'a anterior fica guardada');
  assert.equal(fs.existsSync(path.join(dados, 'backups', 'chave-anexos.importar')), false);
});
