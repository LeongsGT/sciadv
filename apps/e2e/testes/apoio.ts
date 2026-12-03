import { expect, type Page } from '@playwright/test';

export const DEMO = {
  helena: 'helena@demo.sciadv.test', rafael: 'rafael@demo.sciadv.test', luisa: 'luisa@demo.sciadv.test',
  procMarcos: '5c1ad000-0000-4000-8000-00000000f002', clienteMarcos: '5c1ad000-0000-4000-8000-00000000c002',
};

/** PDF mínimo válido, para anexos nos formulários. */
export const pdfMinimo = Buffer.from(
  '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1');

/** Fecha o tour de primeiro uso, se ele abrir (ele cobre a tela). */
export async function semTour(page: Page) {
  const pular = page.getByRole('button', { name: 'Pular o tour' });
  if (await pular.isVisible().catch(() => false)) await pular.click();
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
