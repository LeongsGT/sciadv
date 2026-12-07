import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { DEMO, entrar, semTour } from './apoio.ts';

// Documentos, segunda rodada (backlog 163, 165 e 169) no navegador: organizar, nova versão,
// comparar e digitalizar, com o axe nas telas novas.

async function semViolacoes(page: import('@playwright/test').Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('documento: pasta e etiqueta, nova versão e comparação', async ({ page }) => {
  await entrar(page, DEMO.helena);
  await page.goto(`/processos/${DEMO.procMarcos}`);
  await semTour(page);
  const nome = `contrato-${Date.now()}.txt`;
  await page.getByText('+ Enviar documento').click();
  await page.locator('input[type=file][name=arquivo]').setInputFiles({ name: nome, mimeType: 'text/plain', buffer: Buffer.from('Cláusula 1. Objeto.\nCláusula 2. Multa de 10%.\n') });
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await page.getByRole('link', { name: `Detalhes de ${nome}` }).click();
  await expect(page.getByRole('heading', { name: nome })).toBeVisible();
  expect(await semViolacoes(page)).toEqual([]);

  await page.locator('#doc-pasta').fill('Contratos do navegador');
  await page.locator('#doc-etiquetas').fill('teste navegador');
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByText('Pasta e etiquetas salvas.')).toBeVisible();

  await page.locator('#ver-arq').setInputFiles({ name: nome, mimeType: 'text/plain', buffer: Buffer.from('Cláusula 1. Objeto.\nCláusula 2. Multa de 20%.\n') });
  await page.locator('#ver-nota').fill('Multa revista');
  await page.getByRole('button', { name: 'Enviar nova versão' }).click();
  await expect(page.getByText(/Versão 2 enviada/)).toBeVisible();
  await page.getByRole('link', { name: 'comparar com a anterior' }).click();
  await expect(page.getByRole('heading', { name: 'Versão 1 × versão 2' })).toBeVisible();
  await expect(page.getByText('+ Cláusula 2. Multa de 20%.')).toBeVisible();
  await expect(page.getByText('− Cláusula 2. Multa de 10%.')).toBeVisible();
  expect(await semViolacoes(page)).toEqual([]);

  await page.goto('/documentos');
  await semTour(page);
  await page.getByRole('link', { name: /#teste navegador/ }).click();
  await expect(page.getByRole('link', { name: nome })).toBeVisible();
  expect(await semViolacoes(page)).toEqual([]);
});

test('digitalização: duas fotos viram um PDF no processo', async ({ page }) => {
  await entrar(page, DEMO.helena);
  await page.goto(`/digitalizar?processoId=${DEMO.procMarcos}`);
  await semTour(page);
  expect(await semViolacoes(page)).toEqual([]);
  await page.getByLabel('Nome do documento').fill('RG pelo navegador');
  await page.locator('input[name=galeria]').setInputFiles([
    { name: 'p1.png', mimeType: 'image/png', buffer: png }, { name: 'p2.png', mimeType: 'image/png', buffer: png },
  ]);
  await expect(page.getByRole('img', { name: 'Página 2' })).toBeVisible();
  await page.getByRole('button', { name: /Guardar 2 página/ }).click();
  await expect(page.getByRole('heading', { name: 'RG pelo navegador.pdf' })).toBeVisible();
  await expect(page.getByText(/Fotos guardadas em PDF/)).toBeVisible();
});

test('modelos com blocos reutilizáveis: criar, usar em modelo, avisar ao excluir e apagar', async ({ page }) => {
  await entrar(page, DEMO.helena);
  const sufixo = String(Date.now()).slice(-6);
  const nomeBloco = `rodape_${sufixo}`;
  const nomeModelo = `Modelo com bloco ${sufixo}`;

  await page.goto('/modelos?aba=blocos');
  await semTour(page);
  await page.locator('#novo-bloco-nome').fill(nomeBloco);
  await page.locator('#novo-bloco-desc').fill('Endereço do escritório');
  await page.locator('#novo-bloco-conteudo').fill('Rua das Flores, 100 — Belo Horizonte/MG');
  await page.getByRole('button', { name: 'Criar bloco' }).click();
  await expect(page.getByText(`{{bloco.${nomeBloco}}}`)).toBeVisible();
  expect(await semViolacoes(page)).toEqual([]);

  await page.goto('/modelos/novo');
  await semTour(page);
  await page.locator('#m-nome').fill(nomeModelo);
  await page.locator('#m-texto').fill(`Prezado {{cliente.nome}}.\n{{bloco.${nomeBloco}}}`);
  await page.getByRole('button', { name: 'Salvar modelo' }).click();
  await expect(page.getByRole('heading', { name: nomeModelo })).toBeVisible();

  await page.goto('/modelos?aba=blocos');
  await semTour(page);
  // `hasText` casa pelo texto dos descendentes, e a lista de "onde é usado" é um <li> dentro do
  // <li> do bloco: sem o .first() o localizador acha o externo e o aninhado, e o modo estrito do
  // Playwright recusa os dois. O .first() é o <li> do bloco, que é o que interessa aqui.
  const linha = page.locator('li', { hasText: `{{bloco.${nomeBloco}}}` }).first();
  await expect(linha.getByText(nomeModelo).first()).toBeVisible();
  await linha.getByText('Excluir bloco em uso').click();
  await expect(linha.getByText(/Atenção: este bloco é usado em/)).toBeVisible();
  await linha.getByRole('button', { name: 'Apagar mesmo assim' }).click();
  await expect(page.getByText(`{{bloco.${nomeBloco}}}`)).toHaveCount(0);
});

test('assinatura própria do SciAdv e validação pública no navegador (backlog 420)', async ({ page }) => {
  await entrar(page, DEMO.helena);
  await page.goto(`/digitalizar?processoId=${DEMO.procMarcos}`);
  await semTour(page);
  const nome = `contrato-link-${Date.now()}`;
  await page.getByLabel('Nome do documento').fill(nome);
  await page.locator('input[name=galeria]').setInputFiles([{ name: 'p1.png', mimeType: 'image/png', buffer: png }]);
  await page.getByRole('button', { name: /Guardar 1 página/ }).click();
  await expect(page.getByRole('heading', { name: `${nome}.pdf` })).toBeVisible();

  await page.locator('#sciadv-ass-nome').fill('Marcos Pereira');
  await page.getByRole('button', { name: 'Gerar link de assinatura' }).click();
  const codigoLink = page.locator('code', { hasText: /^\/assinar\// });
  await expect(codigoLink).toBeVisible();
  const caminhoAssinar = (await codigoLink.textContent())!.trim();

  await page.goto(caminhoAssinar);
  await expect(page.getByRole('heading', { name: 'Assinatura de documento' })).toBeVisible();
  expect(await semViolacoes(page)).toEqual([]);

  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Assinar documento' }).click();
  const linkValidar = page.locator('a[href^="/validar/"]');
  await expect(linkValidar).toBeVisible();

  await linkValidar.click();
  await expect(page.getByRole('heading', { name: 'Validação de documento assinado' })).toBeVisible();
  await expect(page.getByText('Registro encontrado e ativo')).toBeVisible();
  expect(await semViolacoes(page)).toEqual([]);
});
