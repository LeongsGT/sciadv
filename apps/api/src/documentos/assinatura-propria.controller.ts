import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, Body, Controller, Get, HttpCode, HttpException, HttpStatus, NotFoundException, Param, ParseUUIDPipe, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { lerArquivo } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { EstadoService } from '../estado.js';
import { inteiro, texto } from '../validacao.js';
import { gerarCodigoValidacao, gerarFolhaAssinaturasPdf, normalizarCodigoValidacao, normalizarDocumento, normalizarSha256 } from './assinatura-propria.js';
import { salvarDocumento } from './salvar.js';

const TOKEN = /^[A-Za-z0-9_-]{40,64}$/;
const hash = (valor: string) => createHash('sha256').update(valor).digest('hex');

/**
 * Assinatura eletrônica própria do SciAdv e validação pública (backlog 420).
 * Um link único por signatário (o token aparece só na criação; o banco guarda o sha-256).
 * Ao assinar, grava IP, agente, data e sha-256 do PDF naquele momento. Quando todos assinam,
 * gera o PDF final com a folha de assinaturas e o código público XXXX-XXXX-XXXX.
 */
@Controller()
export class AssinaturaPropriaController {
  constructor(private readonly banco: BancoService, private readonly estado: EstadoService) {}

  // --- Do lado do escritório (com autenticação) ----------------------------------------------

  @Post('documentos/:id/assinatura/sciadv')
  @UseGuards(ContextoGuard)
  async criar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const lista = Array.isArray(b.signatarios) ? (b.signatarios as Record<string, unknown>[]) : [];
    if (!lista.length || lista.length > 20) throw new BadRequestException('Informe de 1 a 20 signatários.');
    const dias = b.validadeDias !== undefined && b.validadeDias !== ''
      ? inteiro(b.validadeDias, 'A validade (dias)', { min: 1, max: 90 })
      : 15;
    const mostrarSignatarios = b.mostrarSignatarios !== false && b.mostrarSignatarios !== 'false';

    const pessoas = lista.map((s, idx) => {
      const nome = texto(s.nome, 'o nome do signatário', { max: 200 })!;
      if (nome.length < 3) throw new BadRequestException('Informe o nome completo de cada signatário (mínimo 3 caracteres).');
      const email = typeof s.email === 'string' && s.email.trim() ? s.email.trim().toLowerCase() : null;
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BadRequestException(`E-mail inválido: ${email}`);
      const telBruto = typeof s.telefone === 'string' ? s.telefone.trim() : '';
      const telefone = telBruto ? telBruto.replace(/[^0-9+() -]/g, '').slice(0, 20) : null;
      if (telefone && telefone.length < 8) throw new BadRequestException(`Telefone inválido para ${nome}.`);
      const docBruto = typeof s.documento === 'string' ? s.documento.trim() : '';
      const documento = docBruto ? normalizarDocumento(docBruto) : null;
      if (docBruto && !documento) throw new BadRequestException(`CPF ou CNPJ inválido para ${nome}.`);
      const token = randomBytes(32).toString('base64url');
      return { nome, email, telefone, documento, ordem: idx + 1, token, tokenHash: hash(token) };
    });

