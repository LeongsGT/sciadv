// Partes sem banco do bloco Equipe e gestão (backlog 196 e 198): as trilhas de treinamento de cada
// perfil e o formato das mensagens para o Slack e o Teams. Testado em equipe2.test.ts.

export interface Passo { id: string; titulo: string; texto: string; link: string }
export interface Trilha { perfil: 'socio_admin' | 'coordenador' | 'associado' | 'estagiario'; titulo: string; passos: Passo[] }

const comuns: Passo[] = [
  { id: 'meu-dia', titulo: 'O Meu dia', texto: 'Comece o dia por aqui: prazos que vencem, tarefas, compromissos e intimações para triar, por ordem de urgência.', link: '/' },
  { id: 'triar-intimacao', titulo: 'Triar uma intimação', texto: 'Abra uma intimação, leia o teor com os prazos destacados, calcule o vencimento e crie o prazo. Ela sai da caixa.', link: '/intimacoes' },
  { id: 'baixar-prazo', titulo: 'Dar baixa num prazo', texto: 'Prazo cumprido precisa do comprovante de protocolo (PDF). Sem comprovante, só com justificativa.', link: '/prazos' },
  { id: 'tarefas', titulo: 'Quadro de tarefas', texto: 'Arraste as tarefas entre as colunas. Peças passam por revisão antes do protocolo.', link: '/tarefas' },
  { id: 'busca', titulo: 'Achar qualquer coisa', texto: 'Ctrl+K abre a busca: processos, clientes, documentos e comandos.', link: '/processos' },
];

export const TRILHAS: Trilha[] = [
  {
    perfil: 'estagiario', titulo: 'Estagiário: o essencial do dia a dia', passos: [
      ...comuns.filter((p) => ['meu-dia', 'tarefas', 'busca'].includes(p.id)),
      { id: 'horas', titulo: 'Lançar horas', texto: 'Use o cronômetro ou lance o tempo de cada atividade no processo. Ajuda a faturar e a planejar.', link: '/timesheet' },
      { id: 'documentos', titulo: 'Documentos e digitalização', texto: 'Envie documentos ao processo ou fotografe com o celular em Digitalizar: vira PDF com texto pesquisável.', link: '/documentos' },
    ],
  },
  {
    perfil: 'associado', titulo: 'Advogado: prazos, peças e clientes', passos: [
      ...comuns,
      { id: 'modelos', titulo: 'Gerar peças pelos modelos', texto: 'Os modelos preenchem cliente, processo e contrato sozinhos. Use os blocos {{#se}} para trechos que mudam.', link: '/modelos' },
      { id: 'atendimento', titulo: 'Atendimento ao cliente', texto: 'Mensagens do portal e do WhatsApp, avisos de andamento para aprovar e pré-cadastros ficam em Atendimento.', link: '/atendimento' },
      { id: 'horas', titulo: 'Lançar horas', texto: 'Use o cronômetro ou lance o tempo de cada atividade. Contratos por hora são faturados a partir daqui.', link: '/timesheet' },
    ],
  },
  {
    perfil: 'coordenador', titulo: 'Coordenação: equipe e controle', passos: [
      ...comuns.filter((p) => ['meu-dia', 'triar-intimacao', 'baixar-prazo'].includes(p.id)),
      { id: 'painel-prazos', titulo: 'Prazos por pessoa', texto: 'Veja a carga da semana de cada um e redistribua arrastando os cartões.', link: '/prazos?aba=painel' },
      { id: 'ausencias', titulo: 'Ausências e férias', texto: 'Registre as férias com um substituto: prazos e tarefas novos vão para ele e os abertos podem ser redistribuídos.', link: '/equipe' },
      { id: 'produtividade', titulo: 'Produtividade da equipe', texto: 'Prazos cumpridos no prazo, tarefas e horas por pessoa, para planejar a carga (não para vigiar).', link: '/equipe?aba=produtividade' },
      { id: 'relatorios', titulo: 'Relatórios', texto: 'Carteira por cliente em PDF e planilha, e o resultado dos processos.', link: '/relatorios' },
    ],
  },
  {
    perfil: 'socio_admin', titulo: 'Sócio: gestão do escritório', passos: [
      ...comuns.filter((p) => ['meu-dia', 'busca'].includes(p.id)),
      { id: 'usuarios', titulo: 'Equipe e permissões', texto: 'Convide pessoas, escolha o perfil e, se quiser, limite a carteira por área ou só aos processos atribuídos.', link: '/configuracoes' },
      { id: 'financeiro', titulo: 'Financeiro', texto: 'Contas a receber, conciliação do extrato, DRE, fluxo de caixa e metas.', link: '/financeiro' },
      { id: 'seguranca', titulo: 'Segurança e LGPD', texto: 'Verificação em duas etapas, sessões por aparelho, backup externo e pedidos de titulares.', link: '/seguranca' },
      { id: 'apresentacao', titulo: 'Reunião de sócios', texto: 'O modo apresentação mostra os números do escritório em tela cheia, um painel por vez.', link: '/apresentacao' },
      { id: 'integracoes', titulo: 'Integrações', texto: 'Alertas no Teams ou no Slack e chaves da API para ligar outros sistemas.', link: '/equipe?aba=integracoes' },
    ],
  },
];

/** A trilha de cada perfil (o sócio vê também a da coordenação no fim). */
export function trilhaDe(papel: string): Trilha {
  return TRILHAS.find((t) => t.perfil === papel) ?? TRILHAS[1]!;
}

const EMOJI: Record<string, string> = { critico: '🔴', alto: '🟠', medio: '🟡', informativo: '🔵' };

/** Corpo do aviso para o Slack (Incoming Webhook) ou o Teams (Workflows: "quando um pedido de webhook é recebido"). */
export function mensagemChat(tipo: 'slack' | 'teams', a: { nivel: string; titulo: string; corpo: string; destinatario: string; link: string | null }) {
  const titulo = `${EMOJI[a.nivel] ?? ''} ${a.titulo}`.trim();
  if (tipo === 'slack') {
    return {
      text: `${titulo} (${a.destinatario})`,
      blocks: [
        { type: 'section', text: { type: 'mrkdwn', text: `*${titulo}*\n${a.corpo.slice(0, 2500)}` } },
        { type: 'context', elements: [{ type: 'mrkdwn', text: `Para: ${a.destinatario}${a.link ? ` · <${a.link}|Abrir no SciAdv>` : ''}` }] },
      ],
    };
  }
  return {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4',
        body: [
          { type: 'TextBlock', text: titulo, weight: 'Bolder', wrap: true },
          { type: 'TextBlock', text: a.corpo.slice(0, 2500), wrap: true },
          { type: 'TextBlock', text: `Para: ${a.destinatario}`, isSubtle: true, size: 'Small', wrap: true },
        ],
        ...(a.link ? { actions: [{ type: 'Action.OpenUrl', title: 'Abrir no SciAdv', url: a.link }] } : {}),
      },
    }],
  };
}

/** Endereço de webhook aceito: https nos serviços conhecidos (http só no próprio computador, para teste). */
export function webhookValido(tipo: 'slack' | 'teams', url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname)) return true;
  if (u.protocol !== 'https:') return false;
  return tipo === 'slack' ? u.hostname === 'hooks.slack.com' : /(\.logic\.azure\.com|\.webhook\.office\.com|\.powerplatform\.com)$/.test(u.hostname);
}
