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
  /** Pedido feito de fora do escritório (marcado pela interface web: x-sciadv-externo). */
  externo?: boolean;
  /** Sessão (auth.sessoes) do token, quando há. */
  sessaoId?: string;
  /** Acesso somente leitura (backlog 140): só consulta. */
  somenteLeitura?: boolean;
}

/**
 * Escritas que quem tem acesso somente leitura ainda pode fazer: a própria conta (senha, 2FA,
 * chaves, sessões), dar ciência de avisos, preferências e o registro de erros da tela.
 */
const PERMITIDO_SO_LEITURA = /^\/(auth\/|seguranca\/(2fa|sessoes|passkeys)|alertas\/|notificacoes\/(preferencias|tour)$|push\/|diagnostico\/erro$)/;
export const permitidoSoLeitura = (metodo: string, caminho: string) =>
  ['GET', 'HEAD', 'OPTIONS'].includes(metodo) || PERMITIDO_SO_LEITURA.test(caminho);

/**
 * Política de acesso de fora do escritório (backlog 14). A API só escuta em 127.0.0.1: quem fala
 * com ela é a interface web, que marca o pedido como "de fora" pelo endereço usado.
 */
export function motivoRecusaExterno(acesso: string, totpAtivo: boolean): string | null {
  if (acesso === 'liberado') return null;
  if (acesso === 'com_2fa' && totpAtivo) return null;
  return acesso === 'com_2fa'
    ? 'Para entrar de fora do escritório, ligue a verificação em duas etapas (Minha segurança) num computador do escritório.'
    : 'O acesso de fora do escritório está desligado. Fale com o sócio administrador.';
}
export const pedidoExterno = (req: Request) => req.header('x-sciadv-externo') === '1';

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
const ativos = new Map<string, { ativo: boolean; desde: number; ate: number; acesso: string; totp: boolean; somenteLeitura: boolean; acessoAte: string | null }>();
const sessoesAbertas = new Map<string, { aberta: boolean; ate: number }>();
export const esquecerSessao = (usuarioId: string) => ativos.delete(usuarioId);
/** Uma sessão foi encerrada: vale já no próximo pedido (neste processo da API). */
export const esquecerSessaoId = (sessaoId: string) => sessoesAbertas.delete(sessaoId);
/** Política do escritório mudou: todo mundo é conferido de novo no próximo pedido. */
export const esquecerTodas = () => { ativos.clear(); sessoesAbertas.clear(); };

@Injectable()
export class ContextoGuard implements CanActivate {
  constructor(private readonly banco: BancoService) {}

  /** Ativo e com sessão emitida depois do último "encerrar sessões" (ou troca de senha). */
  private async valida(ctx: ContextoRequisicao, emitidaEm: number): Promise<'ok' | 'inativo' | 'encerrada' | string> {
    let cache = ativos.get(ctx.usuarioId);
    if (!cache || cache.ate <= Date.now()) {
      const r = await this.banco.comEscritorio(ctx, async (c) =>
        (await c.query<{ ativo: boolean; sessoes_desde: Date | null; totp_ativo: boolean; acesso: string; somente_leitura: boolean; acesso_ate: string | null }>(
          `select s.ativo, s.sessoes_desde, s.totp_ativo or s.passkeys > 0 totp_ativo, s.somente_leitura, s.acesso_ate,
                  auth.acesso_externo(app.tenant_atual()) acesso from auth.minha_seguranca() s`)).rows[0]);
      cache = {
        ativo: r?.ativo ?? false, desde: r?.sessoes_desde?.getTime() ?? 0, ate: Date.now() + ATIVOS_MS, acesso: r?.acesso ?? 'bloqueado',
        totp: r?.totp_ativo ?? false, somenteLeitura: r?.somente_leitura ?? false, acessoAte: r?.acesso_ate ?? null,
      };
      ativos.set(ctx.usuarioId, cache);
    }
    if (!cache.ativo) return cache.acessoAte && cache.acessoAte < new Date().toISOString().slice(0, 10) ? `Seu acesso temporário terminou em ${cache.acessoAte.split('-').reverse().join('/')}. Fale com o sócio administrador.` : 'inativo';
    if (emitidaEm < cache.desde) return 'encerrada';
    ctx.somenteLeitura = cache.somenteLeitura;
    if (ctx.sessaoId) {
      let s = sessoesAbertas.get(ctx.sessaoId);
      if (!s || s.ate <= Date.now()) {
        const aberta = await this.banco.semEscritorio(async (c) => (await c.query<{ ok: boolean }>('select auth.sessao_conferir($1) ok', [ctx.sessaoId])).rows[0]?.ok ?? false);
        s = { aberta, ate: Date.now() + ATIVOS_MS };
        sessoesAbertas.set(ctx.sessaoId, s);
      }
      if (!s.aberta) return 'encerrada';
    }
    return ctx.externo ? motivoRecusaExterno(cache.acesso, cache.totp) ?? 'ok' : 'ok';
  }

  async canActivate(execucao: ExecutionContext): Promise<boolean> {
    const req = execucao.switchToHttp().getRequest<RequisicaoComContexto>();

    const autorizacao = req.header('authorization');
    if (autorizacao?.startsWith('Bearer ')) {
      const sessao = lerToken(autorizacao.slice(7));
      if (!sessao) throw new UnauthorizedException('Sessão expirada. Entre de novo.');
      const ctx: ContextoRequisicao = { escritorioId: sessao.e, usuarioId: sessao.u, ip: req.ip, externo: pedidoExterno(req), sessaoId: sessao.s };
      const estado = await this.valida(ctx, sessao.i ?? 0);
      if (estado === 'inativo') throw new UnauthorizedException('Seu acesso foi desativado. Fale com o sócio administrador.');
      if (estado === 'encerrada') throw new UnauthorizedException('Sua sessão foi encerrada. Entre de novo.');
      if (estado !== 'ok') throw new UnauthorizedException(estado);
      if (ctx.somenteLeitura && !permitidoSoLeitura(req.method, req.path)) {
        await this.banco.semEscritorio((c) => c.query('select audit.evento($1, $2, $3, $4)',
          [ctx.escritorioId, ctx.usuarioId, 'somente_leitura_recusado', JSON.stringify({ metodo: req.method, caminho: req.path.slice(0, 200) })])).catch(() => undefined);
        throw new ForbiddenException('Seu acesso é somente leitura: dá para consultar, mas não para mudar nada.');
      }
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
