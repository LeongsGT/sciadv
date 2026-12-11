import { expect, test } from '@playwright/test';
import { DEMO, entrar, semTour } from './apoio.ts';

// Equipe e gestão (backlog 197 e 200) no navegador: prévia da importação de outro sistema e o modo
// apresentação pelo teclado.

test('importar de outro sistema: a prévia aponta as linhas com problema antes de gravar', async ({ page }) => {
  await entrar(page, DEMO.helena);
  await page.goto('/equipe?aba=importar');
  await semTour(page);
  const csv = 'Número do Processo;Cliente;Área\n1234567-00.2026.8.13.0024;Cliente Errado;Cível\n';
  await page.locator('#imp-arq').setInputFiles({ name: 'astrea.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  // O botão virou "Fazer ensaio (sem gravar)" quando o ensaio do item 471 entrou, e a confirmação
  // virou "Confirmar importação de N linha(s)": é o que a tela diz hoje.
  await page.getByRole('button', { name: 'Fazer ensaio (sem gravar)' }).click();
  await expect(page.getByText('0 de 1 linha(s) prontas para importar.')).toBeVisible();
  await expect(page.getByText(/número CNJ inválido/)).toBeVisible();
  // Nenhuma linha válida: não aparece o botão que grava. O ensaio não grava nada, de todo jeito.
  await expect(page.getByRole('button', { name: /Confirmar importação de \d+ linha/ })).toHaveCount(0);
});

test('modo apresentação: painéis em tela cheia, passando pelo teclado', async ({ page }) => {
  await entrar(page, DEMO.helena);
  await page.goto('/apresentacao');
  await expect(page.getByRole('heading', { name: 'Carteira' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('heading', { name: 'Prazos' })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('heading', { name: 'Carteira' })).toBeVisible();
});
