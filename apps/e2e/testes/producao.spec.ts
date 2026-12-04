import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { DEMO, entrar, semTour } from './apoio.ts';

// Produção jurídica (backlog 241 a 247) no navegador: biblioteca, peça por modelo, inserir trecho
// no cursor, salvar versão e revisar, com o axe no editor.

async function semViolacoes(page: import('@playwright/test').Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

test('peça: modelo, trecho da biblioteca, versão e revisão', async ({ page }) => {
  await entrar(page, DEMO.luisa);
  const marca = `Tese do navegador ${Date.now()}`;
  await page.goto('/biblioteca');
  await semTour(page);
  await page.getByText('+ Guardar na biblioteca').click();
  await page.locator('#n-titulo').fill(marca);
  await page.locator('#n-texto').fill('O dano moral decorre do próprio fato (in re ipsa).');
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.getByText('Guardado na biblioteca.')).toBeVisible();

  await page.goto(`/processos/${DEMO.procMarcos}/pecas`);
  await page.locator('details:has(#p-titulo)').evaluate((d: HTMLDetailsElement) => { d.open = true; });
  await page.locator('#p-titulo').fill('Substabelecimento do navegador');
  await page.locator('#p-modelo').selectOption({ label: 'Substabelecimento com reserva de poderes' });
  await page.getByRole('button', { name: 'Criar e abrir' }).click();
  await expect(page.getByRole('heading', { name: 'Substabelecimento do navegador' })).toBeVisible();
  await expect(page.locator('#texto-peca')).toHaveValue(/SUBSTABELECIMENTO/);
  expect(await semViolacoes(page)).toEqual([]);

  await page.getByLabel('Buscar tese, trecho ou julgado').fill('navegador');
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await expect(page.getByText(marca)).toBeVisible();
  await page.locator('#texto-peca').evaluate((t: HTMLTextAreaElement) => t.setSelectionRange(0, 0));
  await page.getByRole('button', { name: 'Inserir no cursor' }).first().click();
  await expect(page.locator('#texto-peca')).toHaveValue(/^O dano moral decorre do próprio fato \(in re ipsa\)\./);
  await page.getByRole('button', { name: 'Salvar versão' }).click();
  await expect(page.getByText('Salvo como versão 2.')).toBeVisible();

  await page.getByRole('button', { name: 'Conferir com a ficha', exact: true }).click();
  await expect(page.getByText(/Campos por preencher: 1 marca/)).toBeVisible();
  expect(await semViolacoes(page)).toEqual([]);
});