    const doc = await this.banco.comEscritorio(ctx, async (c) => {
      const d = (await c.query<{ storage_key: string; mime_type: string }>(
        'select storage_key, mime_type from app.documentos where id = $1 and excluido_em is null', [id])).rows[0];
      if (!d) throw new NotFoundException('Documento não encontrado.');
      if ((await c.query("select 1 from app.assinaturas where documento_id = $1 and status = 'pendente'", [id])).rowCount) {
        throw new BadRequestException('Este documento já está aguardando assinatura. Cancele o envio anterior para mandar de novo.');
      }
      return d;
    });
    const pdf = await lerArquivo(doc.storage_key);
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new BadRequestException('Para assinar pelo SciAdv, o documento precisa estar em PDF.');
    }

    return this.banco.comEscritorio(ctx, async (c) => {
      const resumo = pessoas.map((p) => ({
        nome: p.nome, email: p.email, telefone: p.telefone, status: 'aguardando', link: null, assinado_em: null,
      }));
      const a = (await c.query<{ id: string }>(
        `insert into app.assinaturas (documento_id, provedor, signatarios, mostrar_signatarios, criado_por, consultado_em)
         values ($1, 'sciadv', $2, $3, app.usuario_atual(), now()) returning id`,
        [id, JSON.stringify(resumo), mostrarSignatarios])).rows[0]!;
      const criados: { id: string; nome: string; ordem: number; token: string; expiraEm: string }[] = [];
      for (const p of pessoas) {
        const s = (await c.query<{ id: string; expira_em: string }>(
          `insert into app.assinatura_signatarios
             (assinatura_id, nome, email, telefone, documento, token_hash, expira_em, ordem)
           values ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7), $8)
           returning id, expira_em`,
          [a.id, p.nome, p.email, p.telefone, p.documento, p.tokenHash, dias, p.ordem])).rows[0]!;
        criados.push({ id: s.id, nome: p.nome, ordem: p.ordem, token: p.token, expiraEm: s.expira_em });
      }
      return { id: a.id, mostrarSignatarios, signatarios: criados };
    });
  }

  @Get('assinaturas/:id/sciadv')
  @UseGuards(ContextoGuard)
  async detalhe(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const a = (await c.query<{ id: string; documento_id: string; provedor: string; status: string; documento_assinado_id: string | null; assinado_em: string | null; criado_em: string }>(
        'select id, documento_id, provedor, status, documento_assinado_id, assinado_em, criado_em from app.assinaturas where id = $1', [id])).rows[0];
      if (!a) throw new NotFoundException('Assinatura não encontrada.');
      const signatarios = (await c.query(
        `select id, nome, email, telefone, ordem, estado, aberto_em, assinado_em, recusado_em, recusa_motivo, expira_em, sha256_assinado
           from app.assinatura_signatarios where assinatura_id = $1 order by ordem, criado_em`, [id])).rows;
      const validacao = (await c.query(
        `select id, codigo, sha256, mostrar_signatarios, conferencias, ultima_conferencia_em, revogado_em, revogado_motivo, criado_em
           from app.validacoes_documento where assinatura_id = $1 order by criado_em desc limit 1`, [id])).rows[0] ?? null;
      return { ...a, signatarios, validacao };
    });
  }

  @Post('validacoes/:id/revogar')
  @UseGuards(ContextoGuard)
  @HttpCode(200)
  async revogarValidacao(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const motivo = texto(b.motivo, 'o motivo da revogação', { max: 500 })!;
    if (motivo.length < 3) throw new BadRequestException('Explique o motivo da revogação (mínimo 3 caracteres).');
    return this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel;
      exigirGestor(papel);
      const r = await c.query(
        `update app.validacoes_documento
            set revogado_em = coalesce(revogado_em, now()), revogado_motivo = coalesce(revogado_motivo, $2)
          where id = $1 returning id, codigo, revogado_em`,
        [id, motivo]);
      if (!r.rows[0]) throw new NotFoundException('Código de validação não encontrado.');
      return r.rows[0];
    });
  }

  // --- Páginas abertas (sem login: vale o link ou o código) ---------------------------------

  private async conferirToken(token: string) {
    if (await this.estado.bloqueio('assinar:erros')) {
      throw new HttpException('Muitas tentativas. Tente de novo mais tarde.', HttpStatus.TOO_MANY_REQUESTS);
    }
    if (!TOKEN.test(token)) await this.recusarToken('Link de assinatura inválido ou vencido. Peça um novo ao escritório.');
  }

  private async recusarToken(mensagem: string): Promise<never> {
    await this.estado.falha('assinar:erros', { limite: 60, janelaMs: 10 * 60_000, bloqueioMs: 10 * 60_000 });
    throw new NotFoundException(mensagem);
  }

  private async conferirCodigo(codigo: string): Promise<string> {
    if (await this.estado.bloqueio('validar:erros')) {
      throw new HttpException('Muitas tentativas. Tente de novo mais tarde.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const limpo = normalizarCodigoValidacao(codigo);
    if (!limpo) await this.recusarCodigo('Código de validação inválido. Confira o formato XXXX-XXXX-XXXX.');
    return limpo!;
  }

  private async recusarCodigo(mensagem: string): Promise<never> {
    await this.estado.falha('validar:erros', { limite: 60, janelaMs: 10 * 60_000, bloqueioMs: 10 * 60_000 });
    throw new NotFoundException(mensagem);
  }

  private ipDe(req: Request): string | null {
    const bruto = (req.ip ?? req.socket?.remoteAddress ?? '').replace(/^::ffff:/, '').trim();
    return bruto && /^[0-9a-fA-F:.]+$/.test(bruto) ? bruto : null;
  }

  @Get('assinar/:token')
  async abrir(@Param('token') token: string) {
    await this.conferirToken(token);
    const v = await this.banco.semEscritorio(async (c) =>
      (await c.query<{ v: unknown }>('select portal.assinatura_abrir($1) v', [hash(token)])).rows[0]?.v);
    if (!v) return this.recusarToken('Link de assinatura inválido ou vencido. Peça um novo ao escritório.');
    return v;
  }

  @Get('assinar/:token/arquivo')
  async arquivo(@Param('token') token: string, @Res() res: Response) {
    await this.conferirToken(token);
    const d = await this.banco.semEscritorio(async (c) =>
      (await c.query<{ storage_key: string; nome_arquivo: string; mime_type: string }>(
        'select * from portal.assinatura_arquivo($1)', [hash(token)])).rows[0]);
    if (!d) return this.recusarToken('Documento não disponível para este link.');
    const dados = await lerArquivo(d.storage_key);
    res.setHeader('content-type', d.mime_type || 'application/pdf');
    res.setHeader('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(d.nome_arquivo)}`);
    res.setHeader('cache-control', 'private, no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.end(dados);
  }

  @Post('assinar/:token/aceitar')
  @HttpCode(200)
  async aceitar(@Param('token') token: string, @Body() b: Record<string, unknown>, @Req() req: Request) {
    await this.conferirToken(token);
    const tokenHash = hash(token);
    const rubrica = typeof b.rubrica === 'string' && b.rubrica.trim() ? b.rubrica.trim() : null;
    if (rubrica && rubrica.length > 200_000) throw new BadRequestException('A rubrica é grande demais.');
    const documentoInformado = typeof b.documento === 'string' ? b.documento.trim() : null;

    // Lê o arquivo PDF real em disco para gravar o SHA-256 exato do que a pessoa está assinando.
    const arq = await this.banco.semEscritorio(async (c) =>
      (await c.query<{ storage_key: string; nome_arquivo: string }>(
        'select storage_key, nome_arquivo from portal.assinatura_arquivo($1)', [tokenHash])).rows[0]);
    if (!arq) return this.recusarToken('Link de assinatura inválido ou vencido.');
    const pdfBytes = await lerArquivo(arq.storage_key);
    const sha256Atual = createHash('sha256').update(pdfBytes).digest('hex');

    const res = await this.banco.semEscritorio(async (c) =>
      (await c.query<{ v: { ok: boolean; erro?: string; todos_assinaram?: boolean; escritorio_id?: string; assinatura_id?: string; documento_id?: string; criado_por?: string } | null }>(
        'select portal.assinatura_assinar($1, $2, $3::inet, $4, $5, $6) v',
        [tokenHash, documentoInformado, this.ipDe(req), String(req.headers['user-agent'] ?? '').slice(0, 400), sha256Atual, rubrica],
      )).rows[0]?.v);
    if (!res) return this.recusarToken('Link de assinatura inválido ou vencido.');
    if (!res.ok) throw new BadRequestException(res.erro ?? 'Não foi possível registrar a assinatura.');

    let codigoValidacao: string | null = null;
    if (res.todos_assinaram && res.assinatura_id && res.escritorio_id && res.documento_id && res.criado_por) {
      codigoValidacao = await this.finalizarAssinatura(res.escritorio_id, res.assinatura_id, res.documento_id, res.criado_por);
    }
    return { ok: true, concluida: !!res.todos_assinaram, codigoValidacao };
  }

  /** Gera o PDF final com a folha de assinaturas e o código público de validação. */
  private async finalizarAssinatura(escritorioId: string, assinaturaId: string, documentoId: string, criadoPor: string): Promise<string> {
    const dados = await this.banco.comoSistema(async (c) => {
      const d = (await c.query<{ processo_id: string | null; pessoa_id: string | null; nome_arquivo: string; descricao: string | null; storage_key: string; sha256: string }>(
        'select processo_id, pessoa_id, nome_arquivo, descricao, storage_key, sha256 from app.documentos where id = $1 and escritorio_id = $2',
        [documentoId, escritorioId])).rows[0]!;
      const esc = (await c.query<{ nome: string }>('select nome from app.escritorios where id = $1', [escritorioId])).rows[0]!;
      const a = (await c.query<{ mostrar_signatarios: boolean }>(
        'select mostrar_signatarios from app.assinaturas where id = $1 and escritorio_id = $2', [assinaturaId, escritorioId])).rows[0]!;
      const signatarios = (await c.query<{ nome: string; assinado_em: string; ip: string | null; sha256_assinado: string; rubrica: string | null }>(
        `select nome, assinado_em::text assinado_em, host(ip) ip, sha256_assinado, rubrica
           from app.assinatura_signatarios where assinatura_id = $1 and escritorio_id = $2 order by ordem, criado_em`,
        [assinaturaId, escritorioId])).rows;
      return { d, esc, signatarios, mostrar: a.mostrar_signatarios };
    });

    const pdfOriginal = await lerArquivo(dados.d.storage_key);
    const sha256Original = createHash('sha256').update(pdfOriginal).digest('hex');
    const codigo = gerarCodigoValidacao();
    const pdfFinal = await gerarFolhaAssinaturasPdf(pdfOriginal, {
      titulo: dados.d.descricao ?? dados.d.nome_arquivo,
      escritorio: dados.esc.nome,
      codigoValidacao: codigo,
      sha256Original,
      signatarios: dados.signatarios.map((s) => ({
        nome: s.nome, assinadoEm: s.assinado_em, ip: s.ip, sha256: s.sha256_assinado, rubrica: s.rubrica,
      })),
    });
    const sha256Final = createHash('sha256').update(pdfFinal).digest('hex');

    await this.banco.comoSistema(async (c) => {
      const base = dados.d.nome_arquivo.replace(/\.pdf$/i, '');
      const assinadoId = await salvarDocumento(c, {
        escritorioId, processoId: dados.d.processo_id, pessoaId: dados.d.pessoa_id, tipo: 'contrato',
        descricao: `${dados.d.descricao ?? base} (assinado pelo SciAdv · ${codigo})`,
        nome: `${base}-assinado.pdf`, mime: 'application/pdf', dados: pdfFinal, enviadoPor: criadoPor,
      });
      await c.query(
        `update app.assinaturas
            set status = 'assinado', documento_assinado_id = $2, assinado_em = coalesce(assinado_em, now())
          where id = $1 and escritorio_id = $3`,
        [assinaturaId, assinadoId, escritorioId]);
      await c.query(
        `insert into app.validacoes_documento (escritorio_id, documento_id, assinatura_id, codigo, sha256, mostrar_signatarios, criado_por)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [escritorioId, assinadoId, assinaturaId, codigo, sha256Final, dados.mostrar, criadoPor]);
    });
    return codigo;
  }

  @Post('assinar/:token/recusar')
  @HttpCode(200)
  async recusar(@Param('token') token: string, @Body() b: Record<string, unknown>, @Req() req: Request) {
    await this.conferirToken(token);
    const motivo = texto(b.motivo, 'o motivo da recusa', { max: 1000 })!;
    const res = await this.banco.semEscritorio(async (c) =>
      (await c.query<{ v: { ok: boolean; erro?: string } | null }>(
        'select portal.assinatura_recusar($1, $2, $3::inet, $4) v',
        [hash(token), motivo, this.ipDe(req), String(req.headers['user-agent'] ?? '').slice(0, 400)],
      )).rows[0]?.v);
    if (!res) return this.recusarToken('Link de assinatura inválido ou vencido.');
    if (!res.ok) throw new BadRequestException(res.erro ?? 'Não foi possível registrar a recusa.');
    return { ok: true };
  }

  @Get('validar/:codigo')
  async validar(@Param('codigo') codigo: string) {
    const limpo = await this.conferirCodigo(codigo);
    const v = await this.banco.semEscritorio(async (c) =>
      (await c.query<{ v: unknown }>('select portal.validar_documento($1, null) v', [limpo])).rows[0]?.v);
    if (!v) return this.recusarCodigo('Código de validação não encontrado.');
    return v;
  }

  @Post('validar/:codigo/conferir')
  @HttpCode(200)
  async conferirArquivo(@Param('codigo') codigo: string, @Body() b: Record<string, unknown>) {
    const limpo = await this.conferirCodigo(codigo);
    let sha = normalizarSha256(b.sha256);
    if (!sha && typeof b.arquivoBase64 === 'string' && b.arquivoBase64.trim()) {
      const bin = Buffer.from(b.arquivoBase64, 'base64');
      if (bin.length > 50 * 1024 * 1024) throw new BadRequestException('O arquivo pode ter no máximo 50 MB.');
      sha = createHash('sha256').update(bin).digest('hex');
    }
    if (!sha) throw new BadRequestException('Envie o arquivo PDF ou o hash SHA-256 para conferir.');
    const v = await this.banco.semEscritorio(async (c) =>
      (await c.query<{ v: unknown }>('select portal.validar_documento($1, $2) v', [limpo, sha])).rows[0]?.v);
    if (!v) return this.recusarCodigo('Código de validação não encontrado.');
    return v;
  }
}
