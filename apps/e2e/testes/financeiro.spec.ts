import { expect, test } from '@playwright/test';
import { DEMO, entrar, semTour } from './apoio.ts';

// Financeiro, segunda rodada (backlog 171) no navegador: importar o extrato e lançar uma tarifa.

test('conciliação: importa o OFX e lança a tarifa direto do extrato', async ({ page }) => {
  await entrar(page, DEMO.helena);
  await page.goto('/financeiro?aba=conciliacao');
  await semTour(page);
  const fitid = `PW${Date.now()}`;
  const ofx = `OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><BANKACCTFROM><BANKID>001<ACCTID>PW-1</BANKACCTFROM><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261202<TRNAMT>-9.87<FITID>${fitid}<NAME>TARIFA NAVEGADOR
</BANKTRANLIST></OFX>`;
  await page.locator('#ofx').setInputFiles({ name: 'extrato.ofx', mimeType: 'application/x-ofx', buffer: Buffer.from(ofx) });
  await page.getByRole('button', { name: 'Importar', exact: true }).click();
  await expect(page.getByText(/1 movimento\(s\) novo\(s\)/)).toBeVisible();
  const item = page.locator('li').filter({ hasText: 'TARIFA NAVEGADOR' }).first();
  await item.getByText('Lançar agora').click();
  await item.getByRole('button', { name: 'Lançar e conciliar' }).click();
  await expect(page.locator('li').filter({ hasText: 'TARIFA NAVEGADOR' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Conciliados' }).click();
  await expect(page.getByText('Conciliado com: TARIFA NAVEGADOR').first()).toBeVisible();
});
