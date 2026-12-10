// Tour contextual por área/módulo (backlog 465):
// Quando a pessoa entra pela primeira vez num módulo, vê um guia curto de 2-3 passos sobre aquela área.

export interface TourArea {
  chave: string;
  prefixo: string;
  titulo: string;
  passos: { titulo: string; texto: string }[];
}

export const TOURS_AREA: readonly TourArea[] = [
  {
    chave: 'intimacoes',
    prefixo: '/intimacoes',
    titulo: 'Guia rápido: Intimações',
    passos: [
      { titulo: 'Triagem diária', texto: 'As intimações chegam do DJEN pelas OABs cadastradas. Abra cada uma para criar o prazo já calculado ou vincular ao processo.' },
      { titulo: 'Possível homônimo', texto: 'Quando a captura vem pelo nome, o sistema marca "Verificar" para você confirmar antes de contar prazo.' },
    ],
  },
  {
    chave: 'prazos',
    prefixo: '/prazos',
    titulo: 'Guia rápido: Prazos',
    passos: [
      { titulo: 'Contagem auditável', texto: 'Cada prazo mostra os dias úteis, feriados e suspensões aplicados. Use a aba Calendário para incluir feriados locais.' },
      { titulo: 'Baixa segura', texto: 'Para baixar um prazo fatal, anexe o comprovante de protocolo; exceções exigem justificativa de sócio ou coordenação.' },
    ],
  },
  {
    chave: 'processos',
    prefixo: '/processos',
    titulo: 'Guia rápido: Processos',
    passos: [
      { titulo: 'Filtros e edição em massa', texto: 'Salve seus filtros favoritos (★) e marque vários processos para alterar responsável, fase ou etiquetas com conferência prévia.' },
      { titulo: 'Duas telas e presença', texto: 'Na ficha do processo você vê se outro colega está aberto no mesmo caso e pode abrir a peça em uma janela separada.' },
    ],
  },
  {
    chave: 'documentos',
    prefixo: '/documentos',
    titulo: 'Guia rápido: Documentos',
    passos: [
      { titulo: 'Busca dentro dos arquivos', texto: 'Procure por qualquer trecho dentro de PDFs e arquivos do Word, sem se preocupar com acentos.' },
      { titulo: 'Assinatura e leitura focada', texto: 'Na ficha do documento você assina com A1 ou link do SciAdv, gera link com senha e abre a leitura em tela cheia com anotações.' },
    ],
  },
  {
    chave: 'jurimetria',
    prefixo: '/jurimetria',
    titulo: 'Guia rápido: Jurimetria e painel do sócio',
    passos: [
      { titulo: 'Seis números do mês', texto: 'O painel do sócio compara os últimos 30 dias com o período anterior e explica o motivo de cada variação.' },
      { titulo: 'Sem números inventados', texto: 'Chance de êxito e valor esperado mostram o intervalo de confiança e só estimam quando há pelo menos 5 casos semelhantes.' },
    ],
  },
  {
    chave: 'financeiro',
    prefixo: '/financeiro',
    titulo: 'Guia rápido: Financeiro',
    passos: [
      { titulo: 'Contas, conciliação e régua', texto: 'Importe o extrato OFX, concilie lançamentos e acompanhe a régua de cobrança automática com parada ao receber.' },
      { titulo: 'Permissão dedicada', texto: 'Só quem tem permissão financeira enxerga valores, honorários e relatórios desta área.' },
    ],
  },
  {
    chave: 'agenda',
    prefixo: '/agenda',
    titulo: 'Guia rápido: Agenda',
    passos: [
      { titulo: 'Atalhos de teclado', texto: 'Use T (hoje), ← → (navegar), D/S/M/A (visão) e N (novo compromisso) sem precisar do mouse.' },
      { titulo: 'Horário livre em comum', texto: 'Use "Achar horário livre" para cruzar a disponibilidade da equipe e das salas.' },
    ],
  },
] as const;

export function tourDaArea(caminho: string): TourArea | null {
  return TOURS_AREA.find((t) => caminho === t.prefixo || caminho.startsWith(`${t.prefixo}/`)) ?? null;
}
