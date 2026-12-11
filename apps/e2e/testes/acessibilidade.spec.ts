import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { DEMO, entrar, refazerTour, semTour } from './apoio.ts';

// Acessibilidade (backlog 115): leitor de tela, contraste e teclado nas telas principais, pelas regras
// automáticas do axe (WCAG 2 A e AA). Falha com violação grave ou crítica, nos temas claro e escuro.

const TELAS = ['/', '/intimacoes', '/prazos', '/processos', `/processos/${DEMO.procMarcos}`, '/clientes', '/agenda', '/tarefas',
  '/documentos', '/financeiro', '/relatorios', '/configuracoes', '/seguranca', '/timesheet', '/sobre', '/servidor',
  '/lgpd', '/lgpd/ripd', `/clientes/${DEMO.clienteMarcos}/titular`, '/prazos?aba=painel&dias=60', '/prazos?aba=conferencia',
  '/prazos?aba=calendario&uf=MG&municipio=Belo%20Horizonte', '/processos/novo', '/processos?vinculo=todos', '/calculos',
  `/processos/${DEMO.procMarcos}/linha-do-tempo`, `/processos/${DEMO.procMarcos}/jurisprudencia`, `/processos/${DEMO.procMarcos}/protocolo`,
  '/imprimir/processos?status=em_andamento&de=2026-01-01&ate=2026-12-31', '/modelos', '/modelos?aba=blocos', '/modelos/novo',
  '/financeiro?aba=conciliacao', '/financeiro?aba=previstos', '/financeiro?aba=horas', '/financeiro?aba=adiantamentos', '/financeiro?aba=resultados', '/financeiro?aba=cobranca',
  '/atendimento', '/atendimento?aba=avisos', '/atendimento?aba=precadastros', '/atendimento?aba=datas', '/atendimento?aba=satisfacao', '/atendimento?aba=pagina', `/clientes/${DEMO.clienteMarcos}`,
  '/equipe', '/equipe?aba=produtividade', '/equipe?aba=treinamento', '/equipe?aba=integracoes', '/equipe?aba=filiais', '/equipe?aba=importar', '/apresentacao', '/sugestao', '/implantacao', '/ajuda', '/novidades', '/termos', '/prazos?aba=prescricao', '/imprimir/pauta',
  `/processos/${DEMO.procMarcos}/pecas`, `/processos/${DEMO.procMarcos}/alvaras`, '/biblioteca', `/clientes/${DEMO.clienteMarcos}/pedidos-documentos?lista=peticao_inicial`, `/processos/${DEMO.procMarcos}/protocolo?tipo=recurso`,
  '/financeiro?aba=pagar', '/financeiro?aba=impostos', '/financeiro?aba=fechamento', '/financeiro?aba=orcamento', '/financeiro?aba=inadimplencia', '/financeiro?aba=socios', '/financeiro?aba=cartao', `/processos/${DEMO.procMarcos}/honorarios-fase`,
  '/relatorios/indicadores', `/clientes/${DEMO.clienteMarcos}/relatorio`, `/imprimir/contingencias?clienteId=${DEMO.clienteMarcos}`,
  '/seguranca/escritorio', '/cofre', '/lgpd/retencao', '/lgpd/incidentes',
  '/integracoes/api', '/boletim', `/processos/${DEMO.procMarcos}/correspondencia`, '/audiencia',
  '/atendimento?aba=caixa', '/atendimento?aba=resposta', '/atendimento?aba=como', '/captacao', '/copiloto', '/regras',
  '/pontos', '/pontos?aba=pesos', '/pontos?aba=custo', '/pontos?aba=combinado',
  '/equipe?aba=desempenho', '/equipe?aba=escala', '/equipe?aba=conhecimento', '/equipe?aba=saida',
  '/areas', '/areas?registro=certidoes', '/areas?registro=pericias', '/areas?registro=custas',
  '/previdenciario', '/trabalhista', '/trabalhista?aba=horas', '/trabalhista?aba=adicional', '/trabalhista?aba=liquidacao',
  '/acordos', '/lotes', '/lotes?aba=triagem',
  '/empresa', '/consultivo', '/faturamento', '/compliance',
  '/areas?registro=diretrizes-cliente', '/areas?registro=sla-cliente', '/areas?registro=caso-parceiros',
  '/financeiro-avancado', '/financeiro-avancado?aba=contas', '/financeiro-avancado?aba=caixa', '/financeiro-avancado?aba=adiantamentos',
  '/financeiro-avancado?aba=codigo', '/financeiro-avancado?aba=horas', '/financeiro-avancado?aba=rentabilidade',
  '/financeiro-avancado?aba=inadimplencia', '/financeiro-avancado?aba=conferencia', '/financeiro-avancado?aba=imposto', '/financeiro-avancado?aba=exito', '/financeiro-avancado?aba=regua',
  '/arquivo-fisico', '/arquivo-fisico?aba=pastas', '/arquivo-fisico?aba=devolver', '/arquivo-fisico?aba=locais', '/arquivo-fisico?aba=malotes',
  '/procuracoes', '/procuracoes?aba=falta', '/procuracoes?aba=procuracoes', '/procuracoes?aba=poderes', '/procuracoes?aba=documentos',
  '/timbre', '/timbre?aba=carimbo', '/lixeira', '/lixeira?aba=duplicados', '/lixeira?aba=integridade',
  '/jurimetria', '/jurimetria?aba=tempo', '/jurimetria?aba=juizo', '/jurimetria?aba=estimativa', '/jurimetria?aba=perdas',
  '/historico', '/servidor/ti', '/licenca', '/licenca?aba=loja', '/licenca?aba=telemetria', '/licenca?aba=comunidade', '/conversas',
  `/conversas?tipo=processo&id=${DEMO.procMarcos}`, '/equipe?aba=chegada', '/biblioteca?area=trabalhista'];

async function analisar(page: import('@playwright/test').Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id} (${v.impact}): ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}${v.nodes.length > 3 ? ` (+${v.nodes.length - 3})` : ''}`);
}

for (const tema of ['dark', 'light'] as const) {
  test.describe(`tema ${tema === 'dark' ? 'escuro' : 'claro'}`, () => {
    test.use({ colorScheme: tema });

    test('tela de entrada', async ({ page }) => {
      await page.goto('/entrar');
      expect(await analisar(page)).toEqual([]);
    });

    // O tour é a primeira coisa que a pessoa vê, e era a única tela que a varredura nunca conferia:
    // todos os testes o fechavam antes de olhar. É reaberto pela ajuda, e não pela primeira entrada,
    // porque "já vi o tour" é um dado do usuário no servidor: valeria uma vez só por banco.
    test('tour de primeiro uso', async ({ page }) => {
      await entrar(page, DEMO.helena);
      await refazerTour(page);
      expect(await analisar(page)).toEqual([]);
    });

    test('telas do dia a dia', async ({ page }) => {
      test.setTimeout(360_000); // muitas telas, cada uma analisada pelo axe
      await entrar(page, DEMO.helena);
      const problemas: string[] = [];
      for (const tela of TELAS) {
        await page.goto(tela);
        await page.waitForLoadState('networkidle');
        await semTour(page);
        for (const p of await analisar(page)) problemas.push(`${tela}: ${p}`);
      }
      expect(problemas).toEqual([]);
    });
  });
}
