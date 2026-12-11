import { ExigirRecurso, RecursoGuard } from '../infra/recurso.guard.js';
import { createHash } from 'node:crypto';
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type pg from 'pg';
import { gravarArquivo, guardarArquivo, lerArquivo, novaChaveArquivo } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { amigavel } from '../ia/ia.controller.js';
import { IaDocumentosService } from '../ia/ia-documentos.service.js';
import { gerarDocx } from '../modelos/docx.js';
import { texto, uuid } from '../validacao.js';
import { compararTextos, resumirIguais } from './comparar.js';
import { DocumentosService } from './documentos.service.js';
import { assinarPdf, ErroCertificado, solicitarCarimboTempo, verificarPdfAssinado } from './icp.js';
import { extrairTexto } from './texto.js';
import { imagensParaPdf } from '../processos/protocolo.js';
import { wordParaPdf } from './word-pdf.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const nomeSeguro = (t: string) => t.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150);

function etiquetasDe(v: unknown): string[] {
  const lista = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  const limpas = [...new Set(lista.map((e) => String(e).trim().replace(/\s+/g, ' ').toLowerCase()).filter(Boolean))];
  if (limpas.some((e) => e.length > 40)) throw new BadRequestException('Cada etiqueta pode ter no máximo 40 letras.');
  if (limpas.length > 12) throw new BadRequestException('No máximo 12 etiquetas por documento.');
  return limpas;
}

interface Doc {
  id: string; nome_arquivo: string; storage_key: string; mime_type: string; tamanho_bytes: string; sha256: string; texto: string | null;
  enviado_por: string | null; criado_em: string; versao: number; tipo: string; processo_id: string | null; pessoa_id: string | null; descricao: string | null;
}

/**
 * Documentos, segunda rodada (backlog 161 a 170): ficha do documento, pastas e etiquetas, versões
 * com comparação, Word para PDF, assinatura com certificado A1, digitalização pelo celular e IA.
 * Prefixos "documento" e "acervo" para não colidir com /documentos/busca e /documentos/:id/arquivo.
 */
@Controller()
@UseGuards(ContextoGuard, RecursoGuard)
export class AcervoController {
  constructor(private readonly banco: BancoService, private readonly docs: DocumentosService, private readonly ia: IaDocumentosService) {}

  private async doc(c: pg.PoolClient, id: string): Promise<Doc> {
    const d = (await c.query<Doc>(
      `select id, nome_arquivo, storage_key, mime_type, tamanho_bytes::text tamanho_bytes, sha256, texto, enviado_por, criado_em::text criado_em,
              versao, tipo::text tipo, processo_id, pessoa_id, descricao
         from app.documentos where id = $1 and excluido_em is null`, [id])).rows[0];
    if (!d) throw new NotFoundException('Documento não encontrado.');
    return d;
  }

  private extrairDepois() {
    setImmediate(() => void this.docs.extrairPendentes(3));
  }

  // --- 165: pastas e etiquetas -------------------------------------------------------------------

