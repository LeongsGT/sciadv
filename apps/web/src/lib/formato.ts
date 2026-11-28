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
export const STATUS_TAREFA = ['a_fazer', 'em_elaboracao', 'em_revisao', 'aguardando_protocolo', 'concluida'];
export const unidade = rotulos({ dias_uteis: 'dias úteis', dias_corridos: 'dias corridos', horas: 'horas' });
export const acaoTriagem = rotulos({
  prazo_criado: 'Prazo criado', audiencia_agendada: 'Audiência agendada', ciencia: 'Ciência',
  vinculada: 'Vinculada', nao_e_do_escritorio: 'Não é do escritório',
});
export const motivoExclusao = rotulos({ fim_de_semana: 'fim de semana', dia_nao_util: 'feriado', suspensao_prazos: 'suspensão de prazos' });
export const prioridade = rotulos({ '1': 'Urgente', '2': 'Normal', '3': 'Baixa', '4': 'Quando der' });
