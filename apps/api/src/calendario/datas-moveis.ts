// Datas dos feriados do catálogo (backlog 143), sem dependências: usadas pela API e pelos testes.

export type RegraMovel = 'carnaval_segunda' | 'carnaval_terca' | 'quarta_santa' | 'quinta_santa' | 'corpus_christi';
const DESLOCAMENTO: Record<RegraMovel, number> = { carnaval_segunda: -48, carnaval_terca: -47, quarta_santa: -4, quinta_santa: -3, corpus_christi: 60 };

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher, calendário gregoriano). */
export function pascoa(ano: number): string {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

const somar = (iso: string, dias: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};

export interface ItemCatalogo { id: number; abrangencia: 'estadual' | 'municipal' | 'movel' | 'forense'; uf: string | null; municipio: string | null; dia: number | null; mes: number | null; regra: RegraMovel | null; descricao: string; fonte: string }

/** Data do feriado no ano (fixo ou móvel). */
export function dataNoAno(item: Pick<ItemCatalogo, 'dia' | 'mes' | 'regra'>, ano: number): string {
  if (item.regra) return somar(pascoa(ano), DESLOCAMENTO[item.regra]);
  return `${ano}-${String(item.mes).padStart(2, '0')}-${String(item.dia).padStart(2, '0')}`;
}