  @Get('acervo/organizacao')
  async organizacao(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      pastas: (await c.query(`select pasta, count(*)::int documentos from app.documentos where excluido_em is null and pasta is not null group by pasta order by pasta`)).rows,
      etiquetas: (await c.query(`select e etiqueta, count(*)::int documentos from app.documentos, unnest(etiquetas) e where excluido_em is null group by e order by e`)).rows,
    }));
  }

  @Get('acervo/lista')
  async lista(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    const pasta = texto(q.pasta, 'a pasta', { obrigatorio: false, max: 80 });
    const etiqueta = texto(q.etiqueta, 'a etiqueta', { obrigatorio: false, max: 40 })?.toLowerCase() ?? null;
    if (!pasta && !etiqueta) throw new BadRequestException('Escolha a pasta ou a etiqueta.');
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select d.id, d.nome_arquivo, d.tipo::text tipo, d.descricao, d.mime_type, d.criado_em, d.processo_id, d.pessoa_id, d.pasta, d.etiquetas, d.versao,
              app.cnj_formatar(pr.numero_cnj) numero_cnj, pe.nome pessoa
         from app.documentos d left join app.processos pr on pr.id = d.processo_id left join app.pessoas pe on pe.id = d.pessoa_id
        where d.excluido_em is null and ($1::text is null or d.pasta = $1) and ($2::text is null or $2 = any(d.etiquetas))
        order by d.criado_em desc limit 300`, [pasta, etiqueta])).rows);
  }

  // --- Ficha do documento -------------------------------------------------------------------------

  @Get('documento/:id')
  async ficha(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const ia = await this.banco.comoSistema(async (c) => (await c.query<{ ok: boolean }>(
      'select coalesce((select ativo and enviar_documentos from app.config_ia where escritorio_id = $1), false) ok', [ctx.escritorioId])).rows[0]!.ok);
    return this.banco.comEscritorio(ctx, async (c) => {
      const d = (await c.query(
        `select d.id, d.nome_arquivo, d.tipo::text tipo, d.descricao, d.mime_type, d.tamanho_bytes, d.criado_em, d.processo_id, d.pessoa_id,
                d.pasta, d.etiquetas, d.versao, d.texto_status, d.resumo_ia, d.resumo_ia_em, d.revisao_ia, d.revisao_ia_em,
                d.rascunho_ia, d.revisado_em, rv.nome revisado_por, d.assinatura_icp, u.nome enviado_por,
                app.cnj_formatar(pr.numero_cnj) numero_cnj, pe.nome pessoa, length(d.texto) tamanho_texto
           from app.documentos d left join app.processos pr on pr.id = d.processo_id left join app.pessoas pe on pe.id = d.pessoa_id
           left join app.usuarios u on u.id = d.enviado_por left join app.usuarios rv on rv.id = d.revisado_por
          where d.id = $1 and d.excluido_em is null`, [id])).rows[0];
      if (!d) throw new NotFoundException('Documento não encontrado.');
      const versoes = (await c.query(
        `select v.versao, v.nome_arquivo, v.tamanho_bytes, v.enviado_em, u.nome enviado_por, v.substituida_em, s.nome substituida_por, v.nota
           from app.documento_versoes v left join app.usuarios u on u.id = v.enviado_por left join app.usuarios s on s.id = v.substituida_por
          where v.documento_id = $1 order by v.versao desc`, [id])).rows;
      return { ...d, versoes, iaDocumentos: ia };
    });
  }

  @Patch('documento/:id')
  async organizar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const pasta = texto(b.pasta, 'a pasta', { obrigatorio: false, max: 80 });
    const etiquetas = etiquetasDe(b.etiquetas);
    const descricao = b.descricao === undefined ? undefined : texto(b.descricao, 'a descrição', { obrigatorio: false, max: 500 });
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.doc(c, id);
      await c.query(
        `update app.documentos set pasta = $2, etiquetas = $3, descricao = case when $4 then $5 else descricao end where id = $1`,
        [id, pasta, etiquetas, descricao !== undefined, descricao ?? null]);
      return { id };
    });
  }

  // --- 163: versões --------------------------------------------------------------------------------

  @Post('documento/:id/versoes')
  async novaVersao(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const nota = texto(b.nota, 'a nota da versão', { obrigatorio: false, max: 500 });
    const r = await this.banco.comEscritorio(ctx, async (c) => {
      const d = await this.doc(c, id);
      if (d.tipo === 'comprovante_protocolo') throw new BadRequestException('O comprovante de protocolo é a prova da baixa do prazo e não recebe nova versão.');
      const assinaturaPendente = (await c.query(`select 1 from app.assinaturas where documento_id = $1 and status = 'pendente'`, [id])).rowCount;
      if (assinaturaPendente) throw new BadRequestException('Este documento está aguardando assinatura. Cancele o envio antes de trocar a versão.');
      const arq = guardarArquivo(ctx.escritorioId, b);
      await c.query(
        `insert into app.documento_versoes (documento_id, versao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, texto, enviado_por, enviado_em, nota)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [id, d.versao, d.nome_arquivo, d.storage_key, d.mime_type, d.tamanho_bytes, d.sha256, d.texto, d.enviado_por, d.criado_em, nota]);
      const v = (await c.query<{ versao: number }>(
        `update app.documentos set nome_arquivo = $2, storage_key = $3, mime_type = $4, tamanho_bytes = $5, sha256 = $6, versao = versao + 1,
                texto = null, texto_status = null, texto_extraido_em = null, ocr_em = null, ocr_paginas = null, resumo_ia = null, resumo_ia_em = null,
                revisao_ia = null, revisao_ia_em = null, assinatura_icp = null, enviado_por = app.usuario_atual(), criado_em = now()
          where id = $1 returning versao`, [id, arq.nome, arq.chave, arq.mime, arq.tamanho, arq.sha256])).rows[0]!;
      return { id, versao: v.versao };
    });
    this.extrairDepois();
    return r;
  }

  @Get('documento/:id/versoes/:versao/arquivo')
  async arquivoDaVersao(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Param('versao', ParseIntPipe) versao: number, @Res() res: Response) {
    const v = await this.banco.comEscritorio(ctx, async (c) => {
      const linha = (await c.query<{ nome_arquivo: string; storage_key: string; mime_type: string }>(
        'select nome_arquivo, storage_key, mime_type from app.documento_versoes where documento_id = $1 and versao = $2', [id, versao])).rows[0];
      if (!linha) throw new NotFoundException('Versão não encontrada.');
      await c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)',
        ['documento_aberto', { documento_id: id, versao, nome: linha.nome_arquivo }]);
      return linha;
    });
    const dados = await lerArquivo(v.storage_key).catch(() => { throw new NotFoundException('O arquivo desta versão não está mais na pasta de arquivos.'); });
    res.setHeader('content-type', v.mime_type);
    res.setHeader('content-length', String(dados.length));
    res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`v${versao} - ${v.nome_arquivo}`)}`);
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('cache-control', 'private, no-store');
    res.end(dados);
  }

  /** Comparação entre duas versões (padrão: a anterior com a atual), pelo texto. */
  @Get('documento/:id/comparar')
  async comparar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Query() q: Record<string, string | undefined>) {
    const lidos = await this.banco.comEscritorio(ctx, async (c) => {
      const d = await this.doc(c, id);
      const de = q.de ? Number(q.de) : d.versao - 1;
      const para = q.para ? Number(q.para) : d.versao;
      if (!Number.isInteger(de) || !Number.isInteger(para) || de < 1 || para < 1 || de === para) throw new BadRequestException('Escolha duas versões diferentes.');
      const ler = async (n: number) => n === d.versao ? { ...d } : (await c.query<Doc>(
        `select nome_arquivo, storage_key, mime_type, texto, versao from app.documento_versoes where documento_id = $1 and versao = $2`, [id, n])).rows[0];
      const [a, b] = [await ler(de), await ler(para)];
      if (!a || !b) throw new NotFoundException('Versão não encontrada.');
      return { a, b, de, para };
    });
    const textoDe = async (x: Pick<Doc, 'texto' | 'storage_key' | 'mime_type' | 'nome_arquivo'>) => x.texto
      ?? (await extrairTexto(await lerArquivo(x.storage_key).catch(() => Buffer.alloc(0)), x.mime_type, x.nome_arquivo)).texto;
    const [ta, tb] = [await textoDe(lidos.a), await textoDe(lidos.b)];
    if (ta === null || tb === null) throw new BadRequestException('Uma das versões não tem texto para comparar (imagem ou PDF digitalizado sem OCR).');
    const r = compararTextos(ta, tb);
    return { de: lidos.de, para: lidos.para, incluidos: r.incluidos, removidos: r.removidos, simplificado: r.simplificado, trechos: resumirIguais(r.trechos) };
  }

  // --- 168: Word para PDF ----------------------------------------------------------------------------

  @Post('documento/:id/pdf')
  async paraPdf(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const d = await this.banco.comEscritorio(ctx, (c) => this.doc(c, id));
    if (d.mime_type !== DOCX && !/\.docx$/i.test(d.nome_arquivo)) throw new BadRequestException('Só documentos do Word (.docx) são convertidos para PDF.');
    let r: { pdf: Buffer; fiel: boolean };
    try {
      r = await wordParaPdf(await lerArquivo(d.storage_key), d.nome_arquivo);
    } catch (erro) {
      throw new BadRequestException(`Não foi possível converter: ${(erro as Error).message}`);
    }
    const nome = `${nomeSeguro(d.nome_arquivo.replace(/\.docx$/i, ''))}.pdf`;
    const novo = await this.gravarNovo(ctx, { ...d, descricao: `PDF de "${d.nome_arquivo}"` }, nome, r.pdf);
    this.extrairDepois();
    return { id: novo, fiel: r.fiel };
  }

  private async gravarNovo(ctx: ContextoRequisicao, d: Pick<Doc, 'processo_id' | 'pessoa_id' | 'tipo' | 'descricao'>, nome: string, dados: Buffer, extra: { assinatura?: object } = {}) {
    const chave = novaChaveArquivo(ctx.escritorioId, nome);
    gravarArquivo(chave, dados);
    return this.banco.comEscritorio(ctx, async (c) => (await c.query<{ id: string }>(
      `insert into app.documentos (processo_id, pessoa_id, tipo, descricao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por, assinatura_icp)
       values ($1, $2, $3, $4, $5, $6, 'application/pdf', $7, $8, app.usuario_atual(), $9) returning id`,
      [d.processo_id, d.pessoa_id, d.tipo, d.descricao, nome, chave, dados.length, sha(dados), extra.assinatura ? JSON.stringify(extra.assinatura) : null])).rows[0]!.id);
  }

  // --- 170: assinatura com certificado A1 ICP-Brasil --------------------------------------------------

  @Post('documento/:id/assinar-icp')
  async assinar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const pfx = Buffer.from(typeof b.certificadoBase64 === 'string' ? b.certificadoBase64 : '', 'base64');
    const senha = typeof b.senha === 'string' ? b.senha : '';
    if (!pfx.length) throw new BadRequestException('Escolha o arquivo do certificado A1 (.pfx ou .p12).');
    if (pfx.length > 100_000) throw new BadRequestException('O arquivo do certificado é grande demais para um A1.');
    if (!senha) throw new BadRequestException('Digite a senha do certificado.');
    const motivo = texto(b.motivo, 'o motivo', { obrigatorio: false, max: 200 }) ?? 'Assinado digitalmente';
    const { d, local } = await this.banco.comEscritorio(ctx, async (c) => ({
      d: await this.doc(c, id),
      local: (await c.query<{ local: string | null }>(`select nullif(concat_ws('/', cidade, uf::text), '') local from app.escritorios where id = app.tenant_atual()`)).rows[0]?.local ?? null,
    }));
    if (d.mime_type !== 'application/pdf') throw new BadRequestException('Só PDF é assinado com o certificado. Converta o Word para PDF antes.');
    let r: Awaited<ReturnType<typeof assinarPdf>>;
    try {
      r = await assinarPdf(await lerArquivo(d.storage_key), pfx, senha, { motivo, local });
    } catch (erro) {
      if (erro instanceof ErroCertificado) throw new BadRequestException(erro.message);
      throw new BadRequestException(`Não foi possível assinar: ${(erro as Error).message}`);
    }
    let carimbo: Awaited<ReturnType<typeof solicitarCarimboTempo>> | null = null;
    const tsaUrl = process.env.SCIADV_TSA_URL?.trim();
    if (tsaUrl) {
      try {
        carimbo = await solicitarCarimboTempo(r.pdf, tsaUrl);
      } catch (erro) {
        if (erro instanceof ErroCertificado) throw new BadRequestException(erro.message);
        throw new BadRequestException(`Não foi possível obter o carimbo do tempo: ${(erro as Error).message}`);
      }
    }
    const nome = `${nomeSeguro(d.nome_arquivo.replace(/\.pdf$/i, ''))} (assinado).pdf`;
    const assinatura = { ...r.certificado, motivo, assinado_em: new Date().toISOString(), ...(carimbo ? { carimbo_tempo: carimbo } : {}) };
    const novo = await this.gravarNovo(ctx, { ...d, descricao: `Assinado com certificado digital por ${r.certificado.titular}` }, nome, r.pdf, { assinatura });
    await this.banco.comEscritorio(ctx, (c) => c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)',
      ['documento_assinado_icp', { documento_id: novo, original_id: id, titular: r.certificado.titular, icp_brasil: r.certificado.icpBrasil, carimbo_tempo: !!carimbo }]));
    this.extrairDepois();
    return { id: novo, certificado: r.certificado, carimboTempo: carimbo };
  }

  /** Verifica criptograficamente as assinaturas digitais (PAdES / PKCS#7) embutidas num PDF (backlog 419). */
  @Get('documento/:id/verificar-icp')
  async verificarIcp(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const d = await this.banco.comEscritorio(ctx, (c) => this.doc(c, id));
    if (d.mime_type !== 'application/pdf') {
      return { assinado: false, integra: false, assinaturas: [], observacao: 'Somente arquivos PDF suportam assinatura digital embutida (PAdES).' };
    }
    return verificarPdfAssinado(await lerArquivo(d.storage_key));
  }

  // --- 169: digitalização pelo celular ------------------------------------------------------------------

  @Post('acervo/digitalizar')
  async digitalizar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    const pessoaId = uuid(b.pessoaId, 'o cliente', { obrigatorio: false });
    if (!processoId && !pessoaId) throw new BadRequestException('Diga a que processo ou cliente o documento pertence.');
    const nome = texto(b.nome, 'o nome do documento', { obrigatorio: false, max: 120 }) ?? 'Documento digitalizado';
    const descricao = texto(b.descricao, 'a descrição', { obrigatorio: false, max: 500 });
    const imagens = (Array.isArray(b.imagens) ? b.imagens : []).map((x) => Buffer.from(typeof x === 'string' ? x : '', 'base64')).filter((x) => x.length);
    if (!imagens.length) throw new BadRequestException('Tire ao menos uma foto.');
    if (imagens.length > 40) throw new BadRequestException('No máximo 40 páginas por documento.');
    if (imagens.reduce((s, x) => s + x.length, 0) > 50 * 1024 * 1024) throw new BadRequestException('As fotos passam de 50 MB. Envie em partes.');
    await this.banco.comEscritorio(ctx, async (c) => {
      if (processoId && !(await c.query('select 1 from app.processos where id = $1', [processoId])).rowCount) throw new NotFoundException('Processo não encontrado.');
      if (pessoaId && !(await c.query('select 1 from app.pessoas where id = $1', [pessoaId])).rowCount) throw new NotFoundException('Cliente não encontrado.');
    });
    let pdf: Buffer;
    try {
      pdf = await imagensParaPdf(imagens.map((dados) => ({ dados })), nome);
    } catch (erro) {
      throw new BadRequestException((erro as Error).message);
    }
    const id = await this.gravarNovo(ctx, { processo_id: processoId, pessoa_id: pessoaId, tipo: 'outro', descricao: descricao ?? `Digitalizado pelo celular (${imagens.length} página${imagens.length > 1 ? 's' : ''})` },
      `${nomeSeguro(nome)}.pdf`, pdf);
    // A leitura comum marca "sem texto" e o OCR do vigia reconhece o texto em seguida.
    this.extrairDepois();
    return { id, paginas: imagens.length };
  }

  // --- IA: 161, 162, 166 e 167 ------------------------------------------------------------------------

  @ExigirRecurso('ia')
  @Post('documento/:id/resumo-ia')
  @HttpCode(200)
  async resumo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return amigavel(() => this.ia.resumir(ctx, id));
  }

  @Post('documento/:id/revisao-ia')
  @HttpCode(200)
  async revisao(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return amigavel(() => this.ia.revisarContrato(ctx, id));
  }

  @Post('acervo/perguntar')
  @HttpCode(200)
  async perguntar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const pergunta = texto(b.pergunta, 'a pergunta', { max: 1000 })!;
    return amigavel(() => this.ia.perguntarAcervo(ctx, pergunta, {
      processoId: uuid(b.processoId, 'o processo', { obrigatorio: false }), pessoaId: uuid(b.pessoaId, 'o cliente', { obrigatorio: false }),
    }));
  }

  /** Rascunho da peça vira um .docx no processo, marcado como "rascunho da IA" até alguém revisar. */
  @Post('intimacoes/:id/rascunho-ia')
  async rascunho(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const modeloId = uuid(b.modeloId, 'o modelo', { obrigatorio: false });
    const instrucoes = texto(b.instrucoes, 'as instruções', { obrigatorio: false, max: 2000 });
    const r = await amigavel(() => this.ia.rascunho(ctx, id, { modeloId, instrucoes }));
    const dados = gerarDocx(r.texto, 'Rascunho');
    const titulo = /^# (.+)$/m.exec(r.texto)?.[1]?.replace(/\*\*/g, '').trim() ?? 'Peça';
    const nome = `Rascunho IA - ${nomeSeguro(titulo).slice(0, 80)}.docx`;
    const chave = novaChaveArquivo(ctx.escritorioId, nome);
    gravarArquivo(chave, dados);
    return this.banco.comEscritorio(ctx, async (c) => {
      const pessoaId = (await c.query<{ pessoa_id: string | null }>(
        'select pessoa_id from app.processo_partes where processo_id = $1 and eh_cliente and pessoa_id is not null order by nome limit 1', [r.processoId])).rows[0]?.pessoa_id ?? null;
      const doc = (await c.query<{ id: string }>(
        `insert into app.documentos (processo_id, pessoa_id, tipo, descricao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por,
                                     texto, texto_status, texto_extraido_em, rascunho_ia)
         values ($1, $2, 'peca', $3, $4, $5, $6, $7, $8, app.usuario_atual(), $9, 'extraido', now(), true) returning id`,
        [r.processoId, pessoaId, `Rascunho da IA${r.modelo ? ` com o modelo "${r.modelo}"` : ''}: revisar antes de usar`, nome, chave, DOCX,
          dados.length, sha(dados), r.texto.replace(/\*\*/g, '')])).rows[0]!;
      return { id: doc.id, processoId: r.processoId };
    });
  }

  @Post('documento/:id/revisado')
  @HttpCode(200)
  async revisado(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.doc(c, id);
      await c.query('update app.documentos set rascunho_ia = false, revisado_por = app.usuario_atual(), revisado_em = now() where id = $1', [id]);
      return { id };
    });
  }

  // --- 167: pontos de atenção do escritório ------------------------------------------------------------

  @Get('acervo/pontos-revisao')
  async pontos(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query<{ pontos: string[] }>(
      'select pontos_revisao_contrato pontos from app.escritorios where id = app.tenant_atual()')).rows[0]!.pontos);
  }

  @Put('acervo/pontos-revisao')
  async definirPontos(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const brutos = Array.isArray(b.pontos) ? b.pontos : typeof b.pontos === 'string' ? b.pontos.split('\n') : [];
    const pontos = [...new Set(brutos.map((p) => String(p).trim()).filter(Boolean))];
    if (pontos.length > 40) throw new BadRequestException('No máximo 40 pontos.');
    if (pontos.some((p) => p.length > 300)) throw new BadRequestException('Cada ponto pode ter no máximo 300 letras.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel;
      if (papel !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador muda a lista de pontos de atenção.');
      await c.query('update app.escritorios set pontos_revisao_contrato = $1 where id = app.tenant_atual()', [pontos]);
      return { pontos };
    });
  }
}
