import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, Post, Put, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { BancoService } from '../banco/banco.service.js';
import { EstadoService } from '../estado.js';
import { cifrar, decifrar } from '../cifra.js';
import { conferirCodigo } from '../seguranca/totp.js';
import { texto } from '../validacao.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, motivoRecusaExterno, pedidoExterno } from './contexto.js';
import { descobrir, emailDaConta, emitirPasse, ErroOidc, lerPasse, novoPedido, trocarCodigo, urlAutorizacao, urlDescoberta, type Provedor } from './oidc.js';
import { abrirSessao } from './sessoes.js';
import { conferirLogin, opcoesLogin } from '../seguranca/passkeys.js';

const PROVEDORES = ['google', 'microsoft'] as const;
const PRAZO_MS = 10 * 60 * 1000;
const NOME = { google: 'Google', microsoft: 'Microsoft' } as const;

type Pendente = { escritorioId: string; provedor: Provedor; verificador: string; nonce: string; redirectUri: string };
type LinhaLogin = { usuario_id: string; escritorio_id: string; ativo: boolean; totp_ativo: boolean; totp_segredo: string | null; bloqueado_ate: Date | null; passkeys: number };

const amigavel = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof ErroOidc) throw new BadRequestException(erro.message);
    throw erro;
  }
};

/**
 * Login com Google ou Microsoft (backlog 21). A conta precisa ter o mesmo e-mail de uma pessoa
 * ativa do escritório; quem ligou a verificação em duas etapas digita o código depois.
 */
@Controller()
export class LoginExternoController {
  /** Logins em andamento (state → dados) ficam 10 minutos no banco (EstadoService). */
  constructor(private readonly banco: BancoService, private readonly estado: EstadoService) {}

  private async config(escritorioId: string, provedor: Provedor) {
    const r = (await this.banco.semEscritorio(async (c) => (await c.query<{ client_id: string | null; segredo_cifrado: string | null; tenant: string }>(
      'select * from auth.config_login_externo($1, $2)', [escritorioId, provedor])).rows[0]));
    if (!r?.client_id || !r.segredo_cifrado) throw new BadRequestException(`O login com ${NOME[provedor]} não está configurado neste escritório.`);
    return { clientId: r.client_id, segredo: decifrar(r.segredo_cifrado, 'oidc'), tenant: r.tenant };
  }

  @Get('auth/externo/provedores')
  async provedores() {
    return this.banco.semEscritorio(async (c) => (await c.query('select escritorio_id, escritorio, provedor from auth.provedores_login()')).rows);
  }

  @Post('auth/externo/inicio')
  @HttpCode(200)
  async inicio(@Body() b: Record<string, unknown>) {
    const provedor = PROVEDORES.find((p) => p === b.provedor);
    if (!provedor) throw new BadRequestException('Escolha Google ou Microsoft.');
    const escritorioId = typeof b.escritorioId === 'string' ? b.escritorioId : '';
    const redirectUri = typeof b.redirectUri === 'string' ? b.redirectUri : '';
    if (!/^https?:\/\/[^\s/]+\/entrar\/externo\/retorno$/.test(redirectUri)) throw new BadRequestException('Endereço de retorno inválido.');
    if (!/^[0-9a-f-]{36}$/i.test(escritorioId)) throw new BadRequestException('Escritório inválido.');
    const cfg = await this.config(escritorioId, provedor);
    const d = await amigavel(() => descobrir(urlDescoberta(provedor, cfg.tenant)));
    const p = novoPedido();
    await this.estado.guardar(`oidc:${p.state}`, { escritorioId, provedor, verificador: p.verificador, nonce: p.nonce, redirectUri } satisfies Pendente, PRAZO_MS);
    return { url: urlAutorizacao(d, { clientId: cfg.clientId, redirectUri, state: p.state, nonce: p.nonce, desafio: p.desafio }) };
  }

