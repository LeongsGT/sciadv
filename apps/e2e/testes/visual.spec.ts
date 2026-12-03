import { expect, test } from '@playwright/test';

// Regressão visual (backlog 117): telas que não mudam com os dados. As referências ficam em
// testes/telas/<sistema>/ (pnpm e2e:visual -- --update-snapshots para refazer depois de mudar o visual).

for (const tema of ['dark', 'light'] as const) {
  test.describe(`visual ${tema === 'dark' ? 'escuro' : 'claro'} @visual`, () => {
    test.use({ colorScheme: tema });

    test('entrada', async ({ page }) => {
      await page.goto('/entrar');
      await expect(page.getByRole('link', { name: 'Recebi um convite' })).toBeVisible(); // parte que chega depois
      await expect(page).toHaveScreenshot(`entrada-${tema}.png`, { fullPage: true });
    });

    test('entrada com erro de senha', async ({ page }) => {
      await page.goto('/entrar');
      await page.getByLabel('E-mail').fill('ninguem@exemplo.com');
      await page.getByLabel('Senha').fill('errada');
      await page.getByRole('button', { name: 'Entrar', exact: true }).click();
      await expect(page.getByText('E-mail ou senha incorretos.')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Recebi um convite' })).toBeVisible();
      await expect(page).toHaveScreenshot(`entrada-erro-${tema}.png`, { fullPage: true });
    });

    test('portal com link vencido', async ({ page }) => {
      await page.goto(`/portal/${'x'.repeat(43)}`);
      await expect(page.getByText('Link inválido ou vencido')).toBeVisible();
      await expect(page).toHaveScreenshot(`portal-vencido-${tema}.png`, { fullPage: true });
    });
  });
}

test('celular sem conexão @visual', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto('/offline.html');
  await expect(page).toHaveScreenshot('celular-sem-conexao.png');
});
