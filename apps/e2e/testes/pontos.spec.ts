import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, entrar, semTour } from './apoio.ts';

// Produtividade e gestão da equipe (backlog 341 a 360) no navegador: o peso das tarefas, o placar
// com a meta, o dia que cabe no dia, o foco e a base de conhecimento.

async function graves(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
}

test('produtividade: peso das tarefas, meta e o dia que cabe no dia', async ({ page }) => {
  test.setTimeout(120_000);
  await entrar(page, DEMO.helena);
  await page.goto('/pontos');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Produtividade', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'O meu dia' })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // A meta do escritório muda o placar.
  const metas = page.locator('section', { has: page.getByRole('heading', { name: 'Metas do mês' }) });
  await metas.getByLabel('Pontos do escritório no mês').fill('900');
  await metas.getByRole('button', { name: 'Guardar meta do escritório' }).click();
  await expect(page.getByText(/de uma meta de 900/)).toBeVisible();

  // O peso de cada tipo de tarefa.
  await page.goto('/pontos?aba=pesos');
  await expect(page.getByRole('heading', { name: 'Quanto vale cada tipo de tarefa' })).toBeVisible();
  await expect(page.getByText('Participar de audiência')).toBeVisible();
  await page.locator('#tt-nome').fill('Reunião interna do caso');
  await page.locator('#tt-pontos').fill('15');
  await page.locator('#tt-min').fill('30');
  await page.getByRole('button', { name: 'Guardar tipo' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Peso guardado' })).toBeVisible();
  await expect(page.getByText('Reunião interna do caso')).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('foco: um tempo sem ser interrompido, e o crítico passa', async ({ page }) => {
  test.setTimeout(120_000);
  await entrar(page, DEMO.luisa);
  await page.goto('/pontos');
  await semTour(page);
  const foco = page.locator('section', { has: page.getByRole('heading', { name: 'Foco' }) });
  await foco.getByLabel('Por quanto tempo').selectOption('30');
  await foco.getByLabel('No quê (opcional)').fill('Escrevendo a inicial');
  await foco.getByRole('button', { name: 'Entrar em foco' }).click();
  await expect(page.getByText(/Em foco até/)).toBeVisible();
  await expect(page.getByText(/Escrevendo a inicial/)).toBeVisible();
  await page.getByRole('button', { name: 'Encerrar o foco' }).click();
  await expect(page.getByRole('button', { name: 'Entrar em foco' })).toBeVisible();
});

test('equipe: desempenho com retrabalho, escala, pauta e a base de conhecimento', async ({ page }) => {
  test.setTimeout(120_000);
  await entrar(page, DEMO.helena);
  await page.goto('/equipe?aba=desempenho');
  await semTour(page);
  await expect(page.getByRole('heading', { name: /O que o sistema mediu/ })).toBeVisible();
  await expect(page.getByText(/Retrabalho é peça devolvida na revisão/)).toBeVisible();
  expect(await graves(page)).toEqual([]);

  await page.goto('/equipe?aba=escala');
  await expect(page.getByRole('heading', { name: 'Escala: plantão e ausências' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Pauta da reunião de equipe' })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  await page.goto('/equipe?aba=conhecimento');
  await page.locator('#k-titulo').fill('Como pedimos procuração nova');
  await page.locator('#k-texto').fill('Mandamos o modelo pelo portal e cobramos em 3 dias úteis. Se não voltar, ligamos.');
  await page.locator('#k-etiquetas').fill('cliente, documentos');
  await page.getByRole('button', { name: 'Guardar artigo' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Artigo guardado' })).toBeVisible();
  await expect(page.getByText('Como pedimos procuração nova')).toBeVisible();
  // A busca acha o que foi escrito.
  await page.locator('#k-busca').fill('procuração');
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await expect(page.getByText('Como pedimos procuração nova')).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('saída: o que fica para trás e a transferência da carteira', async ({ page }) => {
  await entrar(page, DEMO.helena);
  await page.goto('/equipe?aba=saida');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Quem vai sair: o que fica para trás' })).toBeVisible();
  await expect(page.getByText(/processo\(s\),/)).toBeVisible();
  await expect(page.getByText(/Passar a carteira troca o responsável/)).toBeVisible();
  expect(await graves(page)).toEqual([]);
});
