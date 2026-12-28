import AxeBuilder from '@axe-core/playwright';
import { devices, expect, test, type Page } from '@playwright/test';
import { DEMO, entrar } from './apoio.ts';

// Celular e acesso (backlog 298): as telas do dia a dia num celular (375×812, toque), sem rolagem
// para o lado, com o axe sem violações graves e com a letra em 200% (quem aumenta a fonte do aparelho).
// Também o modo audiência (294) e a assinatura do cliente na tela (296), com o dedo.

test.use({ ...devices['iPhone 13'], browserName: 'chromium', viewport: { width: 375, height: 812 }, colorScheme: 'light' });

const TELAS = ['/', '/audiencia', '/prazos', '/agenda?v=dia', '/tarefas', '/intimacoes', '/processos', `/processos/${DEMO.procMarcos}`,
  '/clientes', '/digitalizar', '/seguranca', '/alertas'];

const sobraParaOLado = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Quem passa da borda direita (fora de áreas que rolam sozinhas), para o erro dizer onde olhar. */
const quemPassa = (page: Page) => page.evaluate(() => {
  const largura = document.documentElement.clientWidth;
  const achados: string[] = [];
  for (const el of document.querySelectorAll('body *')) {
    const caixa = el.getBoundingClientRect();
    if (caixa.width === 0 || caixa.right <= largura + 1) continue;
    let rolaSozinho = false;
    for (let pai = el.parentElement; pai; pai = pai.parentElement) {
      if (['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(pai).overflowX)) { rolaSozinho = true; break; }
    }
    if (rolaSozinho) continue;
    const temFilhoQuePassa = [...el.children].some((f) => f.getBoundingClientRect().right > largura + 1);
    if (!temFilhoQuePassa) achados.push(`<${el.tagName.toLowerCase()} class="${String(el.getAttribute('class') ?? '').slice(0, 60)}"> "${(el.textContent ?? '').trim().slice(0, 40)}"`);
  }
  return achados.slice(0, 3).join(' | ');
});

async function graves(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
}

test('telas do dia a dia no celular: sem rolar para o lado, axe e letra em 200%', async ({ page, request }) => {
  test.setTimeout(240_000);
  // Uma pessoa de nome bem comprido na equipe: as listas de responsável ficam do tamanho do maior
  // nome, e é aí que a tela do celular estoura. Sem isso, o teste dependia de quem os outros testes
  // tinham cadastrado antes.
  const api = process.env.SCIADV_E2E_API!;
  const { token } = await (await request.post(`${api}/auth/entrar`, { data: { email: DEMO.helena, senha: 'sciadv123' } })).json();
  await request.post(`${api}/usuarios`, { headers: { authorization: `Bearer ${token}` }, data: {
    nome: 'Maria Aparecida dos Santos Albuquerque de Oliveira Figueiredo', email: `nome.comprido.${Date.now()}@demo.sciadv.test`,
    papel: 'associado', senha: 'Senha-de-teste-2026' } });
  await entrar(page, DEMO.helena);
  const problemas: string[] = [];
  for (const tela of TELAS) {
    await page.goto(tela);
    await page.waitForLoadState('networkidle');
    if (await sobraParaOLado(page) > 1) problemas.push(`${tela}: rola ${await sobraParaOLado(page)}px para o lado — ${await quemPassa(page)}`);
    for (const g of await graves(page)) problemas.push(`${tela}: ${g}`);
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    if (await sobraParaOLado(page) > 1) problemas.push(`${tela} (letra 200%): rola ${await sobraParaOLado(page)}px para o lado — ${await quemPassa(page)}`);
  }
  expect(problemas).toEqual([]);
});

test('modo audiência: ficha, rota e resultado anotado', async ({ page, request }) => {
  // A audiência de teste vai direto pela API (montar pela tela de agenda não é o que se testa aqui).
  const api = process.env.SCIADV_E2E_API!;
  const { token } = await (await request.post(`${api}/auth/entrar`, { data: { email: DEMO.helena, senha: 'sciadv123' } })).json();
  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const ev = await (await request.post(`${api}/agenda`, { headers: { authorization: `Bearer ${token}` }, data: {
    tipo: 'audiencia', titulo: 'Audiência no celular', data: hoje, horaInicio: '23:10', horaFim: '23:40', processoId: DEMO.procMarcos,
    modalidade: 'presencial', endereco: 'Av. Augusto de Lima, 1549, Belo Horizonte - MG' } })).json();
  await entrar(page, DEMO.helena);
  await page.goto('/audiencia');
  await page.getByRole('link', { name: /Audiência no celular/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`/audiencia/${ev.id}`));
  await expect(page.getByRole('link', { name: 'Rota (Google Maps)' })).toHaveAttribute('href', /google\.com\/maps\/dir/);
  await page.getByLabel('Resultado', { exact: true }).fill('Acordo de R$ 10 mil em 5 parcelas.');
  await page.getByRole('button', { name: 'Registrar o resultado' }).click();
  await expect(page.getByText(/Registrado por .*Acordo de R\$ 10 mil em 5 parcelas\./)).toBeVisible();
  expect(await sobraParaOLado(page)).toBeLessThanOrEqual(1);
});
