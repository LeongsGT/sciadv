import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, Body, Controller, Get, HttpCode, HttpException, HttpStatus, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { lerArquivo, modoAbertura } from '../arquivos.js';
import { BancoService } from '../banco/banco.service.js';
import { EstadoService } from '../estado.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { inteiro } from '../validacao.js';

// Endereço de quem pede: o que a web repassa (x-sciadv-ip) ou o da conexão.
const ipDe = (req: Request) => (req.header('x-sciadv-ip') ?? req.ip ?? '').replace(/^::ffff:/, '');
const TOKEN = /^[A-Za-z0-9_-]{40,64}$/;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Portal do cliente (backlog 94). O advogado gera um link por cliente, com validade; o cliente abre
 * no celular e vê os próprios processos (andamentos, próximas audiências) e os documentos marcados
 * para ele. O token aparece só na hora de gerar; o banco guarda o hash.
 */
@Controller()
export class PortalController {
  constructor(private readonly banco: BancoService, private readonly estado: EstadoService) {}

  // --- Do lado do escritório ------------------------------------------------------------

  @Get('clientes/:id/portal')
  @UseGuards(ContextoGuard)
  async links(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select a.id, a.criado_em, a.expira_em, a.revogado_em, a.ultimo_acesso_em, a.acessos, u.nome criado_por,
              a.revogado_em is null and a.expira_em > now() valido
         from app.portal_acessos a join app.usuarios u on u.id = a.criado_por
        where a.pessoa_id = $1 order by a.criado_em desc`, [id])).rows);
  }

  @Post('clientes/:id/portal')
  @UseGuards(ContextoGuard)
  async gerar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const dias = b.validadeDias ? inteiro(b.validadeDias, 'A validade (dias)', { min: 1, max: 365 }) : 90;
    const token = randomBytes(32).toString('base64url');
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query<{ eh_cliente: boolean }>('select eh_cliente from app.pessoas where id = $1', [id])).rows[0];
      if (!p) throw new NotFoundException('Cliente não encontrado.');
      if (!p.eh_cliente) throw new BadRequestException('O portal é para clientes do escritório.');
      const r = (await c.query<{ id: string; expira_em: string }>(
        `insert into app.portal_acessos (pessoa_id, token_hash, expira_em, criado_por)
         values ($1, $2, now() + make_interval(days => $3), app.usuario_atual()) returning id, expira_em`, [id, hash(token), dias])).rows[0]!;
      return { id: r.id, token, expiraEm: r.expira_em };
    });
  }

  @Post('portal-acessos/:id/revogar')
  @UseGuards(ContextoGuard)
  @HttpCode(200)
  async revogar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('update app.portal_acessos set revogado_em = coalesce(revogado_em, now()) where id = $1', [id]);
      if (!r.rowCount) throw new NotFoundException('Link não encontrado.');
      return { id };
    });
  }

  /** Marca (ou desmarca) o documento para o cliente ver no portal. */
  @Patch('documentos/:id/compartilhar')
  @UseGuards(ContextoGuard)
  async compartilhar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const sim = b.compartilhar === true || b.compartilhar === 'true' || b.compartilhar === 'on';
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('update app.documentos set compartilhar_cliente = $2 where id = $1 and excluido_em is null', [id, sim]);
      if (!r.rowCount) throw new NotFoundException('Documento não encontrado.');
      return { id, compartilhar: sim };
    });
  }

  // --- Do lado do cliente (sem login: vale o link) -------------------------------------------

  /**
   * Tentativas com link inválido (no banco): 60 em 10 minutos recusam por 10 minutos quem errou (pelo
   * endereço de origem). Antes a conta era uma só para todos: 60 erros de qualquer pessoa tiravam o
   * portal do ar para todos os clientes de todos os escritórios. Um teto geral alto segue valendo.
   */
  private async conferir(token: string, req: Request) {
    if (await this.estado.bloqueio(`portal:erros:${ipDe(req)}`) || await this.estado.bloqueio('portal:erros')) {
      throw new HttpException('Muitas tentativas. Tente de novo mais tarde.', HttpStatus.TOO_MANY_REQUESTS);
    }
    if (!TOKEN.test(token)) await this.recusar('Link inválido ou vencido. Peça um novo ao escritório.', req);
  }

  private async recusar(mensagem: string, req: Request): Promise<never> {
    await this.estado.falha(`portal:erros:${ipDe(req)}`, { limite: 60, janelaMs: 10 * 60_000, bloqueioMs: 10 * 60_000 });
    await this.estado.falha('portal:erros', { limite: 3000, janelaMs: 10 * 60_000, bloqueioMs: 5 * 60_000 });
    throw new NotFoundException(mensagem);
  }

  @Get('portal/:token')
  async dados(@Param('token') token: string, @Req() req: Request) {
    await this.conferir(token, req);
    const v = await this.banco.semEscritorio(async (c) => (await c.query<{ v: unknown }>('select portal.dados($1) v', [hash(token)])).rows[0]?.v);
    if (!v) return this.recusar('Link inválido ou vencido. Peça um novo ao escritório.', req);
    return v;
  }

  /** Logo do escritório no portal do cliente (backlog 455), quando o timbre está ativo no portal. */
  @Get('portal/:token/logo')
  async logo(@Param('token') token: string, @Req() req: Request, @Res() res: Response) {
    await this.conferir(token, req);
    const l = await this.banco.semEscritorio(async (c) => (await c.query<{ logo_storage_key: string; logo_mime: string }>(
      'select * from portal.logo($1)', [hash(token)])).rows[0]);
    if (!l) throw new NotFoundException('Logo não disponível.');
    const dados = await lerArquivo(l.logo_storage_key);
    res.setHeader('content-type', l.logo_mime || 'image/png');
    res.setHeader('cache-control', 'private, max-age=300');
    res.setHeader('x-content-type-options', 'nosniff');
    res.end(dados);
  }

  @Get('portal/:token/documentos/:id')
  async documento(@Param('token') token: string, @Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    await this.conferir(token, req);
    const d = await this.banco.semEscritorio(async (c) => (await c.query<{ storage_key: string; nome_arquivo: string; mime_type: string }>(
      'select * from portal.documento($1, $2)', [hash(token), id])).rows[0]);
    if (!d) return this.recusar('Documento não encontrado.', req);
    const dados = await lerArquivo(d.storage_key);
    res.setHeader('content-type', d.mime_type || 'application/octet-stream');
    res.setHeader('content-disposition', `${modoAbertura(d.mime_type)}; filename*=UTF-8''${encodeURIComponent(d.nome_arquivo)}`);
    res.setHeader('cache-control', 'private, no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.end(dados);
  }
  // --- Portal do cliente empresa (backlog 389, 390, 394 e 395) ----------------------------------

  /**
   * Os blocos que só o cliente empresa recebe: a carteira com o prazo combinado medido, as
   * demandas consultivas, o que espera autorização dele, o orçamento aprovado contra o realizado e
   * a contingência no padrão do balanço dele. O portal da pessoa física não muda.
   */
  @Get('portal/:token/empresa')
  async empresa(@Param('token') token: string, @Req() req: Request) {
    await this.conferir(token, req);
    const v = await this.banco.semEscritorio(async (c) => (await c.query<{ v: unknown }>(
      'select portal.empresa($1) v', [hash(token)])).rows[0]?.v);
    if (!v) return this.recusar('Link inválido ou vencido. Peça um novo ao escritório.', req);
    return v;
  }

  /** O cliente aprova ou recusa pelo portal; a decisão fica na trilha de auditoria. */
  @Post('portal/:token/aprovacoes/:id')
  @HttpCode(200)
  async decidirAprovacao(@Param('token') token: string, @Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    await this.conferir(token, req);
    const aprovar = b.aprovar === true || b.aprovar === 'true';
    const quem = typeof b.quem === 'string' ? b.quem.trim().slice(0, 160) : '';
    if (!quem) throw new BadRequestException('Informe o seu nome: é ele que fica registrado na autorização.');
    const r = await this.banco.semEscritorio(async (c) => (await c.query<{ v: { ok: boolean; erro?: string } }>(
      'select portal.decidir_aprovacao($1, $2, $3, $4, $5) v',
      [hash(token), id, aprovar, quem, typeof b.resposta === 'string' ? b.resposta.slice(0, 2000) : null])).rows[0]!.v);
    if (!r.ok) throw new BadRequestException(r.erro ?? 'Não deu para registrar.');
    return { ok: true, recado: aprovar ? 'Autorização registrada. O escritório já foi avisado.' : 'Recusa registrada. O escritório já foi avisado.' };
  }
}
