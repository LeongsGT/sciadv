import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { BancoService } from '../banco/banco.service.js';
import { config } from '../config.js';
import { lerToken } from './token.js';

export interface ContextoRequisicao {
  escritorioId: string;
  usuarioId: string;
  ip?: string;
}

type RequisicaoComContexto = Request & { contexto?: ContextoRequisicao };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Identifica escritório e usuário pela sessão de login (Authorization: Bearer <token>).
 * Em AUTH_MODE=dev também aceita x-escritorio-id e x-usuario-id (testes e desenvolvimento).
 * O papel do usuário nunca vem da requisição: o banco o lê de app.usuarios.
 */
// Quem foi desativado (ou removido) perde o acesso na hora, não só quando a sessão vence.
// A checagem vai ao banco no máximo a cada 15 s por pessoa.
const ATIVOS_MS = 15_000;
const ativos = new Map<string, { ativo: boolean; ate: number }>();
export const esquecerSessao = (usuarioId: string) => ativos.delete(usuarioId);

@Injectable()
export class ContextoGuard implements CanActivate {
  constructor(private readonly banco: BancoService) {}

  private async ativo(ctx: ContextoRequisicao): Promise<boolean> {
    const cache = ativos.get(ctx.usuarioId);
    if (cache && cache.ate > Date.now()) return cache.ativo;
    const ok = await this.banco.comEscritorio(ctx, async (c) =>
      (await c.query('select 1 from app.usuarios where id = app.usuario_atual() and ativo')).rowCount === 1);
    ativos.set(ctx.usuarioId, { ativo: ok, ate: Date.now() + ATIVOS_MS });
    return ok;
  }

  async canActivate(execucao: ExecutionContext): Promise<boolean> {
    const req = execucao.switchToHttp().getRequest<RequisicaoComContexto>();

    const autorizacao = req.header('authorization');
    if (autorizacao?.startsWith('Bearer ')) {
      const sessao = lerToken(autorizacao.slice(7));
      if (!sessao) throw new UnauthorizedException('Sessão expirada. Entre de novo.');
      const ctx = { escritorioId: sessao.e, usuarioId: sessao.u, ip: req.ip };
      if (!(await this.ativo(ctx))) throw new UnauthorizedException('Seu acesso foi desativado. Fale com o sócio administrador.');
      req.contexto = ctx;
      return true;
    }

    if (config.modoAuth === 'dev') {
      const escritorioId = req.header('x-escritorio-id');
      const usuarioId = req.header('x-usuario-id');
      if (escritorioId && usuarioId && UUID.test(escritorioId) && UUID.test(usuarioId)) {
        req.contexto = { escritorioId, usuarioId, ip: req.ip };
        return true;
      }
    }
    throw new UnauthorizedException('Entre com seu e-mail e senha.');
  }
}

export const Contexto = createParamDecorator((_dados: unknown, execucao: ExecutionContext) => {
  const req = execucao.switchToHttp().getRequest<RequisicaoComContexto>();
  if (!req.contexto) throw new UnauthorizedException();
  return req.contexto;
});

export const gestor = (papel: string | undefined) => papel === 'socio_admin' || papel === 'coordenador';

export function exigirGestor(papel: string | undefined) {
  if (!gestor(papel)) throw new ForbiddenException('Somente sócio ou coordenação pode fazer isso.');
}
