import { expect, test } from '@playwright/test';
import { DEMO, entrar } from './apoio.ts';

// Uso diário do advogado e da equipe (docs/NECESSIDADES-DO-DIA-A-DIA.md): o que se faz todo dia
// precisa estar na tela inicial e levar o menor número de passos.

async function tokenDe(request: import('@playwright/test').APIRequestContext, email: string) {
  const api = process.env.SCIADV_E2E_API!;
  const { token } = await (await request.post(`${api}/auth/entrar`, { data: { email, senha: 'sciadv123' } })).json();
  return { api, cab: { authorization: `Bearer ${token}` } };
}

const dia = (mais: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + mais * 86_400_000));

test('Meu dia do estagiário mostra as tarefas dele e conclui ali mesmo', async ({ page, request }) => {
  const { api, cab } = await tokenDe(request, DEMO.helena);
  const titulo = `Tirar cópia integral E2E ${Date.now()}`;
  const t = await request.post(`${api}/tarefas`, { headers: cab, data: { titulo, responsavelId: '5c1ad000-0000-4000-8000-0000000000a4', dataInterna: dia(-1) } });
  expect(t.ok(), await t.text()).toBeTruthy();

  await entrar(page, 'pedro@demo.sciadv.test');
  const bloco = page.locator('section').filter({ has: page.getByRole('heading', { name: /^Minhas tarefas/ }) });
  await expect(bloco).toContainText(titulo);
  await expect(bloco).toContainText('atrasada');
  const linha = bloco.getByRole('listitem').filter({ hasText: titulo });
  await linha.getByRole('button', { name: 'Concluir' }).click();
  await expect(bloco.getByRole('listitem').filter({ hasText: titulo })).toHaveCount(0);
});

test('intimação de processo não cadastrado: cadastra e volta para a intimação', async ({ page, request }) => {
  const { api, cab } = await tokenDe(request, DEMO.helena);
  const lista = await (await request.get(`${api}/intimacoes`, { headers: cab })).json() as { id: string; processo_id: string | null; numero_cnj: string | null }[];
  const solta = lista.find((i) => !i.processo_id && i.numero_cnj);
  test.skip(!solta, 'a demonstração não tem intimação de processo não cadastrado');

  await entrar(page, DEMO.helena);
  await page.goto(`/intimacoes/${solta!.id}`);
  await page.getByRole('link', { name: 'Cadastre-o' }).click();
  await expect(page).toHaveURL(/\/processos\/novo\?/);
  await expect(page.getByLabel('Número CNJ (só processo judicial)')).toHaveValue(solta!.numero_cnj!);
  await page.locator('input[name="cliente"]').fill('Cliente da intimação E2E');
  await page.getByRole('button', { name: 'Cadastrar e voltar para a intimação' }).click();
  await expect(page).toHaveURL(new RegExp(`/intimacoes/${solta!.id}$`));
  // De volta, a intimação já está ligada ao processo: não pede mais para vincular.
  await expect(page.getByText('Esta intimação ainda não está ligada a um processo')).toHaveCount(0);
});

test('tela restrita diz que é restrita, e não que deu erro', async ({ page }) => {
  await entrar(page, 'pedro@demo.sciadv.test');
  await page.goto('/financeiro');
  await expect(page.getByText('Esta tela é restrita.')).toBeVisible();
  await expect(page.getByText('Não foi possível carregar os dados')).toHaveCount(0);
});
