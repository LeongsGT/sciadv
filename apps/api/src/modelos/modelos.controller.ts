import { createHash } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { gravarArquivo, novaChaveArquivo } from '../arquivos.js';
import { texto, umDe, uuid } from '../validacao.js';
import { conferirBloco, ondeUsado } from './blocos.js';
import { gerarDocx } from './docx.js';
import { CAMPOS, CONDICOES, type Origem, carregarBlocos, preencher, valoresDosCampos } from './preencher.js';

const CATEGORIAS = ['procuracao', 'contrato', 'peticao', 'declaracao', 'notificacao', 'outro'] as const;
const TIPO_DOC: Record<string, string> = { procuracao: 'procuracao', contrato: 'contrato', peticao: 'peca', declaracao: 'documento_cliente', notificacao: 'peca', outro: 'outro' };

const origem = (b: Record<string, unknown>): Origem => ({
  pessoaId: uuid(b.pessoaId, 'o cliente', { obrigatorio: false }),
  processoId: uuid(b.processoId, 'o processo', { obrigatorio: false }),
  contratoId: uuid(b.contratoId, 'o contrato', { obrigatorio: false }),
});

/**
 * Modelos de peças e contratos com campos automáticos (backlog 76 e 77): o escritório cria os seus
 * ou duplica os padrão; ao gerar, os {{campos}} vêm do cliente, do processo e do contrato.
 */
