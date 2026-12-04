import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { DEMO, entrar, semTour } from './apoio.ts';

// Clientes e atendimento (backlog 181, 187 e 188) no navegador: o pré-cadastro de ponta a ponta e a
// página pública do escritório com agendamento, com o axe nas páginas abertas ao público.

async function semViolacoes(page: import('@playwright/test').Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

const cpf = () => {
  const base = Array.from({ length: 9 }, (_, i) => (i * 7 + Math.floor(Date.now() / 13)) % 10);
  const dv = (ns: number[]) => { const r = (ns.reduce((s, n, i) => s + n * (ns.length + 1 - i), 0) * 10) % 11; return r === 10 ? 0 : r; };
  return [...base, dv(base), dv([...base, dv(base)])].join('');
};

test('pré-cadastro: o escritório gera o link, o cliente preenche e o escritório aprova', async ({ page, browser }) => {
  await entrar(page, DEMO.helena);
  await page.goto('/atendimento?aba=precadastros');
  await semTour(page);
  await page.locator('#pc-nome').fill('Cliente do Navegador');
  await page.getByRole('button', { name: 'Gerar link' }).click();
  const link = (await page.getByRole('status').filter({ hasText: '/cadastro/' }).first().textContent())!.trim();
  const caminho = new URL(link).pathname;

  const publico = await (await browser.newContext()).newPage();
  await publico.goto(caminho);
  await expect(publico.getByRole('heading', { name: 'Seu cadastro' })).toBeVisible();
  expect(await semViolacoes(publico)).toEqual([]);
  await publico.locator('#nome').fill('Cliente do Navegador Silva');
  await publico.locator('#documento').fill(cpf());
  await publico.locator('#email').fill('navegador@cliente.test');
  await publico.locator('#profissao').fill('Professora');
  await publico.locator('input[name=aceite]').check();
  await publico.getByRole('button', { name: 'Enviar cadastro' }).click();
  await expect(publico.getByText(/Recebemos seu cadastro/)).toBeVisible();

  await page.goto('/atendimento?aba=precadastros');
  await page.getByRole('link', { name: 'Cliente do Navegador Silva' }).first().click();
  await expect(page.getByText('Professora')).toBeVisible();
  await page.getByRole('button', { name: 'Aprovar e cadastrar o cliente' }).click();
  await expect(page).toHaveURL(/\/clientes\/[0-9a-f-]{36}/);
  await expect(page.getByRole('heading', { name: 'Cliente do Navegador Silva' })).toBeVisible();
  expect(await semViolacoes(page)).toEqual([]);
});

test('página do escritório: agenda aberta e cliente marca horário sem login', async ({ page, browser }) => {
  await entrar(page, DEMO.helena);
  await page.goto('/atendimento?aba=pagina');
  await semTour(page);
  const slug = `pw-${Date.now().toString(36)}`;
  await page.locator('#pg-slug').fill(slug);
  await page.locator('input[name=ativa]').first().check();
  await page.locator('#pg-apres').fill('Escritório de teste do navegador.');
  await page.getByRole('button', { name: 'Salvar página' }).click();
  await expect(page.getByText('Página do escritório salva.')).toBeVisible();
  await page.locator('input[name=ativa]').nth(1).check();
  for (const dia of await page.locator('input[name=diasSemana]').all()) await dia.check();
  await page.locator('#ag-ini').fill('07:00');
  await page.locator('#ag-fim').fill('22:00');
  await page.locator('#ag-ant').fill('0');
  await page.locator('#ag-jan').fill('5');
  await page.getByRole('button', { name: 'Salvar minha agenda' }).click();
  await expect(page.getByText('Sua agenda aberta foi salva.')).toBeVisible();

  const publico = await (await browser.newContext()).newPage();
  await publico.goto(`/e/${slug}`);
  await expect(publico.getByText('Escritório de teste do navegador.')).toBeVisible();
  expect(await semViolacoes(publico)).toEqual([]);
  await publico.getByRole('navigation', { name: 'Advogados' }).getByRole('link', { name: /Helena/ }).click();
  await publico.locator('label').filter({ has: publico.locator('input[name=horario]') }).last().click();
  await publico.locator('#ag-nome').fill('Visitante do Navegador');
  await publico.locator('#ag-email').fill('visitante@lead.test');
  await publico.locator('#ag-assunto').fill('Quero revisar um contrato.');
  await publico.locator('#agendar input[name=aceite], section[aria-labelledby=agendar] input[name=aceite]').first().check();
  await publico.getByRole('button', { name: 'Confirmar horário' }).click();
  await expect(publico.getByText(/Marcado com Helena/)).toBeVisible();
  expect(await semViolacoes(publico)).toEqual([]);
});
