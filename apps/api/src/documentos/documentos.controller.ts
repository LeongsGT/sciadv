import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { guardarArquivo, lerArquivo } from '../arquivos.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { texto, umDe, uuid } from '../validacao.js';
import { DocumentosService } from './documentos.service.js';
import { marcarPdf } from './marca-dagua.js';
import type { PaginaOcr } from './ocr.js';
import { acharNaFoto } from './ocr-posicoes.js';

const TIPOS = ['peca', 'decisao', 'procuracao', 'contrato', 'documento_pessoal', 'documento_cliente', 'outro'] as const;
// Abertos direto na janela (visualização); o resto vai como download.
const VISUALIZAVEIS = /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/plain)$/;

@Controller('documentos')
@UseGuards(ContextoGuard)
export class DocumentosController {
  constructor(private readonly banco: BancoService, private readonly docs: DocumentosService) {}

  /**
   * Busca pelo nome, descrição e texto de dentro dos documentos (backlog 78), sem diferenciar
   * acentos e maiúsculas; todas as palavras precisam aparecer. Respeita o sigilo (RLS).
   */
  @Get('busca')
  async busca(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    const termo = (q.q ?? '').trim();
    if (termo.length < 2) throw new BadRequestException('Digite ao menos 2 letras para buscar.');
    const processoId = uuid(q.processoId, 'o processo', { obrigatorio: false });
    const pessoaId = uuid(q.pessoaId, 'o cliente', { obrigatorio: false });
    // Cada palavra vira prefixo (contest → contestação); aspas e símbolos saem.
    const palavras = termo.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((x) => x.length > 1).slice(0, 8);
    if (!palavras.length) throw new BadRequestException('Digite ao menos uma palavra.');
    const consulta = palavras.map((x) => `${x}:*`).join(' & ');
    return this.banco.comEscritorio(ctx, async (c) => {
      const rows = (await c.query(
        `select d.id, d.nome_arquivo, d.tipo::text tipo, d.descricao, d.mime_type, d.criado_em, d.processo_id, d.pessoa_id, d.texto_status,
                app.cnj_formatar(pr.numero_cnj) numero_cnj, pe.nome pessoa,
                ts_rank(d.busca, to_tsquery('simple', $1)) relevancia,
                -- Trecho com o texto original; se a palavra só casa sem acento, mostra a versão sem acento.
                case when position('[[' in h.original) > 0 then h.original
                     else ts_headline('simple', app.sem_acento(left(d.texto, 200000)), to_tsquery('simple', $1), h.opcoes) end trecho
           from app.documentos d
           left join app.processos pr on pr.id = d.processo_id
           left join app.pessoas pe on pe.id = d.pessoa_id
           cross join lateral (select o.opcoes,
                                      case when d.texto is null then null
                                           else ts_headline('simple', left(d.texto, 200000), to_tsquery('simple', $1), o.opcoes) end original
                                 from (select 'StartSel=[[, StopSel=]], MaxWords=30, MinWords=12, ShortWord=2, MaxFragments=2, FragmentDelimiter=" … "'::text opcoes) o) h
          where d.excluido_em is null and d.busca @@ to_tsquery('simple', $1)
            and ($2::uuid is null or d.processo_id = $2) and ($3::uuid is null or d.pessoa_id = $3)
          order by relevancia desc, d.criado_em desc limit 50`, [consulta, processoId, pessoaId])).rows;
      // Documento lido por OCR (426): diz em que página da foto o termo está, para abrir já marcado.
      const lidos = rows.filter((r) => r.texto_status === 'ocr').map((r) => r.id as string);
      if (lidos.length) {
        const pos = (await c.query<{ id: string; ocr_paginas: PaginaOcr[] }>(
          'select id, ocr_paginas from app.documentos where id = any($1) and ocr_paginas is not null', [lidos])).rows;
        for (const p of pos) {
          const achados = acharNaFoto(p.ocr_paginas, termo, 200);
          const r = rows.find((x) => x.id === p.id)!;
          if (achados.length) r.naFoto = { pagina: achados[0]!.pagina, ocorrencias: achados.length };
        }
      }
      const pendentes = (await c.query<{ n: number }>(
        "select count(*)::int n from app.documentos where texto_status is null and excluido_em is null")).rows[0]!.n;
      return { resultados: rows, pendentes };
    });
  }

