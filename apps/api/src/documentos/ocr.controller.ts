import { createHash } from 'node:crypto';
import { BadRequestException, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type pg from 'pg';
import { gravarArquivo, lerArquivo, novaChaveArquivo } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { imagensParaPdf } from '../processos/protocolo.js';
import { DocumentosService } from './documentos.service.js';
import { endireitar, lerPdf, OCR_MAX_PAGINAS, paginasDoArquivo, type PaginaOcr } from './ocr.js';
import { acharNaFoto, palavrasDoTermo, tabelaParaCsv, tabelasDoDocumento } from './ocr-posicoes.js';

interface DocOcr {
  id: string; nome_arquivo: string; storage_key: string; mime_type: string; tamanho_bytes: string; sha256: string; texto: string | null;
  enviado_por: string | null; criado_em: string; versao: number; tipo: string; processo_id: string | null; pessoa_id: string | null;
  texto_status: string | null; ocr_paginas: PaginaOcr[] | null;
}

/** Abaixo disto a página já está reta (o Tesseract nem gira abaixo de ~0,3°). */
const TORTO_GRAUS = 0.3;

// Páginas já extraídas, por arquivo. Quem folheia um PDF de 30 páginas pedia 30 vezes a mesma coisa:
// decifrar o arquivo inteiro e extrair todas as imagens, para devolver uma só. Agora a primeira
// página extrai e as seguintes usam o que ficou em memória por alguns minutos. A chave é o hash do
// conteúdo e a chave do arquivo, então uma versão nova nunca recebe as páginas da antiga; e a
// conferência de acesso continua antes, em cada pedido.
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX_BYTES = 150 * 1024 * 1024;
const cachePaginas = new Map<string, { expira: number; bytes: number; paginas: Promise<Buffer[]> }>();
let cacheBytes = 0;

function lembrarPaginas(chave: string, carregar: () => Promise<Buffer[]>): Promise<Buffer[]> {
  const agora = Date.now();
  for (const [k, v] of cachePaginas) {
    if (v.expira > agora) continue;
    cachePaginas.delete(k);
    cacheBytes -= v.bytes;
  }
  const ja = cachePaginas.get(chave);
  if (ja) return ja.paginas;
  const item = { expira: agora + CACHE_TTL_MS, bytes: 0, paginas: carregar() };
  cachePaginas.set(chave, item);
  item.paginas.then((p) => {
    if (cachePaginas.get(chave) !== item) return;
    item.bytes = p.reduce((t, b) => t + b.length, 0);
    cacheBytes += item.bytes;
    // Passou do teto: sai o mais antigo (o Map guarda a ordem de entrada).
    for (const [k, v] of cachePaginas) {
      if (cacheBytes <= CACHE_MAX_BYTES || k === chave) break;
      cachePaginas.delete(k);
      cacheBytes -= v.bytes;
    }
  }, () => {
    // Falhou (arquivo sumiu, PDF quebrado): não guarda a falha, o próximo pedido tenta de novo.
    if (cachePaginas.get(chave) === item) cachePaginas.delete(chave);
  });
  return item.paginas;
}

/**
 * OCR melhor (backlog 426): achar o termo dentro da foto com a posição, tabela lida como tabela e a
 * página endireitada. Tudo a partir das posições guardadas pelo OCR do vigia; nada sai do computador.
 */
@Controller('documento/:id/ocr')
@UseGuards(ContextoGuard)
export class OcrController {
  constructor(private readonly banco: BancoService, private readonly docs: DocumentosService) {}

  private async doc(c: pg.PoolClient, id: string): Promise<DocOcr> {
    const d = (await c.query<DocOcr>(
      `select id, nome_arquivo, storage_key, mime_type, tamanho_bytes::text tamanho_bytes, sha256, texto, enviado_por, criado_em::text criado_em,
              versao, tipo::text tipo, processo_id, pessoa_id, texto_status, ocr_paginas
         from app.documentos where id = $1 and excluido_em is null`, [id])).rows[0];
    if (!d) throw new NotFoundException('Documento não encontrado.');
    return d;
  }

  private paginas(d: DocOcr): PaginaOcr[] {
    if (d.ocr_paginas?.length) return d.ocr_paginas;
    if (d.texto_status === 'ocr') throw new BadRequestException('Este documento foi lido antes das posições existirem. Peça para ler de novo.');
    throw new BadRequestException('Este documento não passou pelo OCR (só imagens e PDFs digitalizados passam).');
  }

  /** Resumo para a ficha: quantas páginas, a inclinação de cada uma e quantas tabelas. */
  @Get()
  async resumo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const d = await this.banco.comEscritorio(ctx, (c) => this.doc(c, id));
    const p = d.ocr_paginas ?? [];
    return {
      lido: d.texto_status === 'ocr',
      comPosicoes: p.length > 0,
      paginas: p.length,
      inclinacoes: p.map((x) => x.inclinacao),
      torto: p.some((x) => Math.abs(x.inclinacao) >= TORTO_GRAUS),
      tabelas: tabelasDoDocumento(p).length,
    };
  }

  @Get('buscar')
  async buscar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Query('q') q?: string) {
    const termo = (q ?? '').trim();
    if (!palavrasDoTermo(termo).length) throw new BadRequestException('Digite ao menos uma palavra com 2 letras.');
    const d = await this.banco.comEscritorio(ctx, (c) => this.doc(c, id));
    return acharNaFoto(this.paginas(d), termo);
  }

  @Get('tabelas')
  async tabelas(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const d = await this.banco.comEscritorio(ctx, (c) => this.doc(c, id));
    return tabelasDoDocumento(this.paginas(d));
  }

  @Get('tabelas/:n/csv')
  async csv(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Param('n', ParseIntPipe) n: number, @Res() res: Response) {
    const d = await this.banco.comEscritorio(ctx, (c) => this.doc(c, id));
    const t = tabelasDoDocumento(this.paginas(d))[n - 1];
    if (!t) throw new NotFoundException('Tabela não encontrada.');
    // BOM para o Excel abrir os acentos certos.
    const corpo = Buffer.from(`﻿${tabelaParaCsv(t)}`, 'utf8');
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`tabela ${n} - ${d.nome_arquivo.replace(/\.[^.]+$/, '')}.csv`)}`);
    res.setHeader('cache-control', 'private, no-store');
    res.end(corpo);
  }

  /**
   * A página endireitada, para ver onde o termo está. Vale como abrir o documento: vai para a
   * auditoria. PDF com marca d'água para quem não é sócio não sai como imagem limpa.
   */
  @Get('pagina/:n')
  async pagina(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Param('n', ParseIntPipe) n: number, @Res() res: Response) {
    const d = await this.banco.comEscritorio(ctx, async (c) => {
      const doc = await this.doc(c, id);
      // O PDF é reconhecido pelos bytes (paginasDoArquivo), não pelo mime gravado: um PDF salvo com
      // outro mime também vira páginas. Por isso a trava vale para tudo o que não é imagem.
      if (!/^image\//i.test(doc.mime_type ?? '')) {
        const q = (await c.query<{ marca: boolean; papel: string }>(
          `select e.marca_dagua marca, u.papel from app.usuarios u join app.escritorios e on e.id = u.escritorio_id where u.id = app.usuario_atual()`)).rows[0]!;
        if (q.marca && q.papel !== 'socio_admin') throw new ForbiddenException("Com a marca d'água ligada, a página como imagem fica com os sócios. Abra o PDF.");
      }
      await c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)',
        ['documento_aberto', { documento_id: id, nome: doc.nome_arquivo, processo_id: doc.processo_id, pessoa_id: doc.pessoa_id, pagina: n }]);
      return doc;
    });
    const imagens = await this.imagens(d);
    const img = imagens[n - 1];
    if (!img) throw new NotFoundException('Página não encontrada.');
    const r = await endireitar(img, d.ocr_paginas?.[n - 1]?.inclinacao);
    res.setHeader('content-type', 'image/png');
    res.setHeader('content-length', String(r.png.length));
    res.setHeader('x-sciadv-inclinacao', String(r.inclinacao));
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('cache-control', 'private, no-store');
    res.end(r.png);
  }

  private imagens(d: DocOcr): Promise<Buffer[]> {
    return lembrarPaginas(`${d.sha256}:${d.storage_key}`, async () => {
      let dados: Buffer;
      try {
        dados = await lerArquivo(d.storage_key);
      } catch {
        throw new NotFoundException('O arquivo deste documento não está mais na pasta de arquivos.');
      }
      return paginasDoArquivo(dados, d.mime_type);
    });
  }

  /**
   * Guarda o documento endireitado como nova versão (PDF das páginas retas). A versão torta fica no
   * histórico de versões, como em qualquer troca: nada se perde.
   */
  @Post('endireitar')
  async salvarEndireitado(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const d = await this.banco.comEscritorio(ctx, (c) => this.doc(c, id));
    const paginas = this.paginas(d);
    if (!paginas.some((p) => Math.abs(p.inclinacao) >= TORTO_GRAUS)) throw new BadRequestException('Nenhuma página está torta: não há o que endireitar.');
    // Trocar o arquivo atual por um montado das imagens extraídas só é seguro quando o PDF é um
    // escaneado simples: uma imagem grande por página e nada além dela.
    //
    // O arquivo novo é montado imagem por imagem. Numa página com duas imagens grandes, isso vira
    // duas páginas; numa página só de texto ou de vetor, vira página nenhuma; e o que estiver em
    // cima do escaneado — texto selecionável, assinatura visual, carimbo — simplesmente não vai. O
    // resultado passa a ser o arquivo atual do documento e pode ser protocolado assim. A versão
    // anterior fica no histórico, mas isso não protege ninguém: quem endireitou acredita, com razão,
    // que o arquivo atual é o documento corrigido inteiro.
    //
    // Então o endireitamento recusa fora do caso seguro, dizendo o motivo. Endireitar página a
    // página na tela (GET .../endireitada) continua valendo para qualquer PDF: ali ninguém troca o
    // arquivo, é só a pessoa olhando a página torta de pé.
    const imagens = await this.imagens(d);
    if (d.mime_type === 'application/pdf') {
      const pdf = await lerPdf(await lerArquivo(d.storage_key));
      if (pdf.paginas > OCR_MAX_PAGINAS) {
        throw new BadRequestException(
          `Este PDF tem ${pdf.paginas} páginas e o endireitamento trabalha com até ${OCR_MAX_PAGINAS} de cada vez, `
          + 'então o arquivo trocado sairia incompleto. Separe o documento em partes menores e endireite cada uma.',
        );
      }
      if (pdf.paginasComTexto > 0) {
        throw new BadRequestException(
          'Este PDF tem texto selecionável (não é só uma foto de papel), e trocar o arquivo pelo endireitado '
          + 'perderia esse texto. Use o endireitamento página a página aqui na tela, sem trocar o arquivo.',
        );
      }
      const fora = pdf.porPagina.filter((n) => n !== 1).length;
      if (fora > 0) {
        throw new BadRequestException(
          `Em ${fora} página(s) deste PDF não há exatamente uma imagem escaneada (há mais de uma, ou nenhuma), `
          + 'e o arquivo trocado sairia com páginas a mais, a menos ou com conteúdo faltando. '
          + 'Use o endireitamento página a página aqui na tela, sem trocar o arquivo.',
        );
      }
    }

    const retas: Buffer[] = [];
    for (const [i, img] of imagens.entries()) retas.push((await endireitar(img, paginas[i]?.inclinacao)).png);
    const nome = `${d.nome_arquivo.replace(/\.[^.]+$/, '')} (endireitado).pdf`;
    const pdf = await imagensParaPdf(retas.map((dados) => ({ dados })), nome);
    const chave = novaChaveArquivo(ctx.escritorioId, nome);
    gravarArquivo(chave, pdf);
    const graus = paginas.map((p) => p.inclinacao).filter((g) => Math.abs(g) >= TORTO_GRAUS);
    const r = await this.banco.comEscritorio(ctx, async (c) => {
      const atual = await this.doc(c, id);
      if (atual.versao !== d.versao) throw new BadRequestException('O documento mudou enquanto era endireitado. Tente de novo.');
      if (atual.tipo === 'comprovante_protocolo') throw new BadRequestException('O comprovante de protocolo é a prova da baixa do prazo e não recebe nova versão.');
      if ((await c.query(`select 1 from app.assinaturas where documento_id = $1 and status = 'pendente'`, [id])).rowCount) {
        throw new BadRequestException('Este documento está aguardando assinatura. Cancele o envio antes de trocar a versão.');
      }
      await c.query(
        `insert into app.documento_versoes (documento_id, versao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, texto, enviado_por, enviado_em, nota)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [id, atual.versao, atual.nome_arquivo, atual.storage_key, atual.mime_type, atual.tamanho_bytes, atual.sha256, atual.texto, atual.enviado_por, atual.criado_em,
          `Antes de endireitar (${graus.map((g) => `${g.toLocaleString('pt-BR')}°`).join(', ')})`]);
      const v = (await c.query<{ versao: number }>(
        `update app.documentos set nome_arquivo = $2, storage_key = $3, mime_type = 'application/pdf', tamanho_bytes = $4, sha256 = $5, versao = versao + 1,
                texto = null, texto_status = null, texto_extraido_em = null, ocr_em = null, ocr_paginas = null, resumo_ia = null, resumo_ia_em = null,
                revisao_ia = null, revisao_ia_em = null, assinatura_icp = null, enviado_por = app.usuario_atual(), criado_em = now()
          where id = $1 returning versao`, [id, nome, chave, pdf.length, createHash('sha256').update(pdf).digest('hex')])).rows[0]!;
      await c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)',
        ['documento_endireitado', { documento_id: id, versao: v.versao, inclinacoes: graus }]);
      return { id, versao: v.versao, paginasEndireitadas: graus.length };
    });
    setImmediate(() => void this.docs.extrairPendentes(3));
    return r;
  }

  /** Lê de novo pelo OCR (documento lido antes das posições, ou leitura ruim): o vigia refaz na próxima volta. */
  @Post('refazer')
  @HttpCode(202)
  async refazer(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const d = await this.doc(c, id);
      if (d.texto_status !== 'ocr' && !(d.texto_status === 'sem_texto' || /^image\//.test(d.mime_type))) {
        throw new BadRequestException('Este documento tem texto próprio e não precisa de OCR.');
      }
      await c.query(
        `update app.documentos set ocr_em = null, ocr_paginas = null,
                texto_status = case when texto_status = 'ocr' then (case when mime_type ~* '^image/' then 'nao_suportado' else 'sem_texto' end) else texto_status end
          where id = $1`, [id]);
      return { id, agendado: true };
    });
  }
}
