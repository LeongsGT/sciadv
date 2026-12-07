import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEMO, entrar, semTour } from './apoio.ts';

// Documentos e protocolo (backlog 421 a 425, 431 e 432) no navegador: a pasta de papel que sai e
// volta da estante, a etiqueta que se cola na lombada, o malote que volta protocolado, a procuração
// que cobre o processo, a lista de poderes que não é exaustiva, e o timbre do escritório.

async function graves(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
}

const hoje = () => new Date().toISOString().slice(0, 10);
const dataBr = (iso: string) => iso.split('-').reverse().join('/');

/** O cartão (Bloco) daquele título: é dentro dele que a conferência vale, e não na tela toda. */
const bloco = (page: Page, titulo: string | RegExp): Locator =>
  page.locator('section').filter({ has: page.getByRole('heading', { name: titulo }) });

/**
 * Abre a gaveta (<details>) daquele rótulo e devolve ela, para os campos serem procurados dentro.
 *
 * A abertura é conferida e repetida: o clique que cai no meio do redesenho da lista (a ação acabou
 * de refazer a tela) se perde, e a gaveta continua fechada. Quem está na frente do computador
 * clica de novo; aqui é o mesmo.
 */
async function gaveta(escopo: Locator, rotulo: string): Promise<Locator> {
  const alvo = escopo.locator('details').filter({ hasText: new RegExp(`^${rotulo}`) });
  const aberta = () => alvo.evaluate((e) => (e as HTMLDetailsElement).open);
  await expect(async () => {
    if (!(await aberta())) await alvo.locator('summary').click();
    expect(await aberta()).toBe(true);
  }).toPass({ timeout: 20_000 });
  return alvo;
}

