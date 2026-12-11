import { Body, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, Post, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { BancoService } from '../banco/banco.service.js';
import { decifrar } from '../cifra.js';
import { EstadoService } from '../estado.js';
import { conferirCodigo } from '../seguranca/totp.js';
import { ehCodigoRecuperacao, hashCodigo } from '../seguranca/seguranca3.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, motivoRecusaExterno, pedidoExterno } from './contexto.js';
import { abrirSessao } from './sessoes.js';
import { conferirLogin, opcoesLogin } from '../seguranca/passkeys.js';
import { conferirSenha } from './token.js';
import { TERMOS_VERSAO } from '../infra/implantacao.js';

interface LinhaLogin {
  usuario_id: string;
  escritorio_id: string;
  papel: string;
  ativo: boolean;
  senha_hash: string | null;
  totp_ativo: boolean;
  totp_segredo: string | null;
  bloqueado_ate: Date | null;
  passkeys: number;
}

export const PERMISSOES = ['financeiro', 'dar_baixa', 'triar_intimacoes', 'excluir', 'sigilo', 'auditoria', 'relatorios'] as const;

@Controller('auth')
export class AuthController {
  constructor(private readonly banco: BancoService, private readonly estado: EstadoService) {}

  /**
   * Login por e-mail e senha e, se a pessoa ligou os dois fatores, o código do aplicativo autenticador.
   * Sem o código, responde { precisaCodigo: true } e a tela pede o código. Devolve o token de sessão.
   * Limite por e-mail (guardado no banco): 5 senhas ou códigos errados em 15 minutos bloqueiam
   * aquele e-mail por 5 minutos.
   */
  @Post('entrar')
  @HttpCode(200)
  async entrar(@Body() corpo: { email?: string; senha?: string; codigo?: string; assercao?: unknown; origem?: unknown }, @Req() req: Request) {
    const email = corpo.email?.trim();
    const senha = corpo.senha ?? '';
    const chave = (email ?? '').toLowerCase();
    const bloqueado = chave ? await this.estado.bloqueio(`login:${chave}`) : 0;
    if (bloqueado) {
      throw new HttpException(`Muitas tentativas com este e-mail. Tente de novo em ${bloqueado} minuto(s).`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const recusar = async (mensagem = 'E-mail ou senha incorretos.'): Promise<never> => {
      if (chave) await this.estado.falha(`login:${chave}`, { limite: 5, janelaMs: 15 * 60_000, bloqueioMs: 5 * 60_000 });
      throw new UnauthorizedException(mensagem);
    };
    if (!email || !senha) return recusar();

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
    const segundoFator = linha.totp_ativo || linha.passkeys > 0;
    if (pedidoExterno(req)) await this.conferirExterno(linha.escritorio_id, linha.usuario_id, segundoFator);
    if (segundoFator) {
      // Chave de segurança (passkey) ou código do aplicativo autenticador, o que a pessoa tiver.
      if (corpo.codigo?.trim() && ehCodigoRecuperacao(corpo.codigo)) {
        // Código de recuperação (backlog 278): uso único; os sócios são avisados.
        const restantes = await this.banco.comEscritorio(ctx, async (c) => {
          const n = (await c.query<{ n: number }>('select auth.usar_codigo_recuperacao($1) n', [hashCodigo(corpo.codigo!)])).rows[0]!.n;
          if (n < 0) return n;
          await c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)', ['codigo_recuperacao_usado', { restantes: n }]);
          await c.query(
            `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
             select app.tenant_atual(), u.id, 'critico', 'codigo_recuperacao', left((select nome from app.usuarios where id = app.usuario_atual()) || ' entrou com um código de recuperação', 200),
                    'Se não foi a própria pessoa, encerre as sessões dela e troque a senha. Restam ' || $1 || ' código(s).', 'recuperacao:' || app.usuario_atual() || ':' || now()
               from app.usuarios u where u.ativo and (u.papel = 'socio_admin' or u.id = app.usuario_atual()) on conflict do nothing`, [n]);
          return n;
        });
        if (restantes < 0) {
          await evento('login_2fa_recusado');
          return recusar('Código de recuperação incorreto ou já usado.');
        }
      } else if (corpo.codigo?.trim() && linha.totp_ativo) {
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
      } else if (corpo.assercao && linha.passkeys > 0) {
        try {
          await conferirLogin(this.banco, this.estado, linha.usuario_id, corpo.assercao);
        } catch (erro) {
          await evento('login_2fa_recusado');
          return recusar((erro as Error).message);
        }
      } else {
        const passkey = linha.passkeys > 0 ? await opcoesLogin(this.banco, this.estado, linha.usuario_id, corpo.origem) : null;
        if (!linha.totp_ativo && !passkey) {
          throw new UnauthorizedException('Sua conta usa chave de segurança, que só funciona pelo app do SciAdv, por localhost ou pelo domínio do escritório com https. Entre por um deles, ou peça ao sócio para remover a chave.');
        }
        return { precisaCodigo: true, codigo: linha.totp_ativo, passkey };
      }
    }

    await this.banco.comEscritorio(ctx, async (c) => {
      await c.query('update app.usuarios set ultimo_acesso_em = now() where id = app.usuario_atual()');
      await c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)', ['login', pedidoExterno(req) ? { externo: true } : null]);
    });
    await this.estado.apagar(`login:${chave}`);
    return { token: await abrirSessao(this.banco, req, linha.usuario_id, linha.escritorio_id, 'senha') };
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
        `select u.id, u.nome, u.email, u.papel, u.whatsapp, e.nome escritorio, e.modo_juridico_interno "juridicoInterno",
                array(select p from unnest($1::text[]) p where app.pode(p)) permissoes,
                s.totp_ativo "totpAtivo", s.senha_vencida "senhaVencida", s.precisa_2fa "precisa2fa",
                s.inatividade_minutos "inatividadeMinutos", s.passkeys, s.somente_leitura "somenteLeitura", s.acesso_ate "acessoAte",
                exists (select 1 from app.preferencias_usuario pu where pu.usuario_id = u.id and pu.tour_concluido_em is not null) "tourConcluido",
                not exists (select 1 from app.termos_aceites ta where ta.usuario_id = u.id and ta.versao = $2) "termosPendentes"
           from app.usuarios u join app.escritorios e on e.id = u.escritorio_id
           cross join auth.minha_seguranca() s
          where u.id = app.usuario_atual() and u.ativo`, [PERMISSOES, TERMOS_VERSAO]);
      if (!rows[0]) throw new UnauthorizedException('Usuário não encontrado ou desativado.');
      return rows[0];
    });
  }
}
