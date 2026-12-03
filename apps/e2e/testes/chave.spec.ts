import { expect, test } from '@playwright/test';
import { DEMO, semTour } from './apoio';

// Chave de segurança (backlog 139) com um autenticador virtual do Chromium: cadastra em Minha
// segurança e entra com ela. A chave só funciona por nome (localhost), não pelo IP.
test('chave de segurança: cadastra em Minha segurança e confirma o login com ela', async ({ page, baseURL }) => {
  const base = baseURL!.replace('127.0.0.1', 'localhost');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'usb', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });

  const entrarComSenha = async () => {
    await page.goto(`${base}/entrar`);
    await page.getByLabel('E-mail').fill(DEMO.luisa);
    await page.getByLabel('Senha').fill('sciadv123');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  };
  await entrarComSenha();
  await expect(page).toHaveURL(/\/$/);
  await page.waitForLoadState('networkidle');
  await semTour(page);

  await page.goto(`${base}/seguranca`);
  await page.waitForLoadState('networkidle');
  await semTour(page);
  await page.getByLabel('Nome da chave (para você reconhecer)').fill('Chave virtual');
  await page.getByRole('button', { name: 'Cadastrar chave' }).click();
  await expect(page.getByText('Chave "Chave virtual" cadastrada')).toBeVisible();
  await expect(page.getByText('Chave virtual', { exact: false }).first()).toBeVisible();

  // Sai e entra de novo: depois da senha, pede a chave.
  await page.getByRole('button', { name: 'Sair / trocar usuário' }).click();
  await expect(page).toHaveURL(/\/entrar/);
  await entrarComSenha();
  await page.getByRole('button', { name: 'Usar chave de segurança' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.waitForLoadState('networkidle');
  await semTour(page);

  // Remove a chave (os outros testes entram só com a senha).
  await page.goto(`${base}/seguranca`);
  await page.waitForLoadState('networkidle');
  await semTour(page);
  await page.getByRole('button', { name: 'Remover' }).click();
  await expect(page.getByRole('button', { name: 'Remover' })).toHaveCount(0);
});