  /** Volta do provedor: confere a conta e entra (ou pede o código de verificação). */
  @Post('auth/externo/retorno')
  @HttpCode(200)
  async retorno(@Body() b: Record<string, unknown>, @Req() req: Request) {
    const state = typeof b.state === 'string' ? b.state : '';
    const pendente = state ? await this.estado.tomar<Pendente>(`oidc:${state}`) : null;
    if (!pendente) throw new BadRequestException('O login demorou demais ou já foi usado. Comece de novo.');
    if (typeof b.code !== 'string' || !b.code) throw new BadRequestException('O provedor não devolveu o código de acesso.');
    const cfg = await this.config(pendente.escritorioId, pendente.provedor);
    const email = await amigavel(async () => {
      const d = await descobrir(urlDescoberta(pendente.provedor, cfg.tenant));
      const dec = await trocarCodigo(d, { clientId: cfg.clientId, segredo: cfg.segredo, redirectUri: pendente.redirectUri, codigo: b.code as string, verificador: pendente.verificador, nonce: pendente.nonce });
      return emailDaConta(pendente.provedor, dec);
    });
    const linha = await this.banco.semEscritorio(async (c) => (await c.query<LinhaLogin>('select * from auth.dados_login($1)', [email])).rows[0]);
    if (!linha || !linha.ativo || linha.escritorio_id !== pendente.escritorioId) {
      throw new UnauthorizedException(`A conta ${email} não é de nenhuma pessoa ativa deste escritório. Peça ao sócio administrador para cadastrar este e-mail.`);
    }
    if (linha.bloqueado_ate && linha.bloqueado_ate > new Date()) throw new UnauthorizedException('Acesso bloqueado temporariamente. Tente de novo em alguns minutos.');
    await this.conferirExterno(req, linha);
    if (linha.totp_ativo || linha.passkeys > 0) {
      // A chave de segurança pede o desafio depois (auth/externo/chave), com o endereço do navegador.
      return { precisaCodigo: true, codigo: linha.totp_ativo, chave: linha.passkeys > 0, passe: emitirPasse(linha.usuario_id, linha.escritorio_id, pendente.provedor) };
    }
    return { token: await this.entrou(req, linha, pendente.provedor) };
  }

  /** Código de verificação em duas etapas depois do Google/Microsoft. */
  @Post('auth/externo/codigo')
  @HttpCode(200)
  async codigo(@Body() b: Record<string, unknown>, @Req() req: Request) {
    const passe = lerPasse(typeof b.passe === 'string' ? b.passe : '');
    if (!passe) throw new UnauthorizedException('O login demorou demais. Comece de novo.');
    const linha = await this.porId(passe.u, passe.e);
    if (!linha || !linha.ativo || (!linha.totp_ativo && !linha.passkeys)) throw new UnauthorizedException('Comece o login de novo.');
    await this.conferirExterno(req, linha);
    if (b.assercao && linha.passkeys > 0) {
      try {
        await conferirLogin(this.banco, this.estado, linha.usuario_id, b.assercao);
      } catch (erro) {
        await this.banco.semEscritorio((c) => c.query('select audit.evento($1, $2, $3)', [linha.escritorio_id, linha.usuario_id, 'login_2fa_recusado'])).catch(() => null);
        throw erro;
      }
      return { token: await this.entrou(req, linha, passe.p) };
    }
    if (!linha.totp_ativo) throw new UnauthorizedException('Confirme com a sua chave de segurança.');
    // Mesmo limite do login com senha: sem ele, quem tem a conta Google/Microsoft podia gerar passes
    // novos e tentar códigos sem parar.
    const chaveTentativas = `login2fa:${linha.usuario_id}`;
    const bloqueado = await this.estado.bloqueio(chaveTentativas);
    if (bloqueado) throw new HttpException(`Muitas tentativas de código. Tente de novo em ${bloqueado} minuto(s).`, HttpStatus.TOO_MANY_REQUESTS);
    let segredo: string;
    try {
      segredo = decifrar(linha.totp_segredo!, 'totp');
    } catch {
      throw new UnauthorizedException('Não foi possível conferir o código de verificação. Peça ao sócio administrador para desligar os dois fatores da sua conta.');
    }
    const passo = conferirCodigo(segredo, String(b.codigo ?? ''));
    const ctx: ContextoRequisicao = { escritorioId: linha.escritorio_id, usuarioId: linha.usuario_id, ip: req.ip };
    const valido = passo !== null && await this.banco.comEscritorio(ctx, async (c) =>
      (await c.query<{ ok: boolean }>('select auth.totp_usar_passo($1) ok', [passo])).rows[0]!.ok);
    if (!valido) {
      await this.estado.falha(chaveTentativas, { limite: 5, janelaMs: 15 * 60_000, bloqueioMs: 5 * 60_000 });
      await this.banco.semEscritorio((c) => c.query('select audit.evento($1, $2, $3)', [linha.escritorio_id, linha.usuario_id, 'login_2fa_recusado'])).catch(() => null);
      throw new UnauthorizedException('Código de verificação incorreto ou já usado. Confira o aplicativo autenticador.');
    }
    return { token: await this.entrou(req, linha, passe.p) };
  }

  /** Desafio da chave de segurança na etapa de confirmação depois do Google/Microsoft. */
  @Post('auth/externo/chave')
  @HttpCode(200)
  async chave(@Body() b: Record<string, unknown>) {
    const passe = lerPasse(typeof b.passe === 'string' ? b.passe : '');
    if (!passe) throw new UnauthorizedException('O login demorou demais. Comece de novo.');
    const opcoes = await opcoesLogin(this.banco, this.estado, passe.u, b.origem);
    if (!opcoes) throw new BadRequestException('Não há chave de segurança cadastrada, ou este endereço não permite usá-la.');
    return opcoes;
  }

