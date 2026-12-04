import { expect, test } from '@playwright/test';
import { DEMO, entrar, semTour } from './apoio.ts';

// Componentes com mais lógica na tela (backlog 112): agenda e divisão de honorários.

test('agenda: novo compromisso aparece na semana', async ({ page }) => {
  await entrar(page, DEMO.helena);
  await page.goto('/agenda?v=semana');
  await semTour(page);
  await page.getByRole('button', { name: '+ Novo compromisso' }).click();
  const titulo = `Reunião navegador ${Date.now() % 100000}`;
  await page.getByLabel('Título *').fill(titulo);
  await page.getByLabel('Início *').fill('15:00');
  await page.getByRole('button', { name: 'Agendar' }).click();
  await expect(page.getByRole('button', { name: new RegExp(titulo) }).first()).toBeVisible();
});

test('divisão de honorários: avisa acima de 100% e salva a divisão válida', async ({ page }) => {
  await entrar(page, DEMO.helena);
  await page.goto('/financeiro?aba=contratos');
  await semTour(page);
  const resumo = page.locator('summary', { hasText: 'Dividir honorários' }).first();
  const contrato = page.locator('li').filter({ has: resumo }).first();
  await resumo.click();
  await contrato.getByRole('button', { name: '+ Participante' }).click();
  await contrato.getByLabel('Participante').selectOption({ label: 'Rafael Costa' });
  await contrato.getByLabel('Percentual').fill('120');
  await expect(contrato.getByText('não pode passar de 100%')).toBeVisible();
  await contrato.getByLabel('Percentual').fill('25');
  await expect(contrato.getByText('Fica com o escritório: 75%')).toBeVisible();
  await contrato.getByRole('button', { name: 'Salvar divisão' }).click();
  await expect(page.getByText('Divisão: Rafael Costa 25%').first()).toBeVisible();
});

test('painel de prazos por pessoa: arrastar o cartão passa o prazo para outra pessoa', async ({ page }) => {
  await entrar(page, DEMO.helena);
  await page.goto('/prazos?aba=painel&dias=60');
  const colunaRafael = page.getByRole('region', { name: 'Prazos de Rafael Costa' });
  const colunaLuisa = page.getByRole('region', { name: 'Prazos de Luísa Martins' });
  const cartao = colunaLuisa.getByRole('listitem').filter({ has: page.getByRole('link') }).first();
  const titulo = await cartao.getByRole('link').innerText();
  await cartao.dragTo(colunaRafael);
  await expect(page.getByRole('status')).toHaveText(/Prazo passado/);
  await expect(colunaRafael.getByRole('link', { name: titulo })).toBeVisible();
  // Pelo teclado: devolve escolhendo a pessoa na lista do cartão.
  await colunaRafael.getByRole('listitem').filter({ hasText: titulo }).getByLabel(`Passar ${titulo} para`).selectOption({ label: 'Luísa Martins' });
  await expect(colunaLuisa.getByRole('link', { name: titulo })).toBeVisible();
});
