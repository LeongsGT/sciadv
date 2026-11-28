// Datas de calendário como texto 'AAAA-MM-DD'. Toda a aritmética é feita em UTC
// para que o fuso do servidor nunca desloque um dia.

export type DataISO = string;

const PADRAO = /^\d{4}-\d{2}-\d{2}$/;

export function validarData(data: DataISO, campo = 'data'): void {
  if (!PADRAO.test(data) || Number.isNaN(Date.parse(`${data}T00:00:00Z`))) {
    throw new RangeError(`${campo} inválida: "${data}" (use AAAA-MM-DD)`);
  }
  // Date.parse aceita 2026-02-30; a volta para texto denuncia a data inexistente.
  if (paraTexto(paraDia(data)) !== data) {
    throw new RangeError(`${campo} inexistente: "${data}"`);
  }
}

const MS_DIA = 86_400_000;

/** Dias desde 1970-01-01 (UTC). */
export function paraDia(data: DataISO): number {
  return Date.parse(`${data}T00:00:00Z`) / MS_DIA;
}

export function paraTexto(dia: number): DataISO {
  return new Date(dia * MS_DIA).toISOString().slice(0, 10);
}

export function somarDias(data: DataISO, dias: number): DataISO {
  return paraTexto(paraDia(data) + dias);
}

/** 0 = domingo, 6 = sábado. */
export function diaDaSemana(data: DataISO): number {
  return new Date(`${data}T00:00:00Z`).getUTCDay();
}

export function ehFimDeSemana(data: DataISO): boolean {
  const d = diaDaSemana(data);
  return d === 0 || d === 6;
}
