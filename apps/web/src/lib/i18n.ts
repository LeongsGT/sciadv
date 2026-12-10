// Internacionalização da interface principal e do portal do cliente (backlog 466):
// Português (padrão), Espanhol (es) e Inglês (en).

export type Idioma = 'pt-BR' | 'es' | 'en';

export const IDIOMAS: readonly { codigo: Idioma; rotulo: string }[] = [
  { codigo: 'pt-BR', rotulo: 'Português (Brasil)' },
  { codigo: 'es', rotulo: 'Español' },
  { codigo: 'en', rotulo: 'English' },
] as const;

export function normalizarIdioma(v: string | undefined | null): Idioma {
  if (v === 'es' || v === 'en') return v;
  return 'pt-BR';
}

/** Rótulos do menu principal por idioma (os termos jurídicos brasileiros específicos permanecem claros). */
export const NAV_IDIOMA: Record<Idioma, Record<string, string>> = {
  'pt-BR': {},
  es: {
    '/': 'Mi día',
    '/intimacoes': 'Notificaciones',
    '/clientes': 'Clientes',
    '/atendimento': 'Atención',
    '/processos': 'Procesos',
    '/prazos': 'Plazos',
    '/tarefas': 'Tareas',
    '/conversas': 'Conversaciones',
    '/agenda': 'Agenda',
    '/documentos': 'Documentos',
    '/biblioteca': 'Biblioteca',
    '/copiloto': 'Copiloto',
    '/areas': 'Áreas del derecho',
    '/arquivo-fisico': 'Archivo físico',
    '/procuracoes': 'Poderes',
    '/timbre': 'Membrete y sello',
    '/empresa': 'Cliente empresa',
    '/consultivo': 'Consultivo',
    '/faturamento': 'Facturación',
    '/compliance': 'Cumplimiento',
    '/acordos': 'Acuerdos',
    '/lotes': 'Acción en lote',
    '/timesheet': 'Horas',
    '/pontos': 'Productividad',
    '/relatorios': 'Informes',
    '/equipe': 'Equipo',
    '/regras': 'Reglas',
    '/configuracoes': 'Configuración',
    '/licenca': 'Licencia y plan',
    '/sugestao': 'Enviar sugerencia',
    '/historico': 'Recientes',
    '/financeiro': 'Finanzas',
    '/financeiro-avancado': 'Caja e impuestos',
    '/auditoria': 'Auditoría',
  },
  en: {
    '/': 'My day',
    '/intimacoes': 'Court notices',
    '/clientes': 'Clients',
    '/atendimento': 'Client desk',
    '/processos': 'Cases',
    '/prazos': 'Deadlines',
    '/tarefas': 'Tasks',
    '/conversas': 'Conversations',
    '/agenda': 'Calendar',
    '/documentos': 'Documents',
    '/biblioteca': 'Library',
    '/copiloto': 'Copilot',
    '/areas': 'Practice areas',
    '/arquivo-fisico': 'Physical files',
    '/procuracoes': 'Powers of attorney',
    '/timbre': 'Letterhead & stamp',
    '/empresa': 'Corporate clients',
    '/consultivo': 'Advisory',
    '/faturamento': 'Billing',
    '/compliance': 'Compliance',
    '/acordos': 'Settlements',
    '/lotes': 'Batch actions',
    '/timesheet': 'Time tracking',
    '/pontos': 'Productivity',
    '/relatorios': 'Reports',
    '/equipe': 'Team',
    '/regras': 'Rules',
    '/configuracoes': 'Settings',
    '/licenca': 'License & plan',
    '/sugestao': 'Feedback',
    '/historico': 'Recent',
    '/financeiro': 'Finance',
    '/financeiro-avancado': 'Cash & tax',
    '/auditoria': 'Audit log',
  },
};

export interface TextosPortal {
  ola: string;
  subtitulo: string;
  emAndamento: string;
  encerrados: string;
  audienciasMarcadas: string;
  movimentados30: string;
  nenhumProcesso: string;
  fase: string;
  desde: string;
  proximoPasso: string;
  audiencia: string;
  virtual: string;
  semAndamentos: string;
  documentos: string;
  boletimTitulo: string;
  boletimTexto: string;
  queroReceber: string;
  naoQueroReceber: string;
  rodapeLink: string;
  situacao: Record<string, string>;
}

export const TEXTOS_PORTAL: Record<Idioma, TextosPortal> = {
  'pt-BR': {
    ola: 'Olá',
    subtitulo: 'Acompanhe aqui seus processos. Dúvidas, fale com o escritório.',
    emAndamento: 'Em andamento',
    encerrados: 'Encerrados',
    audienciasMarcadas: 'Audiências marcadas',
    movimentados30: 'Movimentados em 30 dias',
    nenhumProcesso: 'Nenhum processo para mostrar.',
    fase: 'Fase',
    desde: 'desde',
    proximoPasso: 'Próximo passo',
    audiencia: 'Audiência',
    virtual: 'virtual',
    semAndamentos: 'Ainda sem andamentos registrados.',
    documentos: 'Documentos',
    boletimTitulo: 'Boletim do escritório',
    boletimTexto: 'Novidades legais e avisos gerais por e-mail, de vez em quando. Você pode sair quando quiser.',
    queroReceber: 'Quero receber',
    naoQueroReceber: 'Não quero receber',
    rodapeLink: 'Link pessoal: não compartilhe. Atualizado em',
    situacao: { ativo: 'em andamento', suspenso: 'suspenso', arquivado: 'arquivado' },
  },
  es: {
    ola: 'Hola',
    subtitulo: 'Siga aquí sus procesos. Si tiene dudas, contacte al estudio.',
    emAndamento: 'En curso',
    encerrados: 'Finalizados',
    audienciasMarcadas: 'Audiencias programadas',
    movimentados30: 'Con movimiento en 30 días',
    nenhumProcesso: 'No hay procesos para mostrar.',
    fase: 'Etapa',
    desde: 'desde',
    proximoPasso: 'Próximo paso',
    audiencia: 'Audiencia',
    virtual: 'virtual',
    semAndamentos: 'Aún sin movimientos registrados.',
    documentos: 'Documentos',
    boletimTitulo: 'Boletín del estudio',
    boletimTexto: 'Novedades legales y avisos generales por correo electrónico. Puede darse de baja cuando quiera.',
    queroReceber: 'Quiero recibirlo',
    naoQueroReceber: 'No quiero recibirlo',
    rodapeLink: 'Enlace personal: no lo comparta. Actualizado el',
    situacao: { ativo: 'en curso', suspenso: 'suspendido', arquivado: 'archivado' },
  },
  en: {
    ola: 'Hello',
    subtitulo: 'Track your cases here. If you have questions, please contact our firm.',
    emAndamento: 'Active',
    encerrados: 'Closed',
    audienciasMarcadas: 'Scheduled hearings',
    movimentados30: 'Updated in 30 days',
    nenhumProcesso: 'No cases to display.',
    fase: 'Stage',
    desde: 'since',
    proximoPasso: 'Next step',
    audiencia: 'Hearing',
    virtual: 'remote',
    semAndamentos: 'No case updates recorded yet.',
    documentos: 'Documents',
    boletimTitulo: 'Firm newsletter',
    boletimTexto: 'Occasional legal updates and general notices by email. You may opt out at any time.',
    queroReceber: 'Subscribe',
    naoQueroReceber: 'Unsubscribe',
    rodapeLink: 'Personal link: do not share. Updated on',
    situacao: { ativo: 'active', suspenso: 'stayed', arquivado: 'closed' },
  },
};
