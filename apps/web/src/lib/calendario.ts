// Utilitários puros do calendário (portados da agenda do SciLifeSpectrum).
// Datas sempre 'AAAA-MM-DD' (calendário civil, sem fuso) e horas 'HH:MM' no fuso do escritório.

export type Visao = 'dia' | 'semana' | 'mes' | 'ano';
/** Cookie que lembra a última visão escolhida. */
export const COOKIE_VISAO = 'sciadv_agenda_visao';
export const ehVisao = (v: unknown): v is Visao => v === 'dia' || v === 'semana' || v === 'mes' || v === 'ano';
export const VISOES: Visao[] = ['dia', 'semana', 'mes', 'ano'];
export const ROTULO_VISAO: Record<Visao, string> = { dia: 'Dia', semana: 'Semana', mes: 'Mês', ano: 'Ano' };

export const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
export const DIAS_SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

/** Item do calendário: compromisso (com horário), prazo fatal ou tarefa (dia inteiro). */
export interface ItemCalendario {
  chave: string;
  tipo: 'evento' | 'prazo' | 'tarefa' | 'externo';
  id: string;
  titulo: string;
  data: string;
  inicio: string | null;
  fim: string | null;
  cor: string;
  participantes: string[];
}

/** Pedaço de um item dentro de um dia. */
export interface Segmento {
  item: ItemCalendario;
  data: string;
  inicioMin: number;
  fimMin: number;
  diaInteiro: boolean;
}