test('pasta física: o empréstimo recusa o segundo, e a devolução libera', async ({ page }) => {
  test.setTimeout(180_000);
  await entrar(page, DEMO.helena);

  // Um lugar no mapa do arquivo. Sem ele a pasta fica "sem lugar definido", e a etiqueta não diz
  // onde procurar.
  await page.goto('/arquivo-fisico?aba=locais');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'O mapa do arquivo' })).toBeVisible();
  await semTour(page);
  await page.getByLabel('Nome *').fill('Arquivo do navegador');
  await page.getByLabel('Caminho em níveis').fill('Prédio A / Sala 2 / Armário 3');
  await page.getByRole('button', { name: 'Criar o local' }).click();
  // A conferência é no estado em que a tela fica, e não na mensagem da ação: a tela se redesenha e
  // a mensagem passa.
  const noMapa = bloco(page, 'O mapa do arquivo');
  await expect(noMapa.getByText('Arquivo do navegador')).toBeVisible();
  await expect(noMapa.getByText('Prédio A › Sala 2 › Armário 3')).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // A pasta, nesse lugar. O código sai sorteado, e é por ele que se procura depois.
  await page.goto('/arquivo-fisico?aba=pastas');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Nova pasta' })).toBeVisible();
  await page.getByLabel('Ou uma descrição').fill('Contratos do teste no navegador');
  await page.getByLabel('Onde vai ficar').selectOption({ label: 'Arquivo do navegador' });
  await page.getByRole('button', { name: 'Criar a pasta' }).click();
  const recado = page.getByText(/^Pasta PF-/);
  await expect(recado).toBeVisible();
  const codigo = (await recado.textContent())!.match(/PF-[0-9A-Z]{5}/)![0];

  // Daqui para a frente a tela fica filtrada nessa pasta: a lista mostra o arquivo todo, e os
  // formulários de empréstimo são um por pasta.
  const soEla = `/arquivo-fisico?aba=pastas&busca=${codigo}`;
  await page.goto(soEla);
  await semTour(page);
  const lista = bloco(page, 'As pastas');
  await expect(lista.getByText(codigo)).toBeVisible();
  await expect(lista.getByText('Contratos do teste no navegador')).toBeVisible();
  await expect(lista.getByText(/Arquivo do navegador › Prédio A › Sala 2 › Armário 3 · no lugar/)).toBeVisible();

  // Uma segunda aba, aberta antes do empréstimo: é dela que sai a tentativa de emprestar a pasta
  // que já saiu. Sem isso não há como tentar, porque a tela some com o formulário depois do
  // primeiro empréstimo — e o que se quer conferir é a recusa, não o formulário escondido.
  const segunda = await page.context().newPage();
  await segunda.goto(soEla);
  await semTour(segunda);

  const emprestimo = await gaveta(lista, 'Emprestar');
  await emprestimo.getByLabel('Alguém da equipe').selectOption({ index: 1 });
  const semana = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  await emprestimo.getByLabel('Devolver até').fill(semana);
  await emprestimo.getByLabel('Para quê').fill('Audiência no fórum');
  await emprestimo.getByRole('button', { name: 'A pasta saiu' }).click();
  await expect(lista.getByText(/Está com /)).toBeVisible();
  await expect(lista.getByText(`para devolver até ${dataBr(semana)}`)).toBeVisible();
  const comQuem = (await lista.getByText(/Está com /).textContent())!;
  const nome = comQuem.match(/Está com (.+?),/)![1]!;
  expect(await graves(page)).toEqual([]);

  // A pasta não está com duas pessoas: a tentativa de emprestar de novo é recusada dizendo com
  // quem ela está, que é a informação de que quem tentou precisa.
  const outraVez = await gaveta(bloco(segunda, 'As pastas'), 'Emprestar');
  await outraVez.getByLabel('Alguém da equipe').selectOption({ index: 2 });
  await outraVez.getByRole('button', { name: 'A pasta saiu' }).click();
  // O anunciador de rota do Next também tem role=alert, e fica vazio: a recusa é a do formulário.
  const recusa = outraVez.getByRole('alert');
  await expect(recusa).toContainText(`A pasta ${codigo} está com ${nome}`);
  await expect(recusa).toContainText('Registre a devolução antes de emprestar de novo.');
  expect(await graves(segunda)).toEqual([]);
  await segunda.close();

  // Ela aparece na cobrança do que tem de voltar, porque saiu com data combinada.
  await page.goto('/arquivo-fisico?aba=devolver&dias=30');
  await semTour(page);
  await expect(bloco(page, /Vencendo nos próximos/).getByText(codigo)).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // A devolução, e a prova de que ela liberou a pasta: o segundo empréstimo passa.
  await page.goto(soEla);
  await semTour(page);
  const devolucao = await gaveta(lista, 'Registrar a devolução');
  await devolucao.getByLabel('Como ela voltou (opcional)').fill('Voltou completa, com os dois volumes.');
  await devolucao.getByRole('button', { name: 'A pasta voltou' }).click();
  await expect(lista.getByText(/· no lugar/)).toBeVisible();
  await expect(lista.getByText(/Está com /)).toHaveCount(0);

  const denovo = await gaveta(lista, 'Emprestar');
  await denovo.getByLabel('Alguém da equipe').selectOption({ index: 1 });
  await denovo.getByRole('button', { name: 'A pasta saiu' }).click();
  await expect(lista.getByText(/Está com /)).toBeVisible();
  await expect(lista.getByText('· emprestada')).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('etiqueta: o código grande na folha, e nenhum link com token', async ({ page }) => {
  test.setTimeout(150_000);
  await entrar(page, DEMO.helena);
  await page.goto('/arquivo-fisico?aba=pastas');
  await semTour(page);
  await page.getByLabel('Ou uma descrição').fill('Pasta da etiqueta do navegador');
  await page.getByRole('button', { name: 'Criar a pasta' }).click();
  const recado = page.getByText(/^Pasta PF-/);
  await expect(recado).toBeVisible();
  const codigo = (await recado.textContent())!.match(/PF-[0-9A-Z]{5}/)![0];

  await page.goto(`/arquivo-fisico?aba=pastas&busca=${codigo}`);
  await semTour(page);
  const endereco = (await bloco(page, 'As pastas').getByRole('link', { name: 'Imprimir a etiqueta' }).getAttribute('href'))!;
  await page.goto(endereco);
  // Três etiquetas iguais na folha: lombada, capa e caixa.
  await expect(page.getByText(codigo, { exact: true })).toHaveCount(3);
  await expect(page.getByText('Pasta da etiqueta do navegador').first()).toBeVisible();

  // A etiqueta fica à vista de quem entra na sala: ela não pode levar chave do sistema. Nenhum
  // link para o portal, e nenhum token escrito em lugar nenhum da folha.
  await expect(page.locator('a[href*="/portal/"]')).toHaveCount(0);
  await expect(page.locator('[href*="token"]')).toHaveCount(0);
  expect(await page.locator('body').innerText()).not.toMatch(/token/i);
  expect(await page.content()).not.toMatch(/\/portal\//);
  expect(await graves(page)).toEqual([]);
});

test('malote: a peça volta do balcão com número de protocolo', async ({ page }) => {
  test.setTimeout(180_000);
  await entrar(page, DEMO.helena);
  await page.goto('/arquivo-fisico?aba=malotes');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Abrir malote' })).toBeVisible();
  await page.getByLabel('Destino *').fill('Fórum da Capital, 3ª Vara Cível');
  await page.getByLabel('Como vai').selectOption('malote');
  await page.getByLabel('Portador da equipe').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Abrir', exact: true }).click();
  const aberto = page.getByText(/^Malote \d+ aberto para/);
  await expect(aberto).toBeVisible();
  const numero = (await aberto.textContent())!.match(/Malote (\d+)/)![1]!;

  const remessas = bloco(page, 'As remessas');
  await expect(remessas.getByRole('link', { name: `Malote ${numero} · Fórum da Capital, 3ª Vara Cível` })).toBeVisible();
  expect(await graves(page)).toEqual([]);

  await remessas.getByRole('link', { name: `Malote ${numero} · Fórum da Capital, 3ª Vara Cível` }).click();
  await expect(page.getByRole('heading', { name: new RegExp(`^Malote ${numero} ·`) })).toBeVisible();
  await page.getByLabel('O que está indo *').fill('Contestação com documentos, em 2 vias');
  await page.getByRole('button', { name: 'Acrescentar' }).click();
  const itens = bloco(page, 'O que foi no malote');
  await expect(itens.getByText('Contestação com documentos, em 2 vias')).toBeVisible();
  await expect(itens.getByText('esperando o balcão')).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // A volta do balcão é do item, não do malote: é o item que recebe o número que se confere no
  // tribunal.
  const balcao = await gaveta(itens, 'Registrar a volta do balcão');
  await balcao.getByLabel('O que aconteceu *').selectOption('protocolado');
  await balcao.getByLabel('Número do protocolo (obrigatório se protocolado)').fill('2026-NAV-7788');
  await balcao.getByLabel('Data do protocolo (vazio = hoje)').fill(hoje());
  await balcao.getByRole('button', { name: 'Guardar a resposta do balcão' }).click();
  await expect(itens.getByText('protocolado', { exact: true })).toBeVisible();
  await expect(itens.getByText(`Protocolo nº 2026-NAV-7788 em ${dataBr(hoje())}`)).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('procurações: o processo sai da lista do que falta, e revogar sem motivo é recusado', async ({ page }) => {
  test.setTimeout(180_000);
  await entrar(page, DEMO.helena);
  await page.goto('/procuracoes');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Procurações e poderes' })).toBeVisible();

  // O processo do Marcos está na carteira e ninguém cadastrou procuração dele: é esta lista que
  // faz alguém agir.
  const semProcuracao = bloco(page, 'Processo sem procuração que o cubra');
  const doMarcos = semProcuracao.locator(`a[href="/processos/${DEMO.procMarcos}"]`);
  await expect(doMarcos).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // Uma procuração geral do cliente cobre todos os processos dele, sem vínculo nenhum.
  await page.goto('/procuracoes?aba=procuracoes');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Cadastrar procuração' })).toBeVisible();
  await page.getByLabel('Cliente que outorga').selectOption({ label: 'Marcos Pereira' });
  await page.getByLabel('Para quem vão os poderes *').fill('Helena Andrade | 123456 | MG');
  await page.getByLabel('Abrangência *').selectOption('geral');
  await page.getByLabel('Assinada em').fill('2026-01-10');
  await page.getByLabel('Válida até').fill('2030-12-31');
  await page.getByRole('checkbox', { name: /Representar em juízo/ }).check();
  await page.getByRole('button', { name: 'Cadastrar' }).click();
  const cadastradas = bloco(page, 'Procurações e substabelecimentos');
  const dela = cadastradas.getByRole('listitem').filter({ hasText: 'Marcos Pereira' }).first();
  await expect(dela).toContainText('vale para todos os processos do cliente');
  await expect(dela).toContainText('válida até 31/12/2030');
  await expect(dela).toContainText('Helena Andrade (OAB 123456/MG)');
  expect(await graves(page)).toEqual([]);

  // E o processo dele sai da lista do que falta: é esse o efeito que importa.
  await page.goto('/procuracoes');
  await semTour(page);
  await expect(bloco(page, 'Processo sem procuração que o cubra')
    .locator(`a[href="/processos/${DEMO.procMarcos}"]`)).toHaveCount(0);
  expect(await graves(page)).toEqual([]);

  // Revogar exige motivo: o campo já é obrigatório no navegador, e o servidor também recusa. Aqui
  // a validação do navegador é desligada de propósito, para conferir a recusa do servidor — se só
  // ela existisse, uma chamada sem motivo apagaria a procuração sem explicação na auditoria.
  await page.goto('/procuracoes?aba=procuracoes');
  await semTour(page);
  await dela.getByRole('link').first().click();
  await expect(page.getByRole('heading', { name: 'Revogar' })).toBeVisible();
  const formRevogar = page.locator('form').filter({ has: page.getByRole('button', { name: 'Revogar' }) });
  await formRevogar.evaluate((f) => { (f as HTMLFormElement).noValidate = true; });
  await page.getByRole('button', { name: 'Revogar' }).click();
  await expect(formRevogar.getByRole('alert')).toContainText(/motivo/);
  // E a procuração continua de pé: a recusa não é meia revogação. (A data da revogação só aparece
  // escrita quando houve revogação; "Revogada em" sozinho é o rótulo do campo do formulário.)
  await expect(page.getByText(/Revogada em \d{2}\/\d{2}\/\d{4}/)).toHaveCount(0);
  await expect(page.getByText(/Estado: vigente/)).toBeVisible();
  expect(await graves(page)).toEqual([]);
});

test('poderes: os especiais do art. 105 separados, e o aviso de que a lista não é exaustiva', async ({ page }) => {
  test.setTimeout(120_000);
  await entrar(page, DEMO.helena);
  await page.goto('/procuracoes?aba=poderes');
  await semTour(page);

  // O aviso é o ponto do item: lista fechada de poderes daria a entender que o que não está nela
  // não existe, e o que falta na procuração é o que derruba o ato praticado.
  await expect(page.getByText(/Esta lista não é exaustiva/)).toBeVisible();

  const especiais = bloco(page, 'Poderes especiais do art. 105 do CPC');
  const gerais = bloco(page, 'Poderes gerais');
  await expect(especiais).toBeVisible();
  await expect(gerais).toBeVisible();
  // Cada um no seu lugar: transigir é especial, a cláusula ad judicia é geral.
  await expect(especiais.getByText('Transigir', { exact: true })).toBeVisible();
  await expect(especiais.getByText('Confessar', { exact: true })).toBeVisible();
  const adJudicia = 'Representar em juízo (cláusula ad judicia)';
  await expect(gerais.getByText(adJudicia, { exact: true })).toBeVisible();
  await expect(especiais.getByText(adJudicia, { exact: true })).toHaveCount(0);
  await expect(gerais.getByText('Transigir', { exact: true })).toHaveCount(0);
  expect(await graves(page)).toEqual([]);
});

test('timbre: cabeçalho, rodapé e cor gravados, e a chave desmarcada fica desmarcada', async ({ page }) => {
  test.setTimeout(150_000);
  await entrar(page, DEMO.helena);
  await page.goto('/timbre');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Timbre e carimbo' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Cabeçalho, rodapé e cor' })).toBeVisible();

  await page.getByLabel('Cabeçalho').fill('Rua da Bahia, 1000 · Belo Horizonte/MG · (31) 3222-0000');
  await page.getByLabel('Rodapé').fill('sciadv.com.br · OAB/MG 1.234');
  await page.getByLabel('Cor da marca (#RRGGBB)').fill('#1b4332');
  // Desmarcar tem de desligar: caixa desmarcada não é enviada pelo navegador, e o valor não pode
  // voltar ligado pelo padrão de quem nunca escolheu.
  const relatorios = page.getByRole('checkbox', { name: 'Relatórios' });
  await expect(relatorios).toBeChecked();
  await relatorios.uncheck();
  await page.getByRole('button', { name: 'Guardar o timbre' }).click();
  await expect(page.getByText(/Última alteração por/)).toBeVisible();
  expect(await graves(page)).toEqual([]);

  // A conferência é no estado em que a tela fica depois de recarregar, e não na mensagem: é a
  // recarga que prova que foi gravado.
  await page.reload();
  await semTour(page);
  await expect(page.getByLabel('Cabeçalho')).toHaveValue('Rua da Bahia, 1000 · Belo Horizonte/MG · (31) 3222-0000');
  await expect(page.getByLabel('Rodapé')).toHaveValue('sciadv.com.br · OAB/MG 1.234');
  await expect(page.getByLabel('Cor da marca (#RRGGBB)')).toHaveValue('#1b4332');
  await expect(page.getByRole('checkbox', { name: 'Relatórios' })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Impressões para o cliente/ })).toBeChecked();
  expect(await graves(page)).toEqual([]);

  // A outra aba da tela: o carimbo que numera as folhas da peça.
  await page.goto('/timbre?aba=carimbo');
  await semTour(page);
  await expect(page.getByRole('heading', { name: 'Os padrões do escritório' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'De onde partir' })).toBeVisible();
  expect(await graves(page)).toEqual([]);
});
