// Atalhos de teclado globais e lista exibida na tela (backlog 450).
// Puro: sem React e sem acesso direto ao DOM fora de editandoTexto().

export interface AtalhoTeclado {
  teclas: string[];
  descricao: string;
  href?: string;
}

export const ATALHOS_GERAIS: AtalhoTeclado[] = [
  { teclas: ['Ctrl', 'K'], descricao: 'Abrir a busca única (processo, cliente, prazo, documento, pessoa, tarefa e tela)' },
  { teclas: ['?'], descricao: 'Abrir ou fechar esta lista de atalhos' },
  { teclas: ['F1'], descricao: 'Ajuda da tela atual' },
  { teclas: ['Esc'], descricao: 'Fechar janela ou busca aberta' },
];

export const ATALHOS_NAVEGACAO: Record<string, { href: string; descricao: string }> = {
  h: { href: '/', descricao: 'Ir para Meu dia' },
  i: { href: '/intimacoes', descricao: 'Ir para Intimações' },
  p: { href: '/prazos', descricao: 'Ir para Prazos' },
  c: { href: '/processos', descricao: 'Ir para Processos' },
  l: { href: '/clientes', descricao: 'Ir para Clientes' },
  a: { href: '/agenda', descricao: 'Ir para Agenda' },
  t: { href: '/tarefas', descricao: 'Ir para Tarefas' },
  d: { href: '/documentos', descricao: 'Ir para Documentos' },
  f: { href: '/financeiro', descricao: 'Ir para Financeiro' },
  j: { href: '/jurimetria', descricao: 'Ir para Jurimetria e painel do sócio' },
  m: { href: '/modelos', descricao: 'Ir para Modelos' },
};

export const ATALHOS_CRIAR: Record<string, { href: string; descricao: string }> = {
  p: { href: '/processos/novo', descricao: 'Novo processo' },
  c: { href: '/clientes/novo', descricao: 'Novo cliente' },
  t: { href: '/tarefas?nova=1', descricao: 'Nova tarefa' },
};

export const ATALHOS_AGENDA: AtalhoTeclado[] = [
  { teclas: ['T'], descricao: 'Ir para hoje' },
  { teclas: ['←', '→'], descricao: 'Período anterior / próximo' },
  { teclas: ['D', 'S', 'M', 'A'], descricao: 'Alternar visão: Dia, Semana, Mês ou Lista' },
  { teclas: ['N'], descricao: 'Novo compromisso' },
];

/** Evita disparar atalhos de letra quando a pessoa está digitando em um campo de formulário. */
export function editandoTexto(alvo: EventTarget | null): boolean {
  if (!alvo || !(alvo instanceof HTMLElement)) return false;
  const tag = alvo.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || alvo.isContentEditable;
}