  /** Envio de documento para um processo, um cliente ou ambos. */
  @Post()
  async enviar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    const pessoaId = uuid(b.pessoaId, 'o cliente', { obrigatorio: false });
    if (!processoId && !pessoaId) throw new BadRequestException('Diga a que processo ou cliente o documento pertence.');
    const tipo = umDe(b.tipo, 'o tipo do documento', TIPOS)!;
    const descricao = texto(b.descricao, 'a descrição', { obrigatorio: false, max: 500 });
    return this.banco.comEscritorio(ctx, async (c) => {
      // Confere antes de gravar o arquivo: o processo/cliente precisa existir e estar visível (RLS).
      if (processoId && !(await c.query('select 1 from app.processos where id = $1', [processoId])).rowCount) {
        throw new NotFoundException('Processo não encontrado.');
      }
      if (pessoaId && !(await c.query('select 1 from app.pessoas where id = $1', [pessoaId])).rowCount) {
        throw new NotFoundException('Cliente não encontrado.');
      }
      const arq = guardarArquivo(ctx.escritorioId, b);
      const { rows } = await c.query<{ id: string }>(
        `insert into app.documentos (processo_id, pessoa_id, tipo, descricao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, app.usuario_atual()) returning id`,
        [processoId, pessoaId, tipo, descricao, arq.nome, arq.chave, arq.mime, arq.tamanho, arq.sha256]);
      return { id: rows[0]!.id };
    }).then((r) => {
      // Texto para a busca, sem segurar a resposta do envio.
      setImmediate(() => void this.docs.extrairPendentes(3));
      return r;
    });
  }

  /**
   * O arquivo em si. Só sai se o documento é visível para quem pede (RLS, inclusive sigilo do
   * processo). Cada abertura fica na auditoria (backlog 133); PDF baixado por quem não é sócio sai
   * com marca d'água com o nome e a data (134), se o escritório deixou ligada.
   */
  @Get(':id/arquivo')
  async arquivo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const r = await this.banco.comEscritorio(ctx, async (c) => {
      const doc = (await c.query<{ nome_arquivo: string; storage_key: string; mime_type: string; processo_id: string | null; pessoa_id: string | null }>(
        'select nome_arquivo, storage_key, mime_type, processo_id, pessoa_id from app.documentos where id = $1 and excluido_em is null', [id])).rows[0];
      if (!doc) return null;
      const quem = (await c.query<{ nome: string; papel: string; marca: boolean; agora: string }>(
        `select u.nome, u.papel, e.marca_dagua marca, to_char(now() at time zone e.fuso_horario, 'DD/MM/YYYY HH24:MI') agora
           from app.usuarios u join app.escritorios e on e.id = u.escritorio_id where u.id = app.usuario_atual()`)).rows[0]!;
      await c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)',
        ['documento_aberto', { documento_id: id, nome: doc.nome_arquivo, processo_id: doc.processo_id, pessoa_id: doc.pessoa_id }]);
      return { doc, quem };
    });
    if (!r) throw new NotFoundException('Documento não encontrado.');
    const { doc, quem } = r;
    let conteudo: Buffer;
    try {
      conteudo = await lerArquivo(doc.storage_key);
    } catch {
      throw new NotFoundException('O arquivo deste documento não está mais na pasta de arquivos.');
    }
    if (doc.mime_type === 'application/pdf' && quem.marca && quem.papel !== 'socio_admin') {
      const marcado = await marcarPdf(conteudo, `${quem.nome} · ${quem.agora} · SciAdv`);
      if (marcado) {
        conteudo = marcado;
        res.setHeader('x-sciadv-marca-dagua', '1');
      }
    }
    const modo = VISUALIZAVEIS.test(doc.mime_type) ? 'inline' : 'attachment';
    res.setHeader('content-type', doc.mime_type);
    res.setHeader('content-length', String(conteudo.length));
    res.setHeader('content-disposition', `${modo}; filename*=UTF-8''${encodeURIComponent(doc.nome_arquivo)}`);
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('cache-control', 'private, no-store');
    res.end(conteudo);
  }

  /** Quem abriu ou baixou o documento (backlog 133): gestão ou quem tem a permissão de auditoria. */
  @Get(':id/acessos')
  async acessos(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const pode = (await c.query<{ ok: boolean }>(`select app.papel_atual() in ('socio_admin', 'coordenador') or app.pode('auditoria') ok`)).rows[0]?.ok;
      if (!pode) throw new ForbiddenException('Somente a gestão ou quem tem a permissão de auditoria vê os acessos.');
      return (await c.query(
        `select l.criado_em, u.nome, host(l.ip) ip from audit.logs l left join app.usuarios u on u.id = l.usuario_id
          where l.tabela = 'acesso' and l.depois->>'acao' = 'documento_aberto' and l.depois->>'documento_id' = $1
          order by l.criado_em desc limit 200`, [id])).rows;
    });
  }

  /** Exclusão reversível (o arquivo fica guardado). Comprovante de baixa de prazo não sai. */
  @Delete(':id')
  async excluir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'excluir', 'Você não tem permissão para excluir.');
      const d = await c.query<{ tipo: string }>('select tipo from app.documentos where id = $1 and excluido_em is null', [id]);
      if (!d.rows[0]) throw new NotFoundException('Documento não encontrado.');
      if (d.rows[0].tipo === 'comprovante_protocolo') {
        throw new BadRequestException('O comprovante de protocolo é a prova da baixa do prazo e não pode ser excluído.');
      }
      await c.query('update app.documentos set excluido_em = now(), excluido_por = app.usuario_atual() where id = $1', [id]);
      return { id };
    });
  }
}
