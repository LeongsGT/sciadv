import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type pg from 'pg';

export interface PoliticaSenha { senha_minima: number; senha_variada: boolean }

/** Confere a senha nova contra a política do escritório (backlog 22). */
export function validarSenha(v: unknown, p: PoliticaSenha = { senha_minima: 8, senha_variada: false }): string {
  const min = p.senha_minima ?? 8;
  if (typeof v !== 'string' || v.length < min) throw new BadRequestException(`A senha precisa ter pelo menos ${min} caracteres.`);
  if (v.length > 200) throw new BadRequestException('Senha longa demais.');
  if (p.senha_variada && !(/\p{L}/u.test(v) && /\d/.test(v))) throw new BadRequestException('A senha precisa ter letras e números.');
  return v;
}

export async function politicaDoEscritorio(c: pg.PoolClient, escritorioId: string): Promise<PoliticaSenha> {
  return (await c.query<PoliticaSenha>('select * from app.politica_senha($1)', [escritorioId])).rows[0] ?? { senha_minima: 8, senha_variada: false };
}

export async function politicaPorEmail(c: pg.PoolClient, email: string): Promise<PoliticaSenha> {
  return (await c.query<PoliticaSenha>('select * from app.politica_senha_por_email($1)', [email])).rows[0] ?? { senha_minima: 8, senha_variada: false };
}

/** Lança 403 se a pessoa da sessão não tem a permissão (backlog 16). */
export async function exigirPermissao(c: pg.PoolClient, permissao: string, mensagem: string) {
  const ok = (await c.query<{ ok: boolean }>('select app.pode($1) ok', [permissao])).rows[0]?.ok;
  if (!ok) throw new ForbiddenException(mensagem);
}
