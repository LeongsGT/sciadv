import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, NotFoundException, Param, ParseUUIDPipe, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { lerArquivo } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { conferirSenha, gerarHashSenha } from '../auth/token.js';
import { BancoService } from '../banco/banco.service.js';
import { EstadoService } from '../estado.js';
import { inteiro, texto } from '../validacao.js';

const TOKEN = /^[A-Za-z0-9_-]{40,64}$/;
const hash = (valor: string) => createHash('sha256').update(valor).digest('hex');

/**
 * Acesso a documento avulso por link com prazo e senha (backlog 434), para mandar a quem não tem
 * conta no SciAdv. O token aparece só na criação (o banco guarda sha-256), a senha usa scrypt e
 * toda abertura fica registrada com IP, navegador e quem abriu.
 */
@Controller()
export class LinkDocumentoController {
  constructor(private readonly banco: BancoService, private readonly estado: EstadoService) {}

  // --- Do lado do escritório (com autenticação) ----------------------------------------------

  @Get('documentos/:id/links')
  @UseGuards(ContextoGuard)
  async listar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const links = (await c.query<{
        id: string; destinatario: string | null; exige_senha: boolean; expira_em: string;
        revogado_em: string | null; acessos: number; ultimo_acesso_em: string | null; criado_em: string; criado_por: string | null; valido: boolean;
      }>(
        `select l.id, l.destinatario, l.senha_hash is not null exige_senha, l.expira_em, l.revogado_em,
                l.acessos, l.ultimo_acesso_em, l.criado_em, u.nome criado_por,
                l.revogado_em is null and l.expira_em > now() valido
           from app.documento_links l
           left join app.usuarios u on u.id = l.criado_por
          where l.documento_id = $1
          order by l.criado_em desc limit 50`, [id])).rows;
      const acessos = links.length
        ? (await c.query<{ link_id: string; aberto_em: string; ip: string | null; quem: string | null; sucesso: boolean }>(
          `select link_id, aberto_em, host(ip) ip, quem, sucesso
             from app.documento_link_acessos
            where link_id = any($1::uuid[])
            order by aberto_em desc limit 100`, [links.map((l) => l.id)])).rows
        : [];
      return links.map((l) => ({ ...l, historico: acessos.filter((a) => a.link_id === l.id) }));
    });
  }

  @Post('documentos/:id/links')
  @UseGuards(ContextoGuard)
  async criar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const dias = b.validadeDias !== undefined && b.validadeDias !== ''
      ? inteiro(b.validadeDias, 'A validade (dias)', { min: 1, max: 90 })
      : 7;
    const destinatario = texto(b.destinatario, 'o destinatário', { obrigatorio: false, max: 200 });
    const senha = typeof b.senha === 'string' && b.senha.trim() ? b.senha.trim() : null;
    if (senha && senha.length < 4) throw new BadRequestException('A senha do link precisa ter pelo menos 4 caracteres.');
    const senhaHash = senha ? await gerarHashSenha(senha) : null;
    const token = randomBytes(32).toString('base64url');

    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.documentos where id = $1 and excluido_em is null', [id])).rowCount) {
        throw new NotFoundException('Documento não encontrado.');
      }
      const r = (await c.query<{ id: string; expira_em: string }>(
        `insert into app.documento_links (documento_id, token_hash, senha_hash, destinatario, expira_em)
         values ($1, $2, $3, $4, now() + make_interval(days => $5)) returning id, expira_em`,
        [id, hash(token), senhaHash, destinatario, dias])).rows[0]!;
      return { id: r.id, token, expiraEm: r.expira_em, exigeSenha: !!senhaHash };
    });
  }

  @Post('documento-links/:id/revogar')
  @UseGuards(ContextoGuard)
  @HttpCode(200)
  async revogar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('update app.documento_links set revogado_em = coalesce(revogado_em, now()) where id = $1', [id]);
      if (!r.rowCount) throw new NotFoundException('Link não encontrado.');
      return { id, revogado: true };
    });
  }

  // --- Página aberta (sem login: vale o link e a senha opcional) -----------------------------

  private async conferirToken(token: string) {
    if (await this.estado.bloqueio('doclink:erros')) {
      throw new HttpException('Muitas tentativas. Tente de novo mais tarde.', HttpStatus.TOO_MANY_REQUESTS);
    }
    if (!TOKEN.test(token)) await this.recusarToken('Link inválido ou vencido. Peça um novo ao escritório.');
  }

  private async recusarToken(mensagem: string): Promise<never> {
    await this.estado.falha('doclink:erros', { limite: 60, janelaMs: 10 * 60_000, bloqueioMs: 10 * 60_000 });
    throw new NotFoundException(mensagem);
  }

  private ipDe(req: Request): string | null {
    const bruto = (req.ip ?? req.socket?.remoteAddress ?? '').replace(/^::ffff:/, '').trim();
    return bruto && /^[0-9a-fA-F:.]+$/.test(bruto) ? bruto : null;
  }

  @Get('doc-link/:token')
  async info(@Param('token') token: string) {
    await this.conferirToken(token);
    const v = await this.banco.semEscritorio(async (c) =>
      (await c.query<{ v: unknown }>('select portal.doc_link_info($1) v', [hash(token)])).rows[0]?.v);
    if (!v) return this.recusarToken('Link inválido ou vencido. Peça um novo ao escritório.');
    return v;
  }

  @Post('doc-link/:token/abrir')
  @HttpCode(200)
  async abrir(@Param('token') token: string, @Body() b: Record<string, unknown>, @Req() req: Request, @Res() res: Response) {
    await this.conferirToken(token);
    const alvo = await this.banco.semEscritorio(async (c) =>
      (await c.query<{ link_id: string; storage_key: string; nome_arquivo: string; mime_type: string; senha_hash: string | null }>(
        'select link_id, storage_key, nome_arquivo, mime_type, senha_hash from portal.doc_link_alvo($1)', [hash(token)])).rows[0]);
    if (!alvo) return this.recusarToken('Link inválido, revogado ou vencido. Peça um novo ao escritório.');

    const ip = this.ipDe(req);
    const agente = String(req.headers['user-agent'] ?? '').slice(0, 400);
    const quem = typeof b.quem === 'string' && b.quem.trim() ? b.quem.trim().slice(0, 200) : null;

    if (alvo.senha_hash) {
      const chaveBloqueio = `doclink:senha:${alvo.link_id}`;
      if (await this.estado.bloqueio(chaveBloqueio)) {
        throw new HttpException('Muitas senhas incorretas. Tente novamente em alguns minutos.', HttpStatus.TOO_MANY_REQUESTS);
      }
      const senha = typeof b.senha === 'string' ? b.senha : '';
      const ok = await conferirSenha(senha, alvo.senha_hash);
      if (!ok) {
        await this.estado.falha(chaveBloqueio, { limite: 10, janelaMs: 15 * 60_000, bloqueioMs: 15 * 60_000 });
        await this.banco.semEscritorio((c) => c.query('select portal.doc_link_registrar($1, $2::inet, $3, $4, false)', [alvo.link_id, ip, agente, quem]));
        throw new ForbiddenException('Senha incorreta. Confira a senha enviada pelo escritório.');
      }
    }

    await this.banco.semEscritorio((c) => c.query('select portal.doc_link_registrar($1, $2::inet, $3, $4, true)', [alvo.link_id, ip, agente, quem]));
    const dados = await lerArquivo(alvo.storage_key);
    res.setHeader('content-type', alvo.mime_type || 'application/octet-stream');
    res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(alvo.nome_arquivo)}`);
    res.setHeader('cache-control', 'private, no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.end(dados);
  }
}
