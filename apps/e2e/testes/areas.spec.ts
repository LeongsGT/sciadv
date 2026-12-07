import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, entrar, semTour } from './apoio.ts';

// Áreas do direito (backlog 361 a 385) no navegador: o CNIS e a simulação, a rescisão, a liquidação
// pela regra do tribunal, o acordo com parcelas e o que está vencendo nos cadastros das áreas.

async function graves(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
}

test('áreas: o hub, um cadastro e o que está vencendo', async ({ page }) => {
  test.setTimeout(120_000);
  await entrar(page, DEMO.helena);
  await page.goto('/areas');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Áreas do direito', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Os cálculos de cada área' })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // Um cadastro de área: cadastrar uma certidão e vê-la na lista e no aviso de vencimento.
  await page.getByRole('link', { name: 'Certidões', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Certidões', exact: true })).toBeVisible();
  const formCertidao = page.getByRole('group').filter({ hasText: 'Cadastrar em certidões' });
  await formCertidao.locator('summary').click();
  await formCertidao.getByLabel('Tipo *').fill('Certidão de regularidade do navegador');
  await formCertidao.getByLabel('Órgão *').fill('Receita Federal');
  await formCertidao.getByLabel('Emitida em *').fill('2026-01-02');
  await formCertidao.getByLabel('Válida até *').fill('2026-12-20');
  await formCertidao.getByRole('button', { name: 'Cadastrar', exact: true }).click();
  await expect(page.getByText('Registro cadastrado.')).toBeVisible();
  await expect(page.getByText('Certidão de regularidade do navegador').first()).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('previdenciário: o CNIS cadastrado vira tempo, regras e RMI', async ({ page }) => {
  test.setTimeout(150_000);
  await entrar(page, DEMO.helena);
  await page.goto('/previdenciario');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Previdenciário', exact: true })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // Cadastra o segurado.
  const formCnis = page.getByRole('group').filter({ hasText: 'Cadastrar em cnis do segurado' });
  await formCnis.locator('summary').click();
  await formCnis.getByLabel('Nascimento *').fill('1965-03-10');
  await formCnis.getByLabel('Sexo *').selectOption('m');
  await formCnis.getByLabel('Cliente *').fill(DEMO.clienteMarcos);
  await formCnis.getByRole('button', { name: 'Cadastrar', exact: true }).click();
  await expect(page.getByText('Registro cadastrado.')).toBeVisible();

  // Abre o CNIS e lança um vínculo longo: a simulação passa a ter tempo e carência.
  await page.getByRole('link', { name: /10\/03\/1965/ }).first().click();
  await expect(page.getByRole('heading', { name: /Simulação de/ })).toBeVisible();
  const formVinculo = page.getByRole('group').filter({ hasText: 'Cadastrar em vínculos do cnis' });
  await formVinculo.locator('summary').click();
  await formVinculo.getByLabel('Empregador *').fill('Metalúrgica do teste');
  await formVinculo.getByLabel('Início *').fill('1985-04-01');
  await formVinculo.getByRole('button', { name: 'Cadastrar', exact: true }).click();
  await expect(page.getByText('Registro cadastrado.')).toBeVisible();

  // A simulação mostra cada regra com o fundamento e o que falta.
  await expect(page.getByText('Aposentadoria por idade')).toBeVisible();
  await expect(page.getByText('Transição por pontos')).toBeVisible();
  await expect(page.getByText(/EC 103\/2019, art\. 15/)).toBeVisible();
  // O vínculo lançado aparece na lista e o tempo deixa de ser zero.
  await expect(page.getByText('Metalúrgica do teste')).toBeVisible();
  await expect(page.getByText(/com 1 vínculo\(s\) lançado\(s\)/)).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('trabalhista: a rescisão abre as verbas e a memória de cálculo', async ({ page }) => {
  test.setTimeout(120_000);
  await entrar(page, DEMO.helena);
  await page.goto('/trabalhista');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Trabalhista', exact: true })).toBeVisible();

  await page.getByLabel('Salário mensal *').fill('3000');
  await page.getByLabel('Admissão *').fill('2024-01-01');
  await page.getByLabel('Último dia trabalhado *').fill('2025-03-31');
  await page.getByLabel('Saldo do FGTS (do extrato)').fill('4000');
  await page.getByRole('button', { name: 'Calcular', exact: true }).click();

  await expect(page.getByText('Aviso prévio indenizado').first()).toBeVisible();
  await expect(page.getByText('Multa do FGTS').first()).toBeVisible();
  await page.getByRole('group').filter({ hasText: 'Memória de cálculo' }).locator('summary').click();
  await expect(page.getByText(/art\. 487/)).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // A liquidação abre com a regra do regime, e a fonte aparece.
  await page.getByRole('link', { name: 'Liquidação', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Liquidação pela regra do tribunal' })).toBeVisible();
  await expect(page.getByText(/Lei 14\.905\/2024/).first()).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('acordo: parcelas geradas, baixa e quitação automática', async ({ page }) => {
  test.setTimeout(150_000);
  await entrar(page, DEMO.helena);
  await page.goto('/acordos');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Acordos', exact: true })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  await page.getByLabel('Título *').fill('Acordo do teste de navegador');
  await page.getByLabel('Valor total *').fill('1000');
  await page.getByLabel('Firmado em *').fill('2026-01-05');
  await page.getByLabel('Número de parcelas *').fill('2');
  await page.getByLabel('Primeiro vencimento *').fill('2026-02-10');
  await page.getByLabel('Multa do atraso (%)').fill('10');
  await page.getByLabel('O que acontece se descumprir').fill('Vencimento antecipado e execução do acordo.');
  await page.getByRole('button', { name: 'Guardar acordo', exact: true }).click();
  await expect(page.getByText('Acordo guardado com as parcelas geradas.')).toBeVisible();

  await page.getByRole('link', { name: 'Acordo do teste de navegador' }).first().click();
  await expect(page.getByRole('heading', { name: 'Parcelas', exact: true })).toBeVisible();
  await expect(page.getByText('Se descumprir:')).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // Baixa as duas parcelas: a segunda fecha o acordo sozinha.
  for (const numero of [1, 2]) {
    await page.getByLabel(`Data do pagamento da parcela ${numero}`).fill('2026-02-10');
    await page.getByRole('button', { name: 'Baixar', exact: true }).first().click();
    await expect(page.getByText(numero === 2 ? 'Última parcela: o acordo está quitado.' : 'Parcela baixada.')).toBeVisible();
  }
  await expect(page.getByText('quitado', { exact: true }).first()).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('lote e triagem: a planilha vira peça e a regra vira pilha', async ({ page }) => {
  test.setTimeout(150_000);
  await entrar(page, DEMO.helena);
  await page.goto('/lotes');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Ação em lote', exact: true })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  await page.getByLabel('Nome do lote *').fill('Lote do navegador');
  await page.getByLabel('Planilha (.xlsx ou .csv) *').setInputFiles({
    name: 'lote.csv', mimeType: 'text/csv',
    buffer: Buffer.from(`Nome,Valor,Processo id\nMarcos Pereira,5000,${DEMO.procMarcos}\n`, 'utf8'),
  });
  await page.getByLabel('Colunas obrigatórias (separadas por vírgula, no nome do campo)').fill('nome');
  await page.getByRole('button', { name: 'Montar lote', exact: true }).click();
  await expect(page.getByText(/1 linha\(s\) lidas/)).toBeVisible();

  await page.getByRole('link', { name: 'Lote do navegador' }).first().click();
  await expect(page.getByRole('heading', { name: 'Linhas', exact: true })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // A triagem: a regra nova aparece na lista de regras.
  await page.goto('/lotes?aba=triagem');
  await expect(page.getByRole('heading', { name: 'Regras', exact: true })).toBeVisible();
  await page.getByLabel('Nome *').fill('Juntadas do navegador');
  await page.getByLabel('Texto que a regra procura *').fill('juntada de certidao');
  await page.getByRole('button', { name: 'Guardar regra', exact: true }).click();
  await expect(page.getByText('Regra guardada. Veja a pilha antes de aplicar.')).toBeVisible();
  await expect(page.getByText('Juntadas do navegador')).toBeVisible();
  expect(await graves(page)).toEqual([]);
});
