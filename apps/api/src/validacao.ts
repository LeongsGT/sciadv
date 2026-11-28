import { BadRequestException } from '@nestjs/common';

// Validação simples dos corpos das requisições (sem dependências extras).

export function texto(v: unknown, campo: string, { obrigatorio = true, max = 2000 } = {}): string | null {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) {
    if (obrigatorio) throw new BadRequestException(`Preencha ${campo}.`);
    return null;
  }
  if (typeof v !== 'string') throw new BadRequestException(`${campo} inválido.`);
  const t = v.trim();
  if (t.length > max) throw new BadRequestException(`${campo} pode ter no máximo ${max} caracteres.`);
  return t;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuid(v: unknown, campo: string, { obrigatorio = true } = {}): string | null {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) throw new BadRequestException(`Escolha ${campo}.`);
    return null;
  }
  if (typeof v !== 'string' || !UUID.test(v)) throw new BadRequestException(`${campo} inválido.`);
  return v;
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;

export function data(v: unknown, campo: string, { obrigatorio = true } = {}): string | null {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) throw new BadRequestException(`Informe ${campo}.`);
    return null;
  }
  if (typeof v !== 'string' || !DATA.test(v)) throw new BadRequestException(`${campo} inválida.`);
  return v;
}

export function inteiro(v: unknown, campo: string, { min = 1, max = 3650 } = {}): number {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) {
    throw new BadRequestException(`${campo} deve ser um número inteiro entre ${min} e ${max}.`);
  }
  return n;
}

export function umDe<T extends string>(v: unknown, campo: string, opcoes: readonly T[], { obrigatorio = true } = {}): T | null {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) throw new BadRequestException(`Escolha ${campo}.`);
    return null;
  }
  if (typeof v !== 'string' || !opcoes.includes(v as T)) throw new BadRequestException(`${campo} inválido.`);
  return v as T;
}
