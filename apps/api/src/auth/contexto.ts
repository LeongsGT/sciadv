import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { config } from '../config.js';

export interface ContextoRequisicao {
  escritorioId: string;
  usuarioId: string;
  ip?: string;
}

type RequisicaoComContexto = Request & { contexto?: ContextoRequisicao };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Identifica escritório e usuário da requisição.
 *
 * PROVISÓRIO: em AUTH_MODE=dev, os ids vêm dos cabeçalhos x-escritorio-id e x-usuario-id.
 * A autenticação real (sessão com e-mail/senha, Google/Microsoft e 2FA, PRD RF-M1.3)
 * substitui este guard. Em qualquer outro modo, toda rota protegida responde 401.
 */
@Injectable()
export class ContextoGuard implements CanActivate {
  canActivate(execucao: ExecutionContext): boolean {
    const req = execucao.switchToHttp().getRequest<RequisicaoComContexto>();

    if (config.modoAuth !== 'dev') {
      throw new UnauthorizedException('Autenticação ainda não implementada');
    }

    const escritorioId = req.header('x-escritorio-id');
    const usuarioId = req.header('x-usuario-id');
    if (!escritorioId || !usuarioId || !UUID.test(escritorioId) || !UUID.test(usuarioId)) {
      throw new UnauthorizedException('Envie x-escritorio-id e x-usuario-id (uuid) no modo dev');
    }

    req.contexto = { escritorioId, usuarioId, ip: req.ip };
    return true;
  }
}

export const Contexto = createParamDecorator((_dados: unknown, execucao: ExecutionContext) => {
  const req = execucao.switchToHttp().getRequest<RequisicaoComContexto>();
  if (!req.contexto) throw new UnauthorizedException();
  return req.contexto;
});
