import { expect, type Page } from '@playwright/test';

export const DEMO = {
  helena: 'helena@demo.sciadv.test', rafael: 'rafael@demo.sciadv.test', luisa: 'luisa@demo.sciadv.test',
  procMarcos: '5c1ad000-0000-4000-8000-00000000f002', clienteMarcos: '5c1ad000-0000-4000-8000-00000000c002',
};

/** PDF mínimo válido, para anexos nos formulários. */
export const pdfMinimo = Buffer.from(
  '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1');

/** Fecha o tour de primeiro uso, se ele abrir (ele cobre a tela). */
/**
 * Fecha o tour de primeiro uso, se ele estiver aberto, e só volta quando ele saiu da tela.
 *
 * Não espera o tour aparecer: isto é chamado em dezenas de telas, e esperar em cada uma estouraria
 * o tempo da varredura. O tour vem de um dado que o servidor manda no primeiro render, então depois
 * do carregamento ele está lá ou não vai estar; e, uma vez pulado, não volta nesta aba.
 */
export async function semTour(page: Page) {
  const pular = page.getByRole('button', { name: 'Pular o tour' });
  if (!(await pular.isVisible().catch(() => false))) return;
  await pular.click();
  await pular.waitFor({ state: 'hidden', timeout: 5000 });
}

/** Abre o tour de novo, pela ajuda (F1). Serve para conferir o tour sem depender de ser a 1ª entrada. */
export async function refazerTour(page: Page) {
  await page.keyboard.press('F1');
  await page.getByRole('button', { name: 'Refazer o tour' }).click();
  await expect(page.getByRole('button', { name: 'Pular o tour' })).toBeVisible();
}

/** Entra pela tela de entrada, como a pessoa faria. */
export async function entrar(page: Page, email: string, senha = 'sciadv123') {
  await page.goto('/entrar');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(senha);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.waitForLoadState('networkidle');
  await semTour(page);
}
