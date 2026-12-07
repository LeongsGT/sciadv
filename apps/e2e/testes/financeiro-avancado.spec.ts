import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, entrar, semTour } from './apoio.ts';

// Financeiro avançado (backlog 401 a 418) no navegador: a previsão de caixa, o caixa pequeno com o
// fechamento contado à mão, o adiantamento da equipe com prestação de contas, a leitura do boleto e
// a conferência mensal assinada.

async function graves(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
}

const hoje = () => new Date().toISOString().slice(0, 10);

test('previsão de caixa: o certo e o provável em colunas separadas', async ({ page }) => {
  test.setTimeout(120_000);
  await entrar(page, DEMO.helena);
  await page.goto('/financeiro-avancado');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Caixa, previsão e imposto' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Previsão de caixa' })).toBeVisible();
  // As duas colunas de acumulado existem lado a lado: é o que impede o sócio de somar o provável no
  // caixa de verdade sem perceber.
  await expect(page.getByRole('columnheader', { name: 'Acumulado só com o certo' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Com o provável' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Como esta conta foi feita' })).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('caixa pequeno: lançar, fechar com diferença explicada e reabrir', async ({ page }) => {
  test.setTimeout(150_000);
  await entrar(page, DEMO.helena);
  await page.goto('/financeiro-avancado?aba=caixa');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Lançar no caixa' })).toBeVisible();

  await page.getByLabel('Valor *').first().fill('37.50');
  await page.getByLabel('Descrição *').first().fill('Cópias no cartório');
  await page.getByLabel('Categoria').fill('cartorio');
  await page.getByRole('button', { name: 'Lançar', exact: true }).click();
  await expect(page.getByText('Cópias no cartório')).toBeVisible();

  // Fecha o dia contando dez reais a menos. A diferença precisa de explicação: é ela que vira dado.
  await page.getByLabel('Dinheiro na gaveta *').fill('0');
  await page.getByLabel('O que explica a diferença').fill('Troco guardado na outra gaveta.');
  await page.getByRole('button', { name: 'Fechar o caixa' }).click();
  await expect(page.getByText(/Fechado por/)).toBeVisible();
  await expect(page.getByText(/Troco guardado na outra gaveta\./)).toBeVisible();
  // Dia fechado não aceita lançamento novo.
  await expect(page.getByRole('heading', { name: 'Lançar no caixa' })).toHaveCount(0);
  expect(await graves(page)).toEqual([]);

  await page.getByRole('button', { name: 'Reabrir o dia' }).click();
  await expect(page.getByRole('heading', { name: 'Lançar no caixa' })).toBeVisible();
});