  /** dados_login é por e-mail; o passe guarda o id. */
  private async porId(usuarioId: string, escritorioId: string): Promise<LinhaLogin | undefined> {
    const ctx: ContextoRequisicao = { escritorioId, usuarioId };
    const email = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ email: string }>('select email from app.usuarios where id = $1', [usuarioId])).rows[0]?.email);
    if (!email) return undefined;
    return this.banco.semEscritorio(async (c) => (await c.query<LinhaLogin>('select * from auth.dados_login($1)', [email])).rows[0]);
  }

  private async conferirExterno(req: Request, linha: LinhaLogin) {
    if (!pedidoExterno(req)) return;
    const acesso = await this.banco.semEscritorio(async (c) => (await c.query<{ a: string }>('select auth.acesso_externo($1) a', [linha.escritorio_id])).rows[0]?.a ?? 'bloqueado');
    const motivo = motivoRecusaExterno(acesso, linha.totp_ativo || linha.passkeys > 0);
    if (motivo) {
      await this.banco.semEscritorio((c) => c.query('select audit.evento($1, $2, $3)', [linha.escritorio_id, linha.usuario_id, 'acesso_externo_recusado'])).catch(() => null);
      throw new ForbiddenException(motivo);
    }
  }

  private async entrou(req: Request, linha: LinhaLogin, provedor: Provedor) {
    const ctx: ContextoRequisicao = { escritorioId: linha.escritorio_id, usuarioId: linha.usuario_id, ip: req.ip };
    await this.banco.comEscritorio(ctx, async (c) => {
      await c.query('update app.usuarios set ultimo_acesso_em = now() where id = app.usuario_atual()');
      await c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)',
        ['login', { provedor, ...(pedidoExterno(req) ? { externo: true } : {}) }]);
    });
    return abrirSessao(this.banco, req, linha.usuario_id, linha.escritorio_id, provedor);
  }

  // --- Configuração (sócio administrador) ------------------------------------------

  @Get('seguranca/login-externo')
  @UseGuards(ContextoGuard)
  async verConfig(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query<{ google_client_id: string | null; google_segredo_cifrado: string | null; microsoft_client_id: string | null; microsoft_segredo_cifrado: string | null; microsoft_tenant: string }>(
        'select * from app.login_externo')).rows[0];
      return {
        googleClientId: r?.google_client_id ?? null, google: !!(r?.google_client_id && r.google_segredo_cifrado),
        microsoftClientId: r?.microsoft_client_id ?? null, microsoft: !!(r?.microsoft_client_id && r.microsoft_segredo_cifrado),
        microsoftTenant: r?.microsoft_tenant ?? 'organizations',
      };
    });
  }

  @Put('seguranca/login-externo')
  @UseGuards(ContextoGuard)
  async salvarConfig(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const valor = (v: unknown, campo: string) => texto(v, campo, { obrigatorio: false, max: 300 });
    const googleId = valor(b.googleClientId, 'o ID do cliente do Google');
    const googleSegredo = valor(b.googleSegredo, 'o segredo do Google');
    const msId = valor(b.microsoftClientId, 'o ID do aplicativo da Microsoft');
    const msSegredo = valor(b.microsoftSegredo, 'o segredo da Microsoft');
    const tenant = valor(b.microsoftTenant, 'o locatário da Microsoft') ?? 'organizations';
    if (!/^[A-Za-z0-9.-]{3,100}$/.test(tenant)) throw new BadRequestException('Locatário da Microsoft inválido (use o ID do locatário, o domínio ou "organizations").');
    if (googleId && !/\.apps\.googleusercontent\.com$/.test(googleId)) throw new BadRequestException('O ID do cliente do Google termina em ".apps.googleusercontent.com".');
    if (msId && !/^[0-9a-f-]{36}$/i.test(msId)) throw new BadRequestException('O ID do aplicativo da Microsoft é um código como 00000000-0000-0000-0000-000000000000.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel;
      if (papel !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador configura o login com Google ou Microsoft.');
      await c.query(
        `insert into app.login_externo (google_client_id, google_segredo_cifrado, microsoft_client_id, microsoft_segredo_cifrado, microsoft_tenant)
         values ($1, $2, $3, $4, $5)
         on conflict (escritorio_id) do update set
           google_client_id = excluded.google_client_id,
           google_segredo_cifrado = case when excluded.google_client_id is null then null else coalesce(excluded.google_segredo_cifrado, app.login_externo.google_segredo_cifrado) end,
           microsoft_client_id = excluded.microsoft_client_id,
           microsoft_segredo_cifrado = case when excluded.microsoft_client_id is null then null else coalesce(excluded.microsoft_segredo_cifrado, app.login_externo.microsoft_segredo_cifrado) end,
           microsoft_tenant = excluded.microsoft_tenant, atualizado_em = now()`,
        [googleId, googleSegredo ? cifrar(googleSegredo, 'oidc') : null, msId, msSegredo ? cifrar(msSegredo, 'oidc') : null, tenant]);
      return { ok: true };
    });
  }
}
