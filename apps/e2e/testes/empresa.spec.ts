import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, entrar, semTour } from './apoio.ts';

// Cliente empresa (backlog 386 a 400) no navegador: a lista de clientes, o orçamento aprovado, a
// demanda consultiva com o prazo combinado, a fatura corporativa, o canal de denúncia e a página
// aberta do canal.

async function graves(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
}

const HORIZONTE = 'Construtora Horizonte Ltda.';

test('cliente empresa: a lista, o orçamento e o que ele aprova', async ({ page }) => {
  test.setTimeout(150_000);
  await entrar(page, DEMO.helena);
  await page.goto('/empresa');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Cliente empresa', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: HORIZONTE })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // Abre o cliente e cadastra um orçamento. O tour aparece depois de os dados carregarem, então é
  // pulado de novo aqui: a janela dele cobre a tabela.
  await semTour(page);
  await page.getByRole('link', { name: HORIZONTE }).click();
  await expect(page.getByRole('heading', { name: 'Novo orçamento' })).toBeVisible();
  await page.getByLabel('Título *').fill('Defesa na ação de cobrança');
  await page.getByLabel('Horas previstas').fill('20');
  await page.getByRole('button', { name: 'Guardar orçamento', exact: true }).click();
  await expect(page.getByText('Orçamento guardado em rascunho. Mande ao cliente quando estiver pronto.')).toBeVisible();
  await expect(page.getByText('Defesa na ação de cobrança')).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // Manda ao cliente e registra a aprovação com o nome de quem aprovou. A conferência é no estado
  // em que a tela fica, e não na mensagem da ação: a tela se redesenha e a mensagem passa.
  await page.getByRole('button', { name: 'Mandar ao cliente', exact: true }).click();
  await page.getByLabel('Quem aprovou, do lado do cliente *').fill('Diretoria jurídica');
  await page.getByRole('button', { name: 'Registrar aprovação', exact: true }).click();
  await expect(page.getByText(/Aprovado por Diretoria jurídica em/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Registrar aprovação', exact: true })).toHaveCount(0);
  expect(await graves(page)).toEqual([]);
});

test('cliente empresa: pedir autorização diz se a diretriz exige', async ({ page }) => {
  test.setTimeout(120_000);
  await entrar(page, DEMO.helena);
  await page.goto('/empresa');
  await semTour(page);
  await semTour(page);
  await page.getByRole('link', { name: HORIZONTE }).click();
  await page.getByRole('link', { name: 'Aprovações', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pedir autorização' })).toBeVisible();

  await page.getByLabel('Título *').fill('Apelar da sentença');
  await page.getByRole('button', { name: 'Pedir', exact: true }).click();
  // Sem diretriz cadastrada, o sistema diz isso em vez de ficar calado.
  await expect(page.getByText(/Nenhuma diretriz deste cliente exige autorização/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Esperando a palavra do cliente' })).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('consultivo: a demanda entra na fila e a primeira resposta é marcada sozinha', async ({ page }) => {
  test.setTimeout(150_000);
  await entrar(page, DEMO.helena);
  await page.goto('/consultivo');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Consultivo', exact: true })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  await semTour(page);
  await page.getByLabel('Cliente *').selectOption({ label: HORIZONTE });
  await page.getByLabel('Tipo *').selectOption('duvida');
  await page.getByLabel('Título *').fill('Pode rescindir a locação do galpão?');
  await page.getByLabel('Quem pediu, do lado do cliente').fill('Compras');
  await page.getByRole('button', { name: 'Pôr na fila', exact: true }).click();
  await expect(page.getByText(/Demanda na fila/)).toBeVisible();

  await page.getByRole('link', { name: 'Pode rescindir a locação do galpão?' }).click();
  await expect(page.getByText('ainda não').first()).toBeVisible();
  await page.getByLabel('Estado').selectOption('em_andamento');
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.getByText(/primeira resposta já está registrada|Demanda atualizada/)).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('faturamento: a prévia diz o que falta antes de mandar ao cliente', async ({ page }) => {
  test.setTimeout(150_000);
  await entrar(page, DEMO.helena);
  await page.goto('/faturamento');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Faturamento corporativo', exact: true })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  await page.getByLabel('Identificador do escritório (LAW_FIRM_ID)').fill('LF-NAVEGADOR');
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.getByText('Dados do faturamento guardados.')).toBeVisible();

  await page.getByLabel('Cliente *').selectOption({ label: HORIZONTE });
  await page.getByLabel('De *').fill('2026-01-01');
  await page.getByLabel('Até *').fill('2026-12-31');
  await page.getByRole('button', { name: 'Ver a prévia', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Prévia —/ })).toBeVisible();
  // O código do cliente não está cadastrado: a tela diz o que falta.
  await expect(page.getByText(/Falta cadastrar antes de mandar/)).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('compliance: o canal é aberto e a página do denunciante funciona sem login', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await entrar(page, DEMO.helena);
  await page.goto('/compliance');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Compliance', exact: true })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  await page.getByLabel('Nome do canal *').fill('Canal de ética do navegador');
  await page.getByLabel('Texto que o denunciante lê antes de escrever').fill('Canal operado por escritório externo.');
  await page.getByRole('button', { name: 'Abrir canal', exact: true }).click();
  const recado = page.getByText(/Canal aberto\. O endereço é \/denuncia\//);
  await expect(recado).toBeVisible();
  const endereco = (await recado.textContent())!.match(/\/denuncia\/[A-Za-z0-9_-]+/)![0];
  await expect(page.getByText('Canal de ética do navegador')).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // A página do denunciante: sem sessão nenhuma. Precisa ser outro contexto, e não outra aba do
  // mesmo: limpar os cookies do contexto derrubaria a sessão desta própria tela.
  const anonimo = await browser.newContext();
  const aberta = await anonimo.newPage();
  await aberta.goto(`${page.url().replace(/\/compliance.*$/, '')}${endereco}`);
  await expect(aberta.getByRole('heading', { name: 'Canal de ética do navegador' })).toBeVisible();
  await expect(aberta.getByText('Canal operado por escritório externo.')).toBeVisible();

  await aberta.getByLabel('O que aconteceu *').fill('O gerente da filial faz comentários constrangedores nas reuniões, toda semana.');
  await aberta.getByRole('button', { name: 'Enviar relato', exact: true }).click();
  const protocolo = aberta.getByText(/O seu protocolo é/);
  await expect(protocolo).toBeVisible();
  const codigo = (await protocolo.textContent())!.match(/protocolo é ([0-9A-F]{10})/)![1]!;

  // E o acompanhamento pelo protocolo, sem se identificar.
  await aberta.getByLabel('Protocolo *').fill(codigo);
  await aberta.getByRole('button', { name: 'Consultar', exact: true }).click();
  await expect(aberta.getByText(/Situação: recebida/)).toBeVisible();
  const problemas = await new AxeBuilder({ page: aberta }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(problemas.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  await aberta.close();
  await anonimo.close();

  // Do lado de dentro, a denúncia aparece e a apuração anda.
  await page.reload();
  await semTour(page);
  await page.getByRole('link', { name: codigo }).click();
  await expect(page.getByRole('heading', { name: `Protocolo ${codigo}` })).toBeVisible();
  await expect(page.getByText(/gerente da filial/)).toBeVisible();
  await page.getByLabel('O que foi feito *').fill('Entrevista com três colegas da filial.');
  await page.getByRole('button', { name: 'Registrar passo', exact: true }).click();
  await expect(page.getByText('Passo registrado.')).toBeVisible();
  expect(await graves(page)).toEqual([]);
});
