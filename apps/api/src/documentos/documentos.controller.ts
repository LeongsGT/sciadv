import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { guardarArquivo, lerArquivo } from '../arquivos.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { texto, umDe, uuid } from '../validacao.js';

const TIPOS = ['peca', 'decisao', 'procuracao', 'contrato', 'documento_pessoal', 'documento_cliente', 'outro'] as const;
// Abertos direto na janela (visualização); o resto vai como download.
const VISUALIZAVEIS = /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/plain)$/;

@Controller('documentos')
@UseGuards(ContextoGuard)
export class DocumentosController {
  constructor(private readonly banco: BancoService) {}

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
    });
  }

  /** O arquivo em si. Só sai se o documento é visível para quem pede (RLS, inclusive sigilo do processo). */
  @Get(':id/arquivo')
  async arquivo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const doc = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ nome_arquivo: string; storage_key: string; mime_type: string }>(
      'select nome_arquivo, storage_key, mime_type from app.documentos where id = $1 and excluido_em is null', [id])).rows[0]);
    if (!doc) throw new NotFoundException('Documento não encontrado.');
    let conteudo: Buffer;
    try {
      conteudo = lerArquivo(doc.storage_key);
    } catch {
      throw new NotFoundException('O arquivo deste documento não está mais na pasta de arquivos.');
    }
    const modo = VISUALIZAVEIS.test(doc.mime_type) ? 'inline' : 'attachment';
    res.setHeader('content-type', doc.mime_type);
    res.setHeader('content-length', String(conteudo.length));
    res.setHeader('content-disposition', `${modo}; filename*=UTF-8''${encodeURIComponent(doc.nome_arquivo)}`);
    res.setHeader('x-content-type-options', 'nosniff');
    res.end(conteudo);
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
