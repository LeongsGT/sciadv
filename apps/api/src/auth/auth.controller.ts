import { Body, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, Post, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { BancoService } from '../banco/banco.service.js';
import { decifrar } from '../cifra.js';
import { conferirCodigo } from '../seguranca/totp.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, motivoRecusaExterno, pedidoExterno } from './contexto.js';
import { conferirSenha, emitirToken } from './token.js';

interface LinhaLogin {
  usuario_id: string;
  escritorio_id: string;
  papel: string;
  ativo: boolean;
  senha_hash: string | null;
  totp_ativo: boolean;
  totp_segredo: string | null;
  bloqueado_ate: Date | null;
}

export const PERMISSOES = ['financeiro', 'dar_baixa', 'triar_intimacoes', 'excluir', 'sigilo', 'auditoria', 'relatorios'] as const;

@Controller('auth')
export class AuthController {
  constructor(private readonly banco: BancoService) {}

  /**
   * Limite de tentativas por e-mail (a interface fica na rede do escritório no modo servidor):
   * 5 senhas (ou códigos de verificação) errados em 15 minutos bloqueiam aquele e-mail por 5 minutos.
   */
  private readonly falhas = new Map<string, { n: number; desde: number; ate: number }>();

  /**
   * Login por e-mail e senha e, se a pessoa ligou os dois fatores, o código do aplicativo autenticador.
   * Sem o código, responde { precisaCodigo: true } e a tela pede o código. Devolve o token de sessão.
   */
  @Post('entrar')
  @HttpCode(200)
  async entrar(@Body() corpo: { email?: string; senha?: string; codigo?: string }, @Req() req: Request) {
    const email = corpo.email?.trim();
    const senha = corpo.senha ?? '';
    const chave = (email ?? '').toLowerCase();
    const agora = Date.now();
    const registro = this.falhas.get(chave);
    if (registro && registro.ate > agora) {
      const min = Math.ceil((registro.ate - agora) / 60_000);
      throw new HttpException(`Muitas tentativas com este e-mail. Tente de novo em ${min} minuto(s).`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const recusar = (mensagem = 'E-mail ou senha incorretos.'): never => {
      const r = registro && agora - registro.desde < 15 * 60_000 ? registro : { n: 0, desde: agora, ate: 0 };
      r.n++;
      if (r.n >= 5) { r.ate = agora + 5 * 60_000; r.n = 0; r.desde = agora; }
      if (chave) this.falhas.set(chave, r);
      throw new UnauthorizedException(mensagem);
    };
    if (!email || !senha) recusar();

    const linha = await this.banco.semEscritorio(async (c) =>
      (await c.query<LinhaLogin>('select * from auth.dados_login($1)', [email])).rows[0],
    );
    if (!linha || !linha.ativo) return recusar();
    if (linha.bloqueado_ate && linha.bloqueado_ate > new Date()) {
      throw new UnauthorizedException('Acesso bloqueado temporariamente. Tente de novo em alguns minutos.');
    }
    const evento = (acao: string) => this.banco.semEscritorio((c) =>
      c.query('select audit.evento($1, $2, $3)', [linha.escritorio_id, linha.usuario_id, acao])).catch(() => null);
    if (!(await conferirSenha(senha, linha.senha_hash))) {
      await evento('login_recusado');
      return recusar();
    }

    const ctx: ContextoRequisicao = { escritorioId: linha.escritorio_id, usuarioId: linha.usuario_id, ip: req.ip };
    if (pedidoExterno(req)) await this.conferirExterno(linha.escritorio_id, linha.usuario_id, linha.totp_ativo);
    if (linha.totp_ativo) {
      if (!corpo.codigo?.trim()) return { precisaCodigo: true };
      let segredo: string;
      try {
        segredo = decifrar(linha.totp_segredo!, 'totp');
      } catch {
        throw new UnauthorizedException('Não foi possível conferir o código de verificação. Peça ao sócio administrador para desligar os dois fatores da sua conta.');
      }
      const passo = conferirCodigo(segredo, corpo.codigo);
      const valido = passo !== null && await this.banco.comEscritorio(ctx, async (c) =>
        (await c.query<{ ok: boolean }>('select auth.totp_usar_passo($1) ok', [passo])).rows[0]!.ok);
      if (!valido) {
        await evento('login_2fa_recusado');
        return recusar('Código de verificação incorreto ou já usado. Confira o aplicativo autenticador.');
      }
    }

    await this.banco.comEscritorio(ctx, async (c) => {
      await c.query('update app.usuarios set ultimo_acesso_em = now() where id = app.usuario_atual()');
      await c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)', ['login', pedidoExterno(req) ? { externo: true } : null]);
    });
    this.falhas.delete(chave);
    return { token: emitirToken(linha.usuario_id, linha.escritorio_id) };
  }

  /** Entrada de fora do escritório: segue a política (desligado, só com 2FA ou liberado). */
  async conferirExterno(escritorioId: string, usuarioId: string, totpAtivo: boolean) {
    const acesso = await this.banco.semEscritorio(async (c) =>
      (await c.query<{ a: string }>('select auth.acesso_externo($1) a', [escritorioId])).rows[0]?.a ?? 'bloqueado');
    const motivo = motivoRecusaExterno(acesso, totpAtivo);
    if (motivo) {
      await this.banco.semEscritorio((c) => c.query('select audit.evento($1, $2, $3)', [escritorioId, usuarioId, 'acesso_externo_recusado'])).catch(() => null);
      throw new ForbiddenException(motivo);
    }
  }

  /** Quem está logado, o que pode fazer e o que a política do escritório pede dela. */
  @Get('eu')
  @UseGuards(ContextoGuard)
  async eu(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const { rows } = await c.query(
        `select u.id, u.nome, u.email, u.papel, e.nome escritorio,
                array(select p from unnest($1::text[]) p where app.pode(p)) permissoes,
                s.totp_ativo "totpAtivo", s.senha_vencida "senhaVencida", s.precisa_2fa "precisa2fa",
                s.inatividade_minutos "inatividadeMinutos",
                exists (select 1 from app.preferencias_usuario pu where pu.usuario_id = u.id and pu.tour_concluido_em is not null) "tourConcluido"
           from app.usuarios u join app.escritorios e on e.id = u.escritorio_id
           cross join auth.minha_seguranca() s
          where u.id = app.usuario_atual() and u.ativo`, [PERMISSOES]);
      if (!rows[0]) throw new UnauthorizedException('Usuário não encontrado ou desativado.');
      return rows[0];
    });
  }
}