@Controller('modelos')
@UseGuards(ContextoGuard)
export class ModelosController {
  constructor(private readonly banco: BancoService) {}

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select id, nome, categoria, descricao, escritorio_id is null padrao, atualizado_em
         from app.modelos where ativo order by escritorio_id is null, categoria, nome`)).rows);
  }

  @Get('campos')
  campos() {
    return CAMPOS;
  }

  /** Condições aceitas nos blocos {{#se}} (backlog 164). */
  @Get('condicoes')
  condicoes() {
    return CONDICOES;
  }

  /**
   * Prévia do texto ainda não salvo, com os dados de um cliente ou processo de exemplo (ou sem
   * dados: aí os campos aparecem como [preencher: ...]). Mostra também erros nos blocos {{#se}} e {{bloco.*}}.
   */
  @Post('previa')
  @HttpCode(200)
  async previaTexto(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const conteudo = texto(b.conteudo, 'o texto do modelo', { max: 200_000 })!;
    const o = origem(b);
    return this.banco.comEscritorio(ctx, async (c) => preencher(conteudo, await valoresDosCampos(c, o), await carregarBlocos(c)));
  }

  /** Blocos reutilizáveis do escritório (backlog 430), já indicando em quais modelos cada um é usado. */
  @Get('blocos')
  async listarBlocos(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const blocos = (await c.query<{ id: string; nome: string; descricao: string | null; conteudo: string; atualizado_em: string }>(
        'select id, nome, descricao, conteudo, atualizado_em from app.modelo_blocos order by nome')).rows;
      const modelos = (await c.query<{ id: string; nome: string; conteudo: string }>(
        'select id, nome, conteudo from app.modelos where ativo order by nome')).rows;
      const uso = ondeUsado(blocos, modelos);
      return blocos.map((b) => ({ ...b, usado_em: uso.get(b.nome) ?? [] }));
    });
  }

  private lerBloco(b: Record<string, unknown>) {
    const nome = typeof b.nome === 'string' ? b.nome.trim() : '';
    const conteudo = typeof b.conteudo === 'string' ? b.conteudo : '';
    const descricao = texto(b.descricao, 'a descrição', { obrigatorio: false, max: 300 });
    const erros = conferirBloco(nome, conteudo);
    if (nome.length > 80) erros.unshift('O nome do bloco deve ter no máximo 80 caracteres.');
    if (erros.length) throw new BadRequestException(erros[0]);
    return { nome, descricao, conteudo };
  }

  private async gravarBloco<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (erro) {
      if ((erro as { code?: string }).code === '23505') throw new BadRequestException('Já existe um bloco com esse nome.');
      throw erro;
    }
  }

  @Post('blocos')
  async criarBloco(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const bl = this.lerBloco(b);
    return this.banco.comEscritorio(ctx, (c) => this.gravarBloco(async () => (await c.query<{ id: string }>(
      `insert into app.modelo_blocos (nome, descricao, conteudo) values ($1, $2, $3) returning id`,
      [bl.nome, bl.descricao, bl.conteudo])).rows[0]));
  }

  @Patch('blocos/:id')
  async editarBloco(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const bl = this.lerBloco(b);
    return this.banco.comEscritorio(ctx, (c) => this.gravarBloco(async () => {
      const r = await c.query(
        'update app.modelo_blocos set nome = $2, descricao = $3, conteudo = $4 where id = $1 returning id',
        [id, bl.nome, bl.descricao, bl.conteudo]);
      if (!r.rows[0]) throw new NotFoundException('Bloco não encontrado.');
      return { id };
    }));
  }

  @Delete('blocos/:id')
  async excluirBloco(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Query('forcar') forcar?: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const alvo = (await c.query<{ id: string; nome: string }>('select id, nome from app.modelo_blocos where id = $1', [id])).rows[0];
      if (!alvo) throw new NotFoundException('Bloco não encontrado.');
      if (forcar !== 'sim') {
        const blocos = await carregarBlocos(c);
        const modelos = (await c.query<{ id: string; nome: string; conteudo: string }>(
          'select id, nome, conteudo from app.modelos where ativo order by nome')).rows;
        const usadoEm = ondeUsado(blocos, modelos).get(alvo.nome) ?? [];
        if (usadoEm.length > 0) {
          const lista = usadoEm.map((m) => m.nome).join(', ');
          throw new ConflictException(
            `Este bloco é usado em ${usadoEm.length === 1 ? 'um modelo' : `${usadoEm.length} modelos`}: ${lista}. Confirme a exclusão ou troque a citação antes de apagar.`,
          );
        }
      }
      await c.query('delete from app.modelo_blocos where id = $1', [id]);
      return { id };
    });
  }

  @Get(':id')
  async ler(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const m = (await c.query(
        `select id, nome, categoria, descricao, conteudo, escritorio_id is null padrao, atualizado_em from app.modelos where id = $1 and ativo`, [id])).rows[0];
      if (!m) throw new NotFoundException('Modelo não encontrado.');
      return m;
    });
  }

  private ler2(b: Record<string, unknown>) {
    return {
      nome: texto(b.nome, 'o nome do modelo', { max: 120 })!,
      categoria: umDe(b.categoria, 'a categoria', CATEGORIAS)!,
      descricao: texto(b.descricao, 'a descrição', { obrigatorio: false, max: 300 }),
      conteudo: texto(b.conteudo, 'o texto do modelo', { max: 200_000 })!,
    };
  }

  private async gravar<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (erro) {
      if ((erro as { code?: string }).code === '23505') throw new BadRequestException('Já existe um modelo com esse nome.');
      throw erro;
    }
  }

  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const m = this.ler2(b);
    return this.banco.comEscritorio(ctx, (c) => this.gravar(async () => (await c.query<{ id: string }>(
      `insert into app.modelos (escritorio_id, nome, categoria, descricao, conteudo, criado_por) values (app.tenant_atual(), $1, $2, $3, $4, app.usuario_atual()) returning id`,
      [m.nome, m.categoria, m.descricao, m.conteudo])).rows[0]));
  }

  @Patch(':id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const m = this.ler2(b);
    return this.banco.comEscritorio(ctx, (c) => this.gravar(async () => {
      const r = await c.query(
        `update app.modelos set nome = $2, categoria = $3, descricao = $4, conteudo = $5 where id = $1 and escritorio_id = app.tenant_atual() and ativo returning id`,
        [id, m.nome, m.categoria, m.descricao, m.conteudo]);
      if (!r.rows[0]) throw new NotFoundException('Modelo não encontrado (os modelos padrão não se alteram: duplique para editar).');
      return { id };
    }));
  }

  /** Cópia editável (de um padrão do SciAdv ou de outro modelo do escritório). */
  @Post(':id/duplicar')
  async duplicar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const m = (await c.query<{ nome: string }>('select nome from app.modelos where id = $1 and ativo', [id])).rows[0];
      if (!m) throw new NotFoundException('Modelo não encontrado.');
      for (let n = 1; n < 50; n++) {
        const nome = `${m.nome} (cópia${n > 1 ? ` ${n}` : ''})`.slice(0, 120);
        const existe = (await c.query('select 1 from app.modelos where escritorio_id = app.tenant_atual() and lower(nome) = lower($1) and ativo', [nome])).rowCount;
        if (existe) continue;
        return (await c.query<{ id: string }>(
          `insert into app.modelos (escritorio_id, nome, categoria, descricao, conteudo, criado_por)
           select app.tenant_atual(), $2, categoria, descricao, conteudo, app.usuario_atual() from app.modelos where id = $1 returning id`, [id, nome])).rows[0];
      }
      throw new BadRequestException('Cópias demais deste modelo.');
    });
  }

  @Delete(':id')
  async excluir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('update app.modelos set ativo = false where id = $1 and escritorio_id = app.tenant_atual() returning id', [id]);
      if (!r.rows[0]) throw new NotFoundException('Modelo não encontrado (os modelos padrão não se excluem).');
      return { id };
    });
  }

  private async gerar(c: pg.PoolClient, id: string, o: Origem) {
    const m = (await c.query<{ nome: string; categoria: string; conteudo: string }>(
      'select nome, categoria, conteudo from app.modelos where id = $1 and ativo', [id])).rows[0];
    if (!m) throw new NotFoundException('Modelo não encontrado.');
    const r = preencher(m.conteudo, await valoresDosCampos(c, o), await carregarBlocos(c));
    const cliente = o.pessoaId
      ? (await c.query<{ nome: string }>('select nome from app.pessoas where id = $1', [o.pessoaId])).rows[0]?.nome
      : o.processoId ? (await c.query<{ nome: string }>(
        `select coalesce(pe.nome, pp.nome) nome from app.processo_partes pp left join app.pessoas pe on pe.id = pp.pessoa_id
          where pp.processo_id = $1 and pp.eh_cliente order by pp.nome limit 1`, [o.processoId])).rows[0]?.nome : undefined;
    const arquivo = `${m.nome}${cliente ? ` - ${cliente}` : ''}`.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150);
    return { ...r, modelo: m.nome, categoria: m.categoria, arquivo };
  }

  /** Prévia do documento preenchido, com a lista do que falta no cadastro. */
  @Post(':id/gerar')
  @HttpCode(200)
  async previa(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const o = origem(b);
    return this.banco.comEscritorio(ctx, (c) => this.gerar(c, id, o));
  }

  /** Gera o .docx e guarda nos documentos do cliente e/ou do processo. */
  @Post(':id/salvar')
  async salvar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const o = origem(b);
    if (!o.pessoaId && !o.processoId) throw new BadRequestException('Escolha o cliente ou o processo onde guardar o documento.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const g = await this.gerar(c, id, o);
      const dados = gerarDocx(g.texto, g.modelo);
      const nome = `${g.arquivo}.docx`;
      const chave = novaChaveArquivo(ctx.escritorioId, nome);
      gravarArquivo(chave, dados);
      const pessoaId = o.pessoaId ?? (o.processoId ? (await c.query<{ pessoa_id: string | null }>(
        'select pessoa_id from app.processo_partes where processo_id = $1 and eh_cliente and pessoa_id is not null order by nome limit 1', [o.processoId])).rows[0]?.pessoa_id ?? null : null);
      const r = await c.query<{ id: string }>(
        `insert into app.documentos (processo_id, pessoa_id, tipo, descricao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por,
                                     texto, texto_status, texto_extraido_em)
         values ($1, $2, $3, $4, $5, $6, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', $7, $8, app.usuario_atual(),
                 $9, 'extraido', now()) returning id`,
        [o.processoId, pessoaId, TIPO_DOC[g.categoria] ?? 'outro', `Gerado pelo modelo "${g.modelo}"`, nome, chave, dados.length,
          createHash('sha256').update(dados).digest('hex'), g.texto.replace(/\*\*/g, '')]);
      return { id: r.rows[0]!.id, faltando: g.faltando };
    });
  }

  /** Baixa o .docx sem guardar. */
  @Get(':id/docx')
  async docx(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Query() q: Record<string, unknown>, @Res() res: Response) {
    const o = origem(q);
    const g = await this.banco.comEscritorio(ctx, (c) => this.gerar(c, id, o));
    const dados = gerarDocx(g.texto, g.modelo);
    res.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('content-length', String(dados.length));
    res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${g.arquivo}.docx`)}`);
    res.end(dados);
  }
}