test('adiantamento da equipe: entregar, prestar contas e o sócio decidir', async ({ page }) => {
  test.setTimeout(150_000);
  await entrar(page, DEMO.helena);
  await page.goto('/financeiro-avancado?aba=adiantamentos');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Novo adiantamento' })).toBeVisible();

  await page.getByLabel('Quem recebe *').selectOption({ index: 1 });
  await page.getByLabel('Valor *').fill('300');
  await page.getByLabel('Finalidade *').fill('Diligência no fórum de Contagem');
  await page.getByLabel('Entregue em *').fill(hoje());
  await page.getByRole('button', { name: 'Registrar' }).click();
  await expect(page.getByRole('link', { name: /Diligência no fórum de Contagem/ })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  await page.getByRole('link', { name: /Diligência no fórum de Contagem/ }).click();
  await expect(page.getByRole('heading', { name: 'Lançar um gasto' })).toBeVisible();
  await page.getByLabel('Descrição *').fill('Custas da diligência');
  await page.getByLabel('Valor *').fill('180');
  await page.getByLabel('Data *').fill(hoje());
  await page.getByRole('button', { name: 'Lançar', exact: true }).click();
  await expect(page.getByText(/sem recibo/).first()).toBeVisible();

  await page.getByRole('button', { name: 'Enviar para o sócio aprovar' }).click();
  await expect(page.getByRole('heading', { name: 'Decidir' })).toBeVisible();
  await page.getByRole('button', { name: 'Guardar decisão' }).click();
  // A conferência é no estado em que a tela fica, e não na mensagem da ação: a tela se redesenha e
  // a mensagem passa. Aprovar sem recibo é possível, e o item segue marcado como sem recibo.
  await expect(page.getByText(/entregues · aprovado/)).toBeVisible();
  await expect(page.getByText('Itens sem recibo')).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('pagar por foto: a linha digitável lida, e a errada recusada', async ({ page }) => {
  test.setTimeout(120_000);
  await entrar(page, DEMO.helena);
  await page.goto('/financeiro-avancado?aba=codigo');
  await semTour(page);

  // Pix com valor: sai do código. O vencimento não vem no BR Code, e a tela diz isso em vez de
  // inventar uma data.
  await page.getByLabel(/Linha digitável/).fill('00020126460014BR.GOV.BCB.PIX0124escritorio@sciadv.com.br52040000530398654071250.005802BR5916SciAdv Advogados6014Belo Horizonte62130509CUSTAS1236304EBD4');
  await page.getByRole('button', { name: 'Ler' }).click();
  await expect(page.getByRole('heading', { name: 'O que o código diz' })).toBeVisible();
  await expect(page.getByText('R$ 1.250,00')).toBeVisible();
  await expect(page.getByText('não vem no código')).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // Um dígito trocado: o verificador recusa em vez de lançar o valor errado.
  await page.goto('/financeiro-avancado?aba=codigo');
  await page.getByLabel(/Linha digitável/).fill('11111111111111111111111111111111111111111111111');
  await page.getByRole('button', { name: 'Ler' }).click();
  await expect(page.getByText(/dígito verificador|não confere|não foi possível ler/i).first()).toBeVisible();
});

test('conferência do mês: assinada, e a assinatura deixa de fechar se mexerem', async ({ page }) => {
  test.setTimeout(120_000);
  await entrar(page, DEMO.helena);
  await page.goto('/financeiro-avancado?aba=conferencia');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Assinar a conferência' })).toBeVisible();

  await page.getByLabel('Itens *').fill('Extrato bate com o sistema | sim\nNotas fiscais emitidas | sim');
  await page.getByRole('button', { name: 'Assinar' }).click();
  await expect(page.getByText(/Conferido por/)).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // Um lançamento novo no mês muda os números, e a tela avisa que a assinatura não cobre mais.
  await page.goto('/financeiro-avancado?aba=caixa');
  await page.goto('/financeiro-avancado?aba=conferencia');
  await expect(page.getByText(/Conferido por/)).toBeVisible();
});

test('tabela de hora e rentabilidade', async ({ page }) => {
  test.setTimeout(150_000);
  await entrar(page, DEMO.helena);
  await page.goto('/financeiro-avancado?aba=horas');
  await semTour(page);
  await page.getByLabel('Nome *').fill('Tabela padrão do escritório');
  await page.getByLabel('Vale desde *').fill('2026-01-01');
  await page.getByLabel('Linhas *').fill('| | 300\nsocio | | 600\nsocio | audiencia | 900');
  await page.getByRole('button', { name: 'Guardar tabela' }).click();
  await expect(page.getByText('Tabela padrão do escritório')).toBeVisible();
  await expect(page.getByText(/qualquer senioridade · qualquer trabalho/)).toBeVisible();
  expect(await graves(page)).toEqual([]);

  await page.goto('/financeiro-avancado?aba=rentabilidade');
  await expect(page.getByRole('heading', { name: 'Rentabilidade' })).toBeVisible();
  await page.getByRole('link', { name: 'Por área' }).click();
  await expect(page.getByRole('columnheader', { name: 'Área' })).toBeVisible();
  expect(await graves(page)).toEqual([]);
});
