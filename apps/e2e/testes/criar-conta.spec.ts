import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// Criar conta (0.9.7). O banco dos testes no navegador só tem a demonstração (o escritório de
// verdade desligaria as contas de exemplo dos outros testes), então aqui a tela explica o caminho
// certo: o primeiro acesso. O pedido com aprovação do sócio é conferido nos testes da API
// (apps/api/test/e2e-pedido-acesso.test.ts).

test('criar conta sem escritório de verdade aponta para o primeiro acesso', async ({ page }) => {
  await page.goto('/criar-conta');
  await expect(page.getByRole('heading', { name: 'Criar conta' })).toBeVisible();
  await expect(page.getByText('Ainda não há escritório neste servidor.', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: 'Primeiro acesso: criar o escritório' }).click();
  await expect(page).toHaveURL(/\/comecar$/);
});

test('a tela de criar conta passa na varredura de acessibilidade', async ({ page }) => {
  await page.goto('/criar-conta');
  await expect(page.getByRole('heading', { name: 'Criar conta' })).toBeVisible();
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
});
