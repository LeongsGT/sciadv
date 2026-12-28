const FUSO = 'America/Sao_Paulo';

/** 'AAAA-MM-DD' → 'seg, 01/12' */
export function dataCurta(data: string): string {
  const d = new Date(`${data.slice(0, 10)}T12:00:00Z`);
  const semana = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: 'UTC' }).format(d).replace('.', '');
  const dia = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(d);
  return `${semana}, ${dia}`;
}

/** 'AAAA-MM-DD' → '01/12/2026' */
export function dataBr(data: string | null | undefined): string {
  if (!data) return '—';
  const [a, m, d] = data.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}

export function dataLonga(data: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC',
  }).format(new Date(`${data}T12:00:00Z`));
}

export function hora(instante: string): string {
  return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: FUSO }).format(new Date(instante));
}

/** Data de um instante no fuso de Brasília, 'AAAA-MM-DD'. */
export function dataLocal(instante: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: FUSO }).format(new Date(instante));
}

/** Hoje em Brasília, 'AAAA-MM-DD'. */
export const hojeLocal = () => dataLocal(new Date().toISOString());

/** Dias de calendário entre hoje e a data (0 = hoje). */
export function diasAte(hoje: string, data: string): number {
  return Math.round((Date.parse(`${data.slice(0, 10)}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86_400_000);
}

export function rotuloDias(dias: number): string {
  if (dias < 0) return `vencido há ${-dias} ${-dias === 1 ? 'dia' : 'dias'}`;
  if (dias === 0) return 'vence hoje';
  if (dias === 1) return 'vence amanhã';
  return `em ${dias} dias`;
}

export function tomDias(dias: number): string {
  return dias <= 1 ? 'bg-critico-fundo text-critico' : dias <= 3 ? 'bg-atencao-fundo text-atencao' : 'bg-fundo text-texto-suave';
}

export function dinheiro(v: string | number | null): string {
  if (v === null || v === '') return '—';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v));
}

const rotulos = (mapa: Record<string, string>) => (v: string | null | undefined) => (v ? (mapa[v] ?? v) : '—');

export const papel = rotulos({
  socio_admin: 'Sócia(o) administrador(a)', coordenador: 'Coordenação',
  associado: 'Advogada(o) associada(o)', estagiario: 'Estágio',
});
export const papelCurto = rotulos({ socio_admin: 'sócio', coordenador: 'coordenação', associado: 'associado', estagiario: 'estágio' });
export const marco = rotulos({ minuta: 'Minuta', revisao: 'Revisão', protocolo: 'Protocolo', outro: 'Marco' });
export const area = rotulos({
  civel: 'Cível', trabalhista: 'Trabalhista', previdenciario: 'Previdenciário', tributario: 'Tributário',
  criminal: 'Criminal', familia: 'Família', consumidor: 'Consumidor', administrativo: 'Administrativo',
  empresarial: 'Empresarial', outra: 'Outra',
});
export const AREAS = ['civel', 'trabalhista', 'previdenciario', 'tributario', 'criminal', 'familia', 'consumidor', 'administrativo', 'empresarial', 'outra'];
export const statusProcesso = rotulos({ ativo: 'Ativo', suspenso: 'Suspenso', arquivado: 'Arquivado' });
export const statusPrazo = rotulos({
  aberto: 'Aberto', cumprido: 'Cumprido', cumprido_sem_comprovante: 'Cumprido sem comprovante',
  cancelado: 'Cancelado', perdido: 'Perdido',
});
export const statusTarefa = rotulos({
  bloqueada: 'Aguardando etapa anterior', a_fazer: 'A fazer', em_elaboracao: 'Em elaboração', em_revisao: 'Em revisão',
  aguardando_protocolo: 'Aguardando protocolo', concluida: 'Concluída', cancelada: 'Cancelada',
});
export const tipoEvento = rotulos({
  audiencia: 'Audiência', reuniao: 'Reunião', pericia: 'Perícia', diligencia: 'Diligência',
  sustentacao_oral: 'Sustentação oral', outro: 'Compromisso',
});
export const STATUS_TAREFA = ['a_fazer', 'em_elaboracao', 'em_revisao', 'aguardando_protocolo', 'concluida'];
export const unidade = rotulos({ dias_uteis: 'dias úteis', dias_corridos: 'dias corridos', horas: 'horas' });
export const acaoTriagem = rotulos({
  prazo_criado: 'Prazo criado', audiencia_agendada: 'Audiência agendada', ciencia: 'Ciência',
  vinculada: 'Vinculada', nao_e_do_escritorio: 'Não é do escritório',
});
export const prioridade = rotulos({ '1': 'Urgente', '2': 'Normal', '3': 'Baixa', '4': 'Quando der' });

/** 12345678901 → 123.456.789-01; 14 dígitos → 12.345.678/0001-90. */
export function documentoBr(d: string | null | undefined): string {
  if (!d) return '—';
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return d;
}

/** 34999990000 → (34) 99999-0000. */
export function telefoneBr(t: string | null | undefined): string {
  if (!t) return '—';
  const d = t.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (d.length === 11) return d.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3');
  if (d.length === 10) return d.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3');
  return t;
}

export const cepBr = (c: string | null | undefined) => (c && c.length === 8 ? `${c.slice(0, 5)}-${c.slice(5)}` : c || '—');

export function tamanhoArquivo(bytes: string | number): string {
  const n = Number(bytes);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
  return `${(n / 1024 ** 3).toFixed(1).replace('.', ',')} GB`;
}

export const tipoDocumento = rotulos({
  peca: 'Peça', decisao: 'Decisão', procuracao: 'Procuração', contrato: 'Contrato', documento_pessoal: 'Documento pessoal',
  documento_cliente: 'Documento do cliente', comprovante_protocolo: 'Comprovante de protocolo', outro: 'Outro',
});

export const canalAtendimento = rotulos({
  presencial: 'Presencial', telefone: 'Telefone', whatsapp: 'WhatsApp', email: 'E-mail', videochamada: 'Videochamada', outro: 'Outro',
});

/** Link do WhatsApp (abre no navegador do sistema). */
export const linkWhatsapp = (t: string) => `https://wa.me/55${t.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '')}`;

export const CATEGORIAS_RECEITA = ['honorarios', 'exito', 'sucumbencia', 'reembolso', 'outros'];
export const CATEGORIAS_DESPESA = ['custas', 'pericia', 'deslocamento', 'copias', 'aluguel', 'salarios', 'impostos', 'sistemas', 'tarifas', 'outros'];
export const categoriaFinanceira = rotulos({
  honorarios: 'Honorários', exito: 'Êxito', reembolso: 'Reembolso de despesas', custas: 'Custas processuais', pericia: 'Perícia',
  deslocamento: 'Deslocamento', copias: 'Cópias e cartório', aluguel: 'Aluguel e condomínio', salarios: 'Salários e pró-labore',
  impostos: 'Impostos', sistemas: 'Sistemas e assinaturas', repasse: 'Repasse de honorários', sucumbencia: 'Sucumbência', tarifas: 'Tarifas bancárias', outros: 'Outros',
});
export const FORMAS_PAGAMENTO = ['pix', 'transferencia', 'boleto', 'dinheiro', 'cartao', 'cheque', 'outro'];
export const formaPagamento = rotulos({
  pix: 'PIX', transferencia: 'Transferência', boleto: 'Boleto', dinheiro: 'Dinheiro', cartao: 'Cartão', cheque: 'Cheque', adiantamento: 'Adiantamento do cliente', outro: 'Outro',
});
export const formaCobranca = rotulos({ boleto: 'Boleto', pix: 'PIX', boleto_pix: 'Boleto ou PIX' });
export const situacaoCobranca = rotulos({ pendente: 'aguardando pagamento', vencida: 'vencida', paga: 'paga', estornada: 'estornada', cancelada: 'cancelada' });
export const situacaoNota = rotulos({ processando: 'na prefeitura', emitida: 'emitida', erro: 'recusada', cancelada: 'cancelada' });
export const tipoHonorario = rotulos({ fixo: 'Valor fixo', mensal: 'Mensal (partido)', exito: 'Só êxito', por_ato: 'Por ato', misto: 'Fixo + êxito' });
export const situacaoLancamento = rotulos({ aberto: 'Em aberto', vencido: 'Vencido', pago: 'Pago', cancelado: 'Cancelado' });
export const tomSituacao = (s: string) =>
  s === 'pago' ? 'bg-ok/15 text-ok' : s === 'vencido' ? 'bg-critico-fundo text-critico' : s === 'cancelado' ? 'bg-fundo text-texto-suave line-through' : 'bg-fundo text-texto-suave';

export const CATEGORIAS_MODELO: Record<string, string> = {
  procuracao: 'Procuração', contrato: 'Contrato', peticao: 'Petição', declaracao: 'Declaração', notificacao: 'Notificação', outro: 'Outro',
};

/** Classificação automática da intimação (backlog 51). */
export const CLASSIFICACAO_INTIMACAO: Record<string, string> = {
  sentenca: 'Sentença', acordao: 'Acórdão', decisao: 'Decisão', despacho: 'Despacho', audiencia: 'Audiência',
  pauta: 'Pauta de julgamento', citacao: 'Citação', manifestacao: 'Para se manifestar',
};
export const tomClassificacao = (c: string) =>
  c === 'sentenca' || c === 'acordao' || c === 'decisao' ? 'bg-critico-fundo text-critico'
    : c === 'audiencia' || c === 'pauta' || c === 'citacao' || c === 'manifestacao' ? 'bg-atencao-fundo text-atencao' : 'bg-fundo';
