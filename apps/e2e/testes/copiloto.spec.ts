import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, entrar, semTour } from './apoio.ts';

// IA que trabalha (backlog 321 a 340) no navegador: o copiloto com as fontes clicáveis, a regra do
// escritório testada antes de ligar e o que a IA não faz, escrito na tela.

const CHAVE = 'sk-ant-api03-chave-de-teste-e2e-1234567890ABCD';

async function graves(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
}

/** Liga a IA e o copiloto pela API, que é o que a tela de configurações faz. */
async function ligarIa(request: import('@playwright/test').APIRequestContext, extra: Record<string, unknown> = {}) {
  const api = process.env.SCIADV_E2E_API!;
  const { token } = await (await request.post(`${api}/auth/entrar`, { data: { email: DEMO.helena, senha: 'sciadv123' } })).json();
  const r = await request.put(`${api}/ia/config`, {
    headers: { authorization: `Bearer ${token}` },
    data: { chave: CHAVE, ativo: true, copiloto: true, ...extra },
  });
  expect(r.status()).toBe(200);
  return { api, token };
}

test('copiloto: pergunta em português, resposta com as fontes para conferir', async ({ page, request }) => {
  await ligarIa(request);
  await entrar(page, DEMO.helena);
  await page.goto('/copiloto');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Copiloto', exact: true })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  await page.getByLabel('Sua pergunta').fill('quais prazos vencem nos próximos dias?');
  await page.getByRole('button', { name: 'Perguntar' }).click();
  // A resposta aparece na lista de perguntas, com as fontes clicáveis.
  const item = page.locator('li', { has: page.getByText('quais prazos vencem nos próximos dias?') }).first();
  await expect(item).toBeVisible();
  await expect(item.getByText(/linha\(s\) de "prazos_que_vencem"/)).toBeVisible();
  const fonte = item.getByRole('link').first();
  await expect(fonte).toBeVisible();
  await expect(item.getByText('De onde veio a resposta (clique para conferir):')).toBeVisible();

  // O polegar entra na medida de acerto da IA.
  await item.getByRole('button', { name: 'Serviu', exact: true }).click();
  // Depois do polegar, o par de botões some e fica o registro do que a pessoa marcou.
  await expect(page.locator('li', { has: page.getByText('quais prazos vencem nos próximos dias?') }).first()
    .getByText('você marcou que serviu')).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('copiloto: o que ele não sabe responder ele diz, sem inventar', async ({ page, request }) => {
  await ligarIa(request);
  await entrar(page, DEMO.helena);
  await page.goto('/copiloto');
  await semTour(page);
  await page.getByLabel('Sua pergunta').fill('qual é a capital da Austrália?');
  await page.getByRole('button', { name: 'Perguntar' }).click();
  const item = page.locator('li', { has: page.getByText('qual é a capital da Austrália?') }).first();
  await expect(item.getByText(/não consigo responder com os dados do escritório/)).toBeVisible();
  await expect(item.getByText('sem consulta')).toBeVisible();
});

test('regras: criar, testar e ligar — e só liga depois do teste', async ({ page, request }) => {
  await ligarIa(request);
  await entrar(page, DEMO.helena);
  await page.goto('/regras');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Regras do escritório' })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  await page.locator('#r-nome').fill('Sentença: analisar recurso');
  await page.locator('#r-gatilho').selectOption({ label: 'Chegou uma intimação' });
  await page.locator('#cond-campo-0').selectOption('classificacao');
  await page.locator('#cond-op-0').selectOption('igual');
  await page.locator('#cond-valor-0').fill('sentenca');
  await page.locator('#a-tarefa').fill('Analisar cabimento de recurso');
  await page.locator('#a-dias').fill('3');
  await page.getByRole('button', { name: 'Criar regra (desligada)' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Regra criada' })).toBeVisible();

  const regra = page.locator('li', { has: page.getByText('Sentença: analisar recurso') }).first();
  await expect(regra.getByText('Ainda não testada. Teste antes de ligar.')).toBeVisible();
  // Ligar sem testar é recusado pela API, com o motivo na tela.
  await regra.getByRole('button', { name: 'Ligar', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Teste a regra' })).toBeVisible();

  await regra.getByRole('button', { name: 'Testar nos últimos 30 dias' }).click();
  await expect(page.getByRole('status').filter({ hasText: /teriam entrado nesta regra|Nenhum caso/ })).toBeVisible();
  await page.locator('li', { has: page.getByText('Sentença: analisar recurso') }).first().getByRole('button', { name: 'Ligar', exact: true }).click();
  await expect(page.locator('li', { has: page.getByText('Sentença: analisar recurso') }).first().getByText('ligada', { exact: true })).toBeVisible();

  // E a regra sai da lista quando apagada.
  await page.locator('li', { has: page.getByText('Sentença: analisar recurso') }).first().getByRole('button', { name: 'Apagar' }).click();
  await expect(page.getByText('Sentença: analisar recurso')).toHaveCount(0);
});

test('configurações: custo da IA, modelo por tarefa e o que a IA não faz', async ({ page, request }) => {
  await ligarIa(request);
  await entrar(page, DEMO.helena);
  // Uma pergunta para haver chamada registrada.
  await page.goto('/copiloto');
  await semTour(page);
  await page.getByLabel('Sua pergunta').fill('como está a carteira da equipe?');
  await page.getByRole('button', { name: 'Perguntar' }).click();
  await expect(page.locator('li', { has: page.getByText('como está a carteira da equipe?') }).first()).toBeVisible();

  await page.goto('/configuracoes');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Custo da IA' })).toBeVisible();
  await expect(page.getByText(/O SciAdv não inventa preço/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Modelo de cada tarefa' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'O que a IA não faz' })).toBeVisible();
  await expect(page.getByText(/não dá baixa em prazo/)).toBeVisible();

  // Cadastrar o preço faz o custo sair em reais.
  await page.getByText('Preço dos modelos').click();
  await page.locator('#pr-modelo').fill('claude-haiku-5-5');
  await page.locator('#pr-entrada').fill('150');
  await page.locator('#pr-saida').fill('750');
  await page.getByRole('button', { name: 'Guardar preço' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Preço guardado' })).toBeVisible();
});
