import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { lerTabela } from '../clientes/importacao.js';
import { texto, umDe, uuid } from '../validacao.js';
import { lerLinhas, mapearColunas, preencherLinha, type RegraTriagem, sugerirRegras, triar } from './massificado.js';

const TIPOS_PECA = ['peticao_inicial', 'contestacao', 'replica', 'recurso', 'contrarrazoes', 'manifestacao', 'outra'] as const;
const ACOES = ['ignorar', 'marcar_lido', 'etiquetar', 'abrir_tarefa'] as const;

/**
 * Massificado (backlog 371 e 372): a ação em lote a partir de uma planilha e a triagem em lote dos
 * andamentos repetidos.
 *
 * A regra que vale nos dois: o sistema separa e prepara; o protocolo e a baixa são de quem confere.
 * Por isso o item do lote passa por 'gerada' antes de 'protocolada', e a triagem monta pilhas em vez
 * de arquivar sozinha.
 */
@Controller('lotes')
@UseGuards(ContextoGuard)
export class MassificadoController {
  constructor(private readonly banco: BancoService) {}

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select l.id, l.nome, l.tipo_peca, l.estado, l.criado_em, u.nome criado_por, m.nome modelo,
              (select count(*) from app.lote_itens i where i.lote_id = l.id) itens,
              (select count(*) from app.lote_itens i where i.lote_id = l.id and i.estado = 'gerada') geradas,
              (select count(*) from app.lote_itens i where i.lote_id = l.id and i.estado = 'protocolada') protocoladas,
              (select count(*) from app.lote_itens i where i.lote_id = l.id and i.estado = 'erro') erros
         from app.lotes l join app.usuarios u on u.id = l.criado_por
         left join app.modelos m on m.id = l.modelo_id
        order by l.criado_em desc limit 200`)).rows);
  }

  /** Recebe a planilha, monta o lote e aponta, linha a linha, o que está faltando. */
  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome do lote', { max: 200 })!;
    const arquivo = texto(b.arquivo, 'o nome do arquivo', { max: 200 })!;
    const modeloId = uuid(b.modeloId, 'o modelo da peça', { obrigatorio: false });
    const tipoPeca = umDe(b.tipoPeca, 'o tipo da peça', TIPOS_PECA, { obrigatorio: false }) ?? 'peticao_inicial';
    const dados = Buffer.from(typeof b.arquivoBase64 === 'string' ? b.arquivoBase64 : '', 'base64');
    if (!dados.length) throw new BadRequestException('Envie a planilha.');
    if (dados.length > 10_000_000) throw new BadRequestException('A planilha passa de 10 MB. Quebre em lotes menores.');

    let tabela: string[][];
    try {
      tabela = lerTabela(dados, arquivo);
    } catch (erro) {
      throw new BadRequestException((erro as Error).message);
    }
    if (tabela.length < 2) throw new BadRequestException('A planilha precisa ter a linha de títulos e ao menos uma linha de dados.');
    const colunas = mapearColunas(tabela[0]!);
    const obrigatorias = (Array.isArray(b.obrigatorias) ? b.obrigatorias : []).map(String).filter((x) => colunas.some((c) => c.campo === x));
    const linhas = lerLinhas(tabela, colunas, obrigatorias);
    if (!linhas.length) throw new BadRequestException('Nenhuma linha com dados na planilha.');
    if (linhas.length > 5000) throw new BadRequestException('O lote passa de 5.000 linhas. Quebre em lotes menores.');

    return this.banco.comEscritorio(ctx, async (c) => {
      const lote = (await c.query<{ id: string }>(
        'insert into app.lotes (nome, modelo_id, tipo_peca, colunas) values ($1, $2, $3, $4) returning id',
        [nome, modeloId, tipoPeca, colunas.map((x) => x.titulo)])).rows[0]!;
      for (const l of linhas) {
        await c.query(
          `insert into app.lote_itens (lote_id, linha, dados, estado, erro)
           values ($1, $2, $3, $4, $5)`,
          [lote.id, l.linha, JSON.stringify(l.dados), l.erros.length ? 'erro' : 'pendente', l.erros.join(' ') || null]);
      }
      return {
        id: lote.id, colunas, linhas: linhas.length,
        comErro: linhas.filter((l) => l.erros.length).length,
        recado: 'Lote montado. Gere as peças, confira uma a uma e só então marque para protocolo.',
      };
    });
  }

  @Get(':id')
  async ver(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Query('estado') estado?: string) {
    const e = umDe(estado, 'o estado', ['pendente', 'gerada', 'protocolada', 'erro', 'ignorada'] as const, { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const lote = (await c.query(
        `select l.*, m.nome modelo from app.lotes l left join app.modelos m on m.id = l.modelo_id where l.id = $1`, [id])).rows[0];
      if (!lote) throw new NotFoundException('Lote não encontrado.');
      const itens = (await c.query(
        `select id, linha, dados, estado, erro, peca_id, processo_id from app.lote_itens
          where lote_id = $1 and ($2::text is null or estado = $2) order by linha limit 1000`, [id, e])).rows;
      return { lote, itens };
    });
  }

  /** Gera a peça de cada linha pendente, a partir do modelo do lote. */
  @Post(':id/gerar')
  async gerar(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const lote = (await c.query<{ id: string; nome: string; modelo_id: string | null; tipo_peca: string }>(
        'select id, nome, modelo_id, tipo_peca from app.lotes where id = $1', [id])).rows[0];
      if (!lote) throw new NotFoundException('Lote não encontrado.');
      if (!lote.modelo_id) throw new BadRequestException('O lote não tem modelo de peça: escolha um modelo antes de gerar.');
      const modelo = (await c.query<{ conteudo: string }>('select conteudo from app.modelos where id = $1', [lote.modelo_id])).rows[0];
      if (!modelo) throw new BadRequestException('O modelo do lote não existe mais.');

      const itens = (await c.query<{ id: string; linha: number; dados: Record<string, string> }>(
        `select id, linha, dados from app.lote_itens where lote_id = $1 and estado = 'pendente' order by linha limit 1000`, [id])).rows;
      let geradas = 0;
      let comErro = 0;
      for (const item of itens) {
        const r = preencherLinha(modelo.conteudo, item.dados);
        if (r.faltando.length) {
          await c.query(`update app.lote_itens set estado = 'erro', erro = $2 where id = $1`,
            [item.id, `O modelo pede ${r.faltando.map((x) => `"${x}"`).join(', ')}, e a planilha não tem essa(s) coluna(s) preenchida(s).`.slice(0, 1000)]);
          comErro++;
          continue;
        }
        // A peça precisa de processo: no lote de inicial, a linha pode trazer o processo já cadastrado.
        const processoId = item.dados.processo_id && /^[0-9a-f-]{36}$/i.test(item.dados.processo_id) ? item.dados.processo_id : null;
        if (!processoId) {
          await c.query(`update app.lote_itens set estado = 'erro', erro = $2 where id = $1`,
            [item.id, 'A linha não aponta um processo cadastrado (coluna "processo id"). Cadastre o processo ou use o lote só para gerar o texto.']);
          comErro++;
          continue;
        }
        const peca = (await c.query<{ id: string }>(
          `insert into app.pecas (processo_id, titulo, tipo_peca, modelo_id, texto) values ($1, $2, $3, $4, $5) returning id`,
          [processoId, `${lote.nome} — linha ${item.linha}`, lote.tipo_peca, lote.modelo_id, r.texto])).rows[0]!;
        await c.query(`update app.lote_itens set estado = 'gerada', erro = null, peca_id = $2, processo_id = $3 where id = $1`,
          [item.id, peca.id, processoId]);
        geradas++;
      }
      await c.query(`update app.lotes set estado = case when $2 > 0 then 'pronto' else estado end where id = $1`, [id, geradas]);
      return { geradas, comErro, recado: geradas ? 'Peças geradas em rascunho. Confira antes de mandar para o protocolo.' : 'Nenhuma peça gerada.' };
    });
  }

  /** Marca as peças conferidas para a fila de protocolo (o protocolo em si é o do item 371). */
  @Post(':id/para-protocolo')
  async paraProtocolo(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const itens = (Array.isArray(b.itens) ? b.itens : []).map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x));
    if (!itens.length) throw new BadRequestException('Escolha as linhas conferidas.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(
        `update app.lote_itens set estado = 'protocolada' where lote_id = $1 and id = any($2::uuid[]) and estado = 'gerada'`, [id, itens]);
      await c.query(`update app.lotes set estado = 'protocolando' where id = $1`, [id]);
      await c.query(`select audit.evento(app.tenant_atual(), app.usuario_atual(), 'lote_para_protocolo', $1::jsonb)`,
        [JSON.stringify({ lote_id: id, itens: r.rowCount })]);
      return { marcadas: r.rowCount };
    });
  }

  @Delete(':id')
  async apagar(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    const n = await this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `delete from app.lotes where id = $1 and not exists (select 1 from app.lote_itens i where i.lote_id = $1 and i.estado = 'protocolada')`, [id])).rowCount);
    if (!n) throw new NotFoundException('Lote não encontrado (ou já tem linha protocolada).');
    return { ok: true };
  }
}

/** Triagem em lote dos andamentos repetidos (372). */
@Controller('triagem')
@UseGuards(ContextoGuard)
export class TriagemController {
  constructor(private readonly banco: BancoService) {}

  @Get('regras')
  async regras(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      'select id, nome, padrao, acao, etiqueta, ativo, aplicadas, criado_em from app.regras_andamento order by nome')).rows);
  }

  @Post('regras')
  async criarRegra(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome da regra', { max: 120 })!;
    const padrao = texto(b.padrao, 'o texto que a regra procura', { max: 300 })!;
    const acao = umDe(b.acao, 'a ação', ACOES)!;
    const etiqueta = acao === 'etiquetar' ? texto(b.etiqueta, 'a etiqueta', { max: 40 })! : null;
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `insert into app.regras_andamento (nome, padrao, acao, etiqueta) values ($1, $2, $3, $4)
       on conflict (escritorio_id, nome) do update set padrao = excluded.padrao, acao = excluded.acao, etiqueta = excluded.etiqueta, ativo = true
       returning id, nome`, [nome, padrao, acao, etiqueta])).rows[0]);
  }

  @Delete('regras/:id')
  async apagarRegra(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    const n = await this.banco.comEscritorio(ctx, async (c) => (await c.query('delete from app.regras_andamento where id = $1', [id])).rowCount);
    if (!n) throw new NotFoundException('Regra não encontrada.');
    return { ok: true };
  }

  /** As pilhas: o que cada regra pegou nos andamentos ainda não triados, e o que sobrou. */
  @Get()
  async pilhas(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const janela = Math.min(180, Math.max(1, Number(dias) || 30));
    return this.banco.comEscritorio(ctx, async (c) => {
      const regras = (await c.query<RegraTriagem>(
        'select id, nome, padrao, acao, etiqueta from app.regras_andamento where ativo order by nome')).rows;
      const andamentos = (await c.query<{ id: string; texto: string; processo: string }>(
        `select a.id, a.descricao texto, app.cnj_formatar(p.numero_cnj) processo
           from app.andamentos a join app.processos p on p.id = a.processo_id
          where a.data_hora >= current_date - $1::int and a.lido_em is null
          order by a.data_hora desc limit 2000`, [janela])).rows;
      const { pilhas, sobraram } = triar(regras, andamentos);
      return {
        dias: janela,
        pilhas: pilhas.map((p) => ({ regra: p.regra, quantidade: p.andamentos.length, amostra: p.andamentos.slice(0, 5) })),
        sobraram: sobraram.length,
        sugestoes: sugerirRegras(sobraram),
      };
    });
  }

  /** Aplica a ação da regra em tudo o que ela pegou — depois de a pessoa ver a pilha. */
  @Post('aplicar/:regraId')
  async aplicar(@Contexto() ctx: ContextoRequisicao, @Param('regraId') regraId: string, @Query('dias') dias?: string) {
    const janela = Math.min(180, Math.max(1, Number(dias) || 30));
    return this.banco.comEscritorio(ctx, async (c) => {
      const regra = (await c.query<RegraTriagem>(
        'select id, nome, padrao, acao, etiqueta from app.regras_andamento where id = $1 and ativo', [regraId])).rows[0];
      if (!regra) throw new NotFoundException('Regra não encontrada.');
      const andamentos = (await c.query<{ id: string; texto: string }>(
        `select a.id, a.descricao texto from app.andamentos a
          where a.data_hora >= current_date - $1::int and a.lido_em is null limit 2000`, [janela])).rows;
      const { pilhas } = triar([regra], andamentos);
      const ids = pilhas[0]?.andamentos.map((a) => a.id) ?? [];
      if (!ids.length) return { aplicadas: 0, recado: 'Nada para aplicar: a regra não pegou nenhum andamento na janela.' };

      // 'ignorar' e 'marcar_lido' dão o andamento por visto; a diferença é o registro do motivo.
      if (regra.acao === 'ignorar' || regra.acao === 'marcar_lido' || regra.acao === 'etiquetar') {
        await c.query(
          `update app.andamentos set lido_em = now(), lido_por = app.usuario_atual(),
                  etiquetas = case when $2::text is null then etiquetas else array(select distinct unnest(etiquetas || $2::text)) end
            where id = any($1::uuid[])`, [ids, regra.etiqueta]);
      }
      if (regra.acao === 'abrir_tarefa') {
        for (const id of ids.slice(0, 200)) {
          await c.query(
            `insert into app.tarefas (processo_id, titulo, status, responsavel_id, criado_por)
             select a.processo_id, $2, 'a_fazer', app.usuario_atual(), app.usuario_atual()
               from app.andamentos a where a.id = $1`, [id, `Triagem: ${regra.nome}`.slice(0, 200)]);
        }
      }
      await c.query('update app.regras_andamento set aplicadas = aplicadas + $2 where id = $1', [regraId, ids.length]);
      await c.query(`select audit.evento(app.tenant_atual(), app.usuario_atual(), 'triagem_aplicada', $1::jsonb)`,
        [JSON.stringify({ regra_id: regraId, nome: regra.nome, acao: regra.acao, quantidade: ids.length })]);
      return { aplicadas: ids.length, recado: `${ids.length} andamento(s) tratado(s) pela regra "${regra.nome}".` };
    });
  }
}
