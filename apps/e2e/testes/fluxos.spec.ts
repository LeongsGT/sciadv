import { expect, test } from '@playwright/test';
import { DEMO, entrar, pdfMinimo, semTour } from './apoio.ts';

// Fluxos críticos no navegador (backlog 111): o que não pode quebrar sem alguém perceber.

test('entrada: senha errada avisa; certa leva ao Meu dia; sair volta para a entrada', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/entrar/);
  await page.getByLabel('E-mail').fill(DEMO.helena);
  await page.getByLabel('Senha').fill('senha-errada');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByText('E-mail ou senha incorretos.')).toBeVisible();

  await entrar(page, DEMO.helena);
  await expect(page.getByRole('heading', { name: /Olá, Helena/ })).toBeVisible();
  await page.getByRole('button', { name: /Sair/ }).click();
  await expect(page).toHaveURL(/\/entrar/);
});

test('intimação: abre, calcula e cria o prazo; ela sai da caixa de pendentes', async ({ page }) => {
  await entrar(page, DEMO.helena);
  await page.goto('/intimacoes');
  // A intimação semeada (preparar.ts) é de um processo da carteira: dá para criar o prazo direto.
  const link = page.locator('a[href^="/intimacoes/"]').filter({ hasText: 'teste no navegador' }).first();
  const aberta = (await link.getAttribute('href'))!;
  await link.click();
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Criar prazo a partir desta intimação' })).toBeVisible();

  await page.getByLabel('Descrição').fill('Manifestação (teste no navegador)');
  await page.getByRole('button', { name: 'Calcular vencimento' }).click();
  await expect(page.getByText('Vencimento fatal:')).toBeVisible();
  await page.getByRole('button', { name: 'Criar prazo' }).click();
  // Criado o prazo, a intimação está triada: volta para a caixa, que não a mostra mais.
  await expect(page).toHaveURL(/\/intimacoes$/);
  await expect(page.locator(`a[href="${aberta}"]`)).toHaveCount(0);
  await page.goto('/prazos');
  await expect(page.getByText('Manifestação (teste no navegador)').first()).toBeVisible();
});

test('prazo: baixa exige o comprovante e aceita o PDF', async ({ page }) => {
  await entrar(page, DEMO.helena);
  await page.goto(`/processos/${DEMO.procMarcos}`);
  await semTour(page);
  const baixa = page.getByText('Dar baixa (cumprido)').first();
  await expect(baixa).toBeVisible();
  const antes = await page.getByText('Dar baixa (cumprido)').count();
  await baixa.click();
  const form = page.locator('details[open]').filter({ has: page.getByRole('button', { name: 'Confirmar baixa' }) }).first();
  await form.getByLabel(/Comprovante de protocolo/).setInputFiles({ name: 'protocolo.pdf', mimeType: 'application/pdf', buffer: pdfMinimo });
  await form.getByRole('button', { name: 'Confirmar baixa' }).click();
  await expect(page.getByText('Dar baixa (cumprido)')).toHaveCount(antes - 1);
});

test('financeiro: nova receita, receber e recibo; associada não vê o financeiro', async ({ page }) => {
  await entrar(page, DEMO.helena);
  await page.goto('/financeiro?aba=receber');
  await semTour(page);
  await page.getByText('+ Nova receita').click();
  const descricao = `Consulta navegador ${Date.now()}`;
  await page.getByLabel('Descrição *').fill(descricao);
  await page.getByLabel('Valor total (R$) *').fill('350,00');
  await page.getByRole('button', { name: 'Lançar receita' }).click();
  const aReceber = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Contas a receber em aberto' }) });
  const item = aReceber.locator('li').filter({ hasText: descricao });
  await expect(item).toBeVisible();
  await item.getByText('Receber', { exact: true }).click();
  await item.getByRole('button', { name: 'Confirmar baixa' }).click();
  await page.goto('/financeiro?aba=pagos');
  const pago = page.locator('li').filter({ hasText: descricao });
  await expect(pago.getByText('Pago')).toBeVisible();
  await expect(pago.getByRole('link', { name: 'Recibo' })).toBeVisible();

  await page.getByRole('button', { name: /Sair/ }).click();
  await expect(page).toHaveURL(/\/entrar/);
  await entrar(page, DEMO.luisa);
  await page.goto('/financeiro');
  await expect(page.getByText('O financeiro é restrito a sócios e coordenação.')).toBeVisible();
});
