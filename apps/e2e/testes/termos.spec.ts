import { expect, test } from '@playwright/test';
import { DEMO } from './apoio.ts';

// Escritório recém-criado (27/12/2026): depois de aceitar os termos, TODA tela do menu mostrava o
// texto dos termos de novo. O menu lateral fica montado entre uma tela e outra e guardava o
// "termos pendentes" da primeira vez; a cada clique, mandava de volta para /termos.
//
// As contas da demonstração já vêm com os termos aceitos, por isso nenhum teste pegou isso. Aqui
// é uma pessoa nova, cadastrada na hora, que entra pela primeira vez.

test('termos: depois de aceitar, o menu abre as telas e não volta para os termos', async ({ page, request }) => {
  test.setTimeout(90_000);
  const api = process.env.SCIADV_E2E_API!;
  const { token } = await (await request.post(`${api}/auth/entrar`, { data: { email: DEMO.helena, senha: 'sciadv123' } })).json();
  const email = `termos.${Date.now()}@demo.sciadv.test`;
  const senha = 'Senha-de-teste-2026';
  const criada = await request.post(`${api}/usuarios`, {
    headers: { authorization: `Bearer ${token}` },
    data: { nome: 'Pessoa Nova dos Termos', email, papel: 'associado', senha },
  });
  expect(criada.ok(), await criada.text()).toBeTruthy();

  await page.goto('/entrar');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(senha);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();

  // Primeira entrada: os termos ainda não foram aceitos.
  await expect(page).toHaveURL(/\/termos$/);
  await page.getByLabel('Li e concordo com os termos de uso e a política de privacidade.').check();
  await page.getByRole('button', { name: 'Aceitar e continuar' }).click();
  await expect(page).toHaveURL(/\/$/);

  const pular = page.getByRole('button', { name: 'Pular o tour' });
  if (await pular.isVisible().catch(() => false)) await pular.click();

  // Cada tela do dia a dia abre a si mesma, e não os termos.
  const menu = page.getByRole('navigation', { name: 'Menu principal' });
  for (const [rotulo, caminho, titulo] of [
    ['Processos', '/processos', 'Processos'],
    ['Prazos', '/prazos', 'Prazos'],
    ['Clientes', '/clientes', 'Clientes'],
    ['Intimações', '/intimacoes', 'Intimações'],
  ] as const) {
    await menu.getByRole('link', { name: rotulo, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${caminho}$`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(titulo);
    // Só o que está à vista: o Next guarda a tela anterior escondida na página, para o "voltar" ser
    // instantâneo, e o texto dos termos continua lá, invisível.
    await expect(page.getByText('Para continuar usando o SciAdv, leia e aceite').filter({ visible: true })).toHaveCount(0);
  }
});
