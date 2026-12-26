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

// --- Vigia dos serviços e registro com rodízio (backlog 221 e 222) ---------------------------------
const { criarRegistroRotativo, registrarReinicio, criarVigia } = require('../src/vigia.cjs');

test('registro com rodízio: passa do limite, roda e guarda só os mais recentes', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'sciadv-log-'));
  const arq = path.join(pasta, 'api.log');
  const r = criarRegistroRotativo(arq, { limite: 100, manter: 2 });
  for (let i = 0; i < 10; i++) r.escrever(`${String(i).repeat(40)}\n`);
  const arquivos = fs.readdirSync(pasta).sort();
  assert.deepEqual(arquivos, ['api.1.log', 'api.2.log', 'api.log']);
  for (const a of arquivos) assert.ok(fs.statSync(path.join(pasta, a)).size <= 100, `${a} dentro do limite`);
  assert.match(fs.readFileSync(arq, 'utf8'), /9{40}/);
  r.novaExecucao();
  assert.equal(fs.existsSync(arq), false);
  registrarReinicio(pasta, { servico: 'api', motivo: 'teste', agora: new Date('2026-12-04T10:00:00Z') });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(pasta, 'reinicios.jsonl'), 'utf8')), { em: '2026-12-04T10:00:00.000Z', servico: 'api', motivo: 'teste' });
});

test('vigia: reinicia o serviço que não responde 3 vezes ou que parou, e desiste depois de 5 por hora', async () => {
  const reiniciados = [];
  const falhas = [];
  let responde = false;
  let relogio = 0;
  const vigia = criarVigia({
    servicos: ['api'], verificar: async () => responde, reiniciar: async (nome, motivo) => { reiniciados.push(`${nome}: ${motivo}`); },
    falhar: (m) => falhas.push(m), agora: () => relogio,
  });
  await vigia.tique(); await vigia.tique();
  assert.equal(reiniciados.length, 0, 'duas falhas ainda não reiniciam');
  await vigia.tique();
  assert.deepEqual(reiniciados, ['api: não respondeu 3 vezes seguidas']);
  responde = true;
  await vigia.tique();
  responde = false;
  await vigia.tique(); await vigia.tique();
  assert.equal(reiniciados.length, 1, 'a contagem zera quando volta a responder');

  for (let i = 0; i < 4; i++) await vigia.servicoParou('api', 1);
  assert.equal(reiniciados.length, 5);
  assert.equal(falhas.length, 0);
  await vigia.servicoParou('api', 1);
  assert.equal(reiniciados.length, 5, 'o sexto na mesma hora não reinicia');
  assert.match(falhas[0], /reiniciado 5 vezes na última hora/);

  relogio += 61 * 60 * 1000;
  await vigia.servicoParou('api', 1);
  assert.equal(reiniciados.length, 6, 'depois de uma hora, volta a reiniciar');
});

test('vigia: reinício que não volta cai no erro de sempre', async () => {
  const falhas = [];
  const vigia = criarVigia({ servicos: ['web'], verificar: async () => true, reiniciar: async () => { throw new Error('porta ocupada'); }, falhar: (m) => falhas.push(m) });
  assert.equal(await vigia.servicoParou('web', 3), false);
  assert.match(falhas[0], /"web" parou \(código 3\) e não voltou: porta ocupada/);
});

// Instalar por cima da versão anterior (reclamação do escritório: "não sobrepõe, ou demora demais").
// O instalador pronto do electron-builder renomeia os quase 18 mil arquivos da instalação antiga um
// a um e desiste se um deles estiver em uso. Estes testes guardam o desvio escrito em
// apps/desktop/instalador.nsh, que remove a versão anterior de uma vez, sem chamar o
// desinstalador dela.
test('instalador: remove a versão anterior sem o desinstalador antigo e sem o vai-e-volta de renomear', () => {
  const nsh = fs.readFileSync(path.join(__dirname, '..', 'instalador.nsh'), 'utf8');

  // Apaga a pasta da versão anterior e tira a chave do registro, para o electron-builder não
  // chamar o desinstalador antigo (é ele que falha com "Falha ao desinstalar ...: 2").
  assert.match(nsh, /!macro sciadvRemoverAnterior/);
  assert.match(nsh, /RMDir \/r "\$3"/);
  assert.match(nsh, /DeleteRegKey \$\{HIVE\}/);
  // Só apaga se a pasta for mesmo a do SciAdv.
  assert.match(nsh, /\$\{AndIf\} \$\{FileExists\} "\$3\\\$\{APP_EXECUTABLE_FILENAME\}"/);

  // Quem instala à mão é avisado antes, porque a remoção acontece antes das telas do instalador;
  // na atualização automática (silenciosa) não há ninguém para avisar.
  assert.match(nsh, /\$\{IfNot\} \$\{Silent\}/);
  assert.match(nsh, /MB_OKCANCEL[\s\S]*?será substituída/);

  // Desinstalar também vira uma passada só.
  assert.match(nsh, /!macro customRemoveFiles[\s\S]*?RMDir \/r \$INSTDIR[\s\S]*?!macroend/);

  // O SciAdv (e os processos filhos) é fechado antes, e a tarefa do serviço parada, senão ela o
  // levanta de novo no meio da instalação.
  assert.match(nsh, /schtasks \/End \/TN "SciAdvServidor"/);
  assert.match(nsh, /taskkill \/F \/T \/IM "\$\{APP_EXECUTABLE_FILENAME\}"/);
});

test('instalador: o electron-builder continua incluindo o nosso arquivo', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', 'electron-builder.yml'), 'utf8');
  assert.match(yml, /include: instalador\.nsh/);
});