export interface SegmentoPosicionado extends Segmento {
  coluna: number;
  colunas: number;
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;
export const ehData = (v: unknown): v is string => typeof v === 'string' && DATA.test(v);

export function partes(iso: string) {
  const [a, m, d] = iso.split('-').map(Number);
  return { a: a!, m: m!, d: d! };
}

export function paraIso(a: number, m: number, d: number): string {
  return new Date(Date.UTC(a, m - 1, d)).toISOString().slice(0, 10);
}

export function somarDias(iso: string, dias: number): string {
  const { a, m, d } = partes(iso);
  return paraIso(a, m, d + dias);
}

export function somarMeses(iso: string, meses: number): string {
  const { a, m, d } = partes(iso);
  const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  return paraIso(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, Math.min(d, ultimo));
}

/** 0 = domingo. */
export function diaDaSemana(iso: string): number {
  const { a, m, d } = partes(iso);
  return new Date(Date.UTC(a, m - 1, d)).getUTCDay();
}

/** Semana começando no domingo, como o Google Agenda no Brasil. */
export const inicioDaSemana = (iso: string) => somarDias(iso, -diaDaSemana(iso));

/** Grade do mês: 6 semanas x 7 dias (inclui dias do mês anterior e do seguinte). */
export function gradeDoMes(ano: number, mes: number): string[][] {
  let cursor = inicioDaSemana(paraIso(ano, mes, 1));
  return Array.from({ length: 6 }, () => Array.from({ length: 7 }, () => {
    const dia = cursor;
    cursor = somarDias(cursor, 1);
    return dia;
  }));
}

/** Período que a visão mostra (para buscar os dados). */
export function periodo(visao: Visao, ancora: string): { de: string; ate: string } {
  const { a, m } = partes(ancora);
  if (visao === 'dia') return { de: ancora, ate: ancora };
  if (visao === 'semana') {
    const de = inicioDaSemana(ancora);
    return { de, ate: somarDias(de, 6) };
  }
  if (visao === 'mes') {
    const de = inicioDaSemana(paraIso(a, m, 1));
    return { de, ate: somarDias(de, 41) };
  }
  return { de: paraIso(a, 1, 1), ate: paraIso(a, 12, 31) };
}

export function paraMinutos(t?: string | null): number | null {
  const r = /^(\d{1,2}):(\d{2})/.exec(t ?? '');
  if (!r) return null;
  const h = Number(r[1]);
  const min = Number(r[2]);
  return h > 23 || min > 59 ? null : h * 60 + min;
}

export function paraHora(min: number): string {
  const c = Math.max(0, Math.min(24 * 60 - 1, Math.round(min)));
  return `${String(Math.floor(c / 60)).padStart(2, '0')}:${String(c % 60).padStart(2, '0')}`;
}

/** Quebra os itens em segmentos por dia; dia inteiro primeiro, depois por horário. */
export function segmentosPorDia(itens: ItemCalendario[]): Map<string, Segmento[]> {
  const mapa = new Map<string, Segmento[]>();
  for (const item of itens) {
    if (!ehData(item.data)) continue;
    const s = paraMinutos(item.inicio);
    const e = paraMinutos(item.fim);
    const seg: Segmento = s === null
      ? { item, data: item.data, inicioMin: 0, fimMin: 24 * 60, diaInteiro: true }
      : { item, data: item.data, inicioMin: s, fimMin: e !== null && e > s ? e : Math.min(s + 60, 24 * 60), diaInteiro: false };
    mapa.set(item.data, [...(mapa.get(item.data) ?? []), seg]);
  }
  for (const lista of mapa.values()) {
    lista.sort((x, y) => Number(y.diaInteiro) - Number(x.diaInteiro) || x.inicioMin - y.inicioMin || y.fimMin - x.fimMin);
  }
  return mapa;
}

/** Itens que se sobrepõem ficam lado a lado (como no Google Agenda). */
export function posicionarDia(segmentos: Segmento[]): SegmentoPosicionado[] {
  const comHora = segmentos.filter((s) => !s.diaInteiro).sort((a, b) => a.inicioMin - b.inicioMin || b.fimMin - a.fimMin);
  const resultado: SegmentoPosicionado[] = [];
  let grupo: SegmentoPosicionado[] = [];
  let fimGrupo = -1;
  let fimColunas: number[] = [];
  const fechar = () => {
    const colunas = Math.max(1, fimColunas.length);
    grupo.forEach((g) => (g.colunas = colunas));
    resultado.push(...grupo);
    grupo = [];
    fimColunas = [];
  };
  for (const seg of comHora) {
    if (grupo.length && seg.inicioMin >= fimGrupo) fechar();
    let col = fimColunas.findIndex((fim) => fim <= seg.inicioMin);
    if (col === -1) {
      col = fimColunas.length;
      fimColunas.push(seg.fimMin);
    } else {
      fimColunas[col] = seg.fimMin;
    }
    grupo.push({ ...seg, coluna: col, colunas: 1 });
    fimGrupo = Math.max(fimGrupo, seg.fimMin);
  }
  if (grupo.length) fechar();
  return resultado;
}

/**
 * Compromissos que se sobrepõem no tempo e têm algum participante em comum.
 * Devolve, por chave do item, os títulos com que ele conflita.
 */
export function conflitos(itens: ItemCalendario[]): Map<string, string[]> {
  const comHora = itens
    .filter((i) => (i.tipo === 'evento' || i.tipo === 'externo') && paraMinutos(i.inicio) !== null)
    .map((i) => {
      const s = paraMinutos(i.inicio)!;
      const e = paraMinutos(i.fim);
      return { i, s, e: e !== null && e > s ? e : s + 60 };
    });
  const mapa = new Map<string, string[]>();
  for (let x = 0; x < comHora.length; x++) {
    for (let y = x + 1; y < comHora.length; y++) {
      const A = comHora[x]!;
      const B = comHora[y]!;
      if (A.i.data !== B.i.data || B.s >= A.e || A.s >= B.e) continue;
      const comuns = A.i.participantes.filter((p) => B.i.participantes.includes(p));
      if (!comuns.length) continue;
      mapa.set(A.i.chave, [...(mapa.get(A.i.chave) ?? []), B.i.titulo]);
      mapa.set(B.i.chave, [...(mapa.get(B.i.chave) ?? []), A.i.titulo]);
    }
  }
  return mapa;
}

export function dataPorExtenso(iso: string): string {
  const { a, m, d } = partes(iso);
  return `${DIAS_SEMANA[diaDaSemana(iso)]}, ${d} de ${MESES[m - 1]!.toLowerCase()} de ${a}`;
}

/** Título da barra de navegação. */
export function tituloPeriodo(visao: Visao, ancora: string): string {
  const { a, m } = partes(ancora);
  if (visao === 'ano') return String(a);
  if (visao === 'mes') return `${MESES[m - 1]} de ${a}`;
  if (visao === 'dia') return dataPorExtenso(ancora);
  const ini = partes(inicioDaSemana(ancora));
  const fim = partes(somarDias(inicioDaSemana(ancora), 6));
  const abrev = (mm: number) => MESES[mm - 1]!.slice(0, 3).toLowerCase();
  if (ini.a !== fim.a) return `${ini.d} ${abrev(ini.m)} ${ini.a} – ${fim.d} ${abrev(fim.m)} ${fim.a}`;
  if (ini.m !== fim.m) return `${ini.d} ${abrev(ini.m)} – ${fim.d} ${abrev(fim.m)} de ${fim.a}`;
  return `${ini.d} – ${fim.d} de ${MESES[ini.m - 1]!.toLowerCase()} de ${ini.a}`;
}

/** Avança ou volta uma unidade da visão. */
export function deslocar(visao: Visao, ancora: string, direcao: 1 | -1): string {
  if (visao === 'dia') return somarDias(ancora, direcao);
  if (visao === 'semana') return somarDias(ancora, 7 * direcao);
  if (visao === 'mes') return somarMeses(ancora, direcao);
  return somarMeses(ancora, 12 * direcao);
}
