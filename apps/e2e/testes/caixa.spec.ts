import AxeBuilder from '@axe-core/playwright';
import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, entrar, semTour } from './apoio.ts';

// Atendimento e captação (backlog 301 a 320) no navegador: a caixa com a conversa que chegou pelo
// WhatsApp, a triagem, a resposta, a proposta de honorários pelo link público e a conferência da
// publicidade pelo Provimento 205/2021.

const ESCRITORIO = '5c1ad000-0000-4000-8000-000000000001';
const SEGREDO = 'segredo-do-navegador-e2e';
const NUMERO = '5531944443333';

async function graves(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
}

/** Entra na API como a sócia, para preparar o que a tela não cria (o aviso do WhatsApp). */
async function tokenApi(request: import('@playwright/test').APIRequestContext) {
  const api = process.env.SCIADV_E2E_API!;
  const { token } = await (await request.post(`${api}/auth/entrar`, { data: { email: DEMO.helena, senha: 'sciadv123' } })).json();
  return { api, token };
}

test('caixa de atendimento: o WhatsApp de um número novo vira conversa, triagem e resposta', async ({ page, request }) => {
  test.setTimeout(120_000);
  const { api, token } = await tokenApi(request);
  const cab = { authorization: `Bearer ${token}` };
  await request.put(`${api}/whatsapp/config`, { headers: cab, data: { telefoneId: '1234567890', modelo: 'aviso_prazo', token: 'token-whatsapp-teste' } });
  const rec = await (await request.put(`${api}/whatsapp/recebimento`, { headers: cab, data: { appSecret: SEGREDO, verifyToken: 'verificacao-navegador-123' } })).json();
  const corpo = JSON.stringify({
    entry: [{ changes: [{ value: { messages: [{ id: `wamid.NAV${Date.now()}`, from: NUMERO, type: 'text', text: { body: 'Boa tarde, fui demitida e queria saber meus direitos' } }] } }] }],
  });
  const aviso = await request.post(`${api}${rec.caminho}`, {
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', SEGREDO).update(corpo).digest('hex')}` },
    data: corpo,
  });
  expect((await aviso.json()).recebidas).toBe(1);

  await entrar(page, DEMO.helena);
  await page.goto('/atendimento?aba=caixa');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Conversas' })).toBeVisible();
  const conversa = page.getByRole('link').filter({ hasText: '44443333' }).first();
  await expect(conversa).toBeVisible();
  expect(await graves(page)).toEqual([]);

  await conversa.click();
  await expect(page.getByText('Boa tarde, fui demitida e queria saber meus direitos')).toBeVisible();
  // A conversa está esperando o escritório e o canal é o WhatsApp.
  await expect(page.getByText('Esperando o escritório').first()).toBeVisible();
  await expect(page.getByText(/A pessoa escreveu nas últimas 24 horas/)).toBeVisible();

  // Triagem: área, urgência e comarca, conferidas por gente.
  const triagem = page.locator('section', { has: page.getByRole('heading', { name: 'Triagem' }) });
  await triagem.getByLabel('Área').selectOption('trabalhista');
  await triagem.getByLabel('Urgência').selectOption('alta');
  await triagem.getByLabel('Comarca').fill('Belo Horizonte');
  await triagem.getByLabel('Resumo').fill('Demissão sem justa causa');
  await triagem.getByRole('button', { name: 'Salvar triagem' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Triagem salva' })).toBeVisible();
  await expect(page.getByText('Trabalhista').first()).toBeVisible();

  // Resposta pelo WhatsApp, que aparece no fio da conversa.
  await page.getByLabel('Resposta').fill('Boa tarde! Podemos analisar o seu caso hoje mesmo.');
  await page.getByRole('button', { name: 'Responder' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Enviado: WhatsApp' })).toBeVisible();
  await expect(page.getByText('Boa tarde! Podemos analisar o seu caso hoje mesmo.').last()).toBeVisible();
  await expect(page.getByText('Esperando a pessoa').first()).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('proposta de honorários: o escritório monta, o cliente abre o link e escolhe uma opção', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await entrar(page, DEMO.helena);
  // Um lead novo pelo funil, para a proposta ter a quem ir.
  await page.goto('/captacao');
  await semTour(page);
  await page.getByText('+ Novo contato interessado').click();
  await page.locator('#f-nome').fill('Vera Proposta do Navegador');
  await page.locator('#f-tit').fill('Revisão de contrato');
  await page.locator('#f-tel').fill('(31) 93333-2222');
  await page.getByRole('button', { name: 'Registrar' }).click();
  await expect(page.getByText('Vera Proposta do Navegador').first()).toBeVisible();

  // A proposta, com duas opções e validade.
  await page.getByText('+ Nova proposta, com até três opções').click();
  const daqui30 = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  await page.locator('#p-oport').selectOption({ label: 'Vera Proposta do Navegador — Revisão de contrato' });
  await page.locator('#p-val').fill(daqui30);
  await page.locator('#p-nome0').fill('Só êxito');
  await page.locator('#p-ex0').fill('30');
  await page.locator('#p-nome1').fill('Entrada e parcelas');
  await page.locator('#p-ent1').fill('1000');
  await page.locator('#p-par1').fill('3');
  await page.locator('#p-vp1').fill('500');
  await page.getByRole('button', { name: 'Criar proposta' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Proposta criada' })).toBeVisible();

  // Enviada por e-mail (o WhatsApp do lead é falso); o link sai na mensagem da tela.
  const linha = page.locator('li', { has: page.getByText('Vera Proposta do Navegador') }).filter({ hasText: 'Rascunho' }).first();
  await linha.getByLabel('Por onde').selectOption('email');
  await linha.getByRole('button', { name: 'Enviar', exact: true }).click();
  // Sem e-mail configurado no ambiente de teste o envio falha, mas o link tem de aparecer igual.
  const aviso = page.locator('[role=status], [role=alert]').filter({ hasText: '/proposta/' }).first();
  await expect(aviso).toBeVisible();
  const caminho = new URL((await aviso.textContent())!.match(/https?:\/\/\S+/)![0]).pathname;

  // O cliente abre o link, sem login, e escolhe a segunda opção.
  const cliente = await (await browser.newContext()).newPage();
  // O link que o escritório vê aponta para o endereço configurado do escritório; no teste, o que
  // vale é o caminho, aberto no servidor do próprio teste.
  await cliente.goto(new URL(caminho, process.env.SCIADV_E2E_WEB!).toString());
  await expect(cliente.getByRole('heading', { name: 'Proposta de honorários' })).toBeVisible();
  await expect(cliente.getByText('Só êxito')).toBeVisible();
  await expect(cliente.getByText('3 parcela(s) de')).toBeVisible();
  expect(await graves(cliente)).toEqual([]);
  await cliente.getByText('Entrada e parcelas').click();
  await cliente.getByRole('button', { name: 'Escolher esta opção' }).click();
  // Respondida: a página passa a dizer que a escolha está feita e não deixa escolher de novo.
  await expect(cliente.getByText('Você já escolheu uma opção. O escritório entra em contato.')).toBeVisible();
  await expect(cliente.getByRole('button', { name: 'Escolher esta opção' })).toHaveCount(0);
  await expect(cliente.getByText('Opção escolhida')).toBeVisible();

  // No escritório, a proposta aparece aceita e o fechamento gera contrato e parcelas.
  await page.reload();
  const aceita = page.locator('li', { has: page.getByText('Vera Proposta do Navegador') }).filter({ hasText: 'Aceita' }).first();
  await expect(aceita).toBeVisible();
  await aceita.getByRole('button', { name: 'Fechar: gerar contrato e parcelas' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'lançamento(s) no financeiro' })).toBeVisible();
});

test('publicidade: o texto com promessa de resultado é apontado e a decisão fica registrada', async ({ page }) => {
  await entrar(page, DEMO.helena);
  await page.goto('/captacao');
  await semTour(page);
  await page.locator('#pub-tit').fill('Post sobre rescisão');
  await page.locator('#pub-onde').selectOption('instagram');
  await page.locator('#pub-texto').fill('Garantimos a sua rescisão! A partir de R$ 99, só hoje.');
  await page.getByRole('button', { name: 'Conferir e guardar' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'ponto(s) a olhar' })).toBeVisible();
  const item = page.locator('li', { has: page.getByText('Post sobre rescisão') }).first();
  await expect(item.getByText(/Promessa de resultado/)).toBeVisible();
  await expect(item.getByText(/Mercantilização/)).toBeVisible();
  await item.getByRole('button', { name: 'Vou ajustar' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Decisão registrada' })).toBeVisible();
  await expect(page.locator('li', { has: page.getByText('Post sobre rescisão') }).first().getByText('a ajustar')).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('como atendemos: horário, meta, rodízio e modelo do WhatsApp', async ({ page }) => {
  await entrar(page, DEMO.helena);
  await page.goto('/atendimento?aba=como');
  await semTour(page);
  await page.getByLabel('Abre às').fill('08:30');
  await page.getByLabel('Fecha às').fill('18:30');
  await page.getByLabel('Meta de primeira resposta (min)').fill('45');
  await page.getByLabel(/Responder sozinho quem escreve fora do horário/).check();
  await page.getByLabel('Linha a mais na resposta fora do horário').fill('Plantão: (31) 90000-0000.');
  await page.getByLabel('Distribuição dos leads').selectOption('rodizio');
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Atendimento configurado' })).toBeVisible();

  await page.getByLabel('Nome na Meta').fill('aviso_cliente_navegador');
  await page.getByLabel('Nome na tela').fill('Aviso ao cliente');
  await page.getByLabel('Texto do modelo').fill('Olá {{1}}, temos novidade no seu caso. {{2}}');
  const campos = page.locator('select[name=campos]');
  await campos.nth(0).selectOption('cliente');
  await campos.nth(1).selectOption('escritorio');
  await page.getByRole('button', { name: 'Guardar modelo' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Modelo guardado' })).toBeVisible();
  await expect(page.getByText('aviso_cliente_navegador')).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // A meta nova aparece na caixa.
  await page.goto('/atendimento?aba=caixa');
  await expect(page.getByText('Meta de primeira resposta: 45 min')).toBeVisible();
});
