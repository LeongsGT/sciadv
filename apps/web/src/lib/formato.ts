const FUSO = 'America/Sao_Paulo';

/** 'AAAA-MM-DD' → 'seg, 01/12' */
export function dataCurta(data: string): string {
  const d = new Date(`${data}T12:00:00Z`);
  const semana = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: 'UTC' }).format(d).replace('.', '');
  const dia = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(d);
  return `${semana}, ${dia}`;
}

export function dataLonga(data: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC',
  }).format(new Date(`${data}T12:00:00Z`));
}

export function hora(instante: string): string {
  return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: FUSO }).format(new Date(instante));
}

/** Dias de calendário entre hoje e a data (0 = hoje). */
export function diasAte(hoje: string, data: string): number {
  return Math.round((Date.parse(`${data}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86_400_000);
}

export function rotuloDias(dias: number): string {
  if (dias < 0) return `vencido há ${-dias} ${-dias === 1 ? 'dia' : 'dias'}`;
  if (dias === 0) return 'vence hoje';
  if (dias === 1) return 'vence amanhã';
  return `em ${dias} dias`;
}

const PAPEIS: Record<string, string> = {
  socio_admin: 'Sócia(o) administrador(a)',
  coordenador: 'Coordenação',
  associado: 'Advogada(o) associada(o)',
  estagiario: 'Estágio',
};
export const papel = (p: string) => PAPEIS[p] ?? p;

const MARCOS: Record<string, string> = { minuta: 'Minuta', revisao: 'Revisão', protocolo: 'Protocolo', outro: 'Marco' };
export const marco = (m: string) => MARCOS[m] ?? m;
