import { createHash } from 'node:crypto';
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { alertar, quemSouEu } from '../alertas/alertar.js';
import { gravarArquivo, novaChaveArquivo } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { ErroIa, IaService } from '../ia/ia.service.js';
import { gerarDocx } from '../modelos/docx.js';
import { carregarBlocos, preencher, valoresDosCampos } from '../modelos/preencher.js';
import { texto, umDe, uuid } from '../validacao.js';
import { conferirPeca, type PontoPeca } from './conferir-peca.js';

// Peças redigidas no app (backlog 241), com a biblioteca do escritório (244 e 247) e a revisão
// antes de protocolar (245). O texto usa a marcação dos modelos: "# título", "## subtítulo",
// **negrito** e a linha de assinatura; vira Word no processo quando a pessoa pede.

export const TIPOS_PECA = ['peticao_inicial', 'contestacao', 'replica', 'recurso', 'contrarrazoes', 'manifestacao', 'outra'] as const;
const TIPOS_BIBLIOTECA = ['tese', 'trecho', 'julgado'] as const;
const AREAS = ['civel', 'trabalhista', 'previdenciario', 'tributario', 'criminal', 'familia', 'consumidor', 'administrativo', 'empresarial', 'outra'] as const;
/** A área guardada como texto livre (antes de 381) casa com a chave sem acento e sem maiúscula. */
const AREA_DO_ITEM = "app.sem_acento(lower(trim(b.area)))";
const LIMITE_IA = 120_000;

@Controller()
@UseGuards(ContextoGuard)
export class PecasController {
  constructor(private readonly banco: BancoService, private readonly ia: IaService) {}

  @Get('processos/:id/pecas')
  async listar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select p.id, p.titulo, p.tipo_peca, p.versao, p.status, p.documento_id, p.atualizado_em, u.nome atualizado_por
         from app.pecas p join app.usuarios u on u.id = p.atualizado_por where p.processo_id = $1 order by p.atualizado_em desc`, [id])).rows);
  }

  /** Peça nova, em branco ou a partir de um modelo (os campos vêm preenchidos com os dados do processo). */
  @Post('processos/:id/pecas')
  async criar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const titulo = texto(b.titulo, 'o título da peça', { max: 200 })!;
    const tipo = umDe(b.tipoPeca ?? 'outra', 'o tipo de peça', TIPOS_PECA)!;
    const modeloId = uuid(b.modeloId, 'o modelo', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.processos where id = $1', [id])).rowCount) throw new NotFoundException('Processo não encontrado.');
      let corpo = '';
      let faltando: string[] = [];
      if (modeloId) {
        const m = (await c.query<{ conteudo: string }>('select conteudo from app.modelos where id = $1 and ativo', [modeloId])).rows[0];
        if (!m) throw new NotFoundException('Modelo não encontrado.');
        const r = preencher(m.conteudo, await valoresDosCampos(c, { processoId: id, pessoaId: null, contratoId: null }), await carregarBlocos(c));
        corpo = r.texto;
        faltando = r.faltando;
      }
      const p = (await c.query<{ id: string }>(
        'insert into app.pecas (processo_id, titulo, tipo_peca, modelo_id, texto) values ($1, $2, $3, $4, $5) returning id', [id, titulo, tipo, modeloId, corpo])).rows[0]!;
      await c.query('insert into app.pecas_versoes (peca_id, versao, texto) values ($1, 1, $2)', [p.id, corpo]);
      return { id: p.id, faltando };
    });
  }

  @Get('pecas/:id')
  async ler(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query(
        `select p.id, p.processo_id, p.titulo, p.tipo_peca, p.texto, p.versao, p.status, p.documento_id, p.atualizado_em, u.nome atualizado_por,
                app.cnj_formatar(pr.numero_cnj) numero_cnj
           from app.pecas p join app.usuarios u on u.id = p.atualizado_por join app.processos pr on pr.id = p.processo_id where p.id = $1`, [id])).rows[0];
      if (!p) throw new NotFoundException('Peça não encontrada.');
      const versoes = (await c.query(
        `select v.versao, v.em, u.nome autor, length(v.texto) tamanho from app.pecas_versoes v join app.usuarios u on u.id = v.autor
          where v.peca_id = $1 order by v.versao desc limit 50`, [id])).rows;
      return { ...p, versoes };
    });
  }

  /** Salva o texto. Cada salvamento com mudança vira uma versão nova (dá para voltar). */
  @Patch('pecas/:id')
  async salvar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const corpo = typeof b.texto === 'string' ? b.texto.replace(/\r\n/g, '\n') : null;
    if (corpo === null || corpo.length > 500_000) throw new BadRequestException('Texto da peça inválido ou longo demais.');
    const titulo = texto(b.titulo, 'o título', { max: 200, obrigatorio: false });
    const tipo = umDe(b.tipoPeca, 'o tipo de peça', TIPOS_PECA, { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const atual = (await c.query<{ texto: string; versao: number; status: string }>('select texto, versao, status from app.pecas where id = $1 for update', [id])).rows[0];
      if (!atual) throw new NotFoundException('Peça não encontrada.');
      if (atual.status === 'finalizada') throw new BadRequestException('Peça finalizada: reabra para editar.');
      const mudou = atual.texto !== corpo;
      const versao = mudou ? atual.versao + 1 : atual.versao;
      await c.query(
        `update app.pecas set texto = $2, versao = $3, titulo = coalesce($4, titulo), tipo_peca = coalesce($5, tipo_peca),
                atualizado_por = app.usuario_atual(), atualizado_em = now() where id = $1`, [id, corpo, versao, titulo, tipo]);
      if (mudou) await c.query('insert into app.pecas_versoes (peca_id, versao, texto) values ($1, $2, $3)', [id, versao, corpo]);
      return { id, versao, novaVersao: mudou };
    });
  }

  @Get('pecas/:id/versoes/:versao')
  async versao(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Param('versao') versao: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const v = (await c.query('select versao, texto, em from app.pecas_versoes where peca_id = $1 and versao = $2', [id, Number(versao)])).rows[0];
      if (!v) throw new NotFoundException('Versão não encontrada.');
      return v;
    });
  }

  /** Gera o Word da peça nos documentos do processo (a cada geração, um documento novo com a versão no nome). */
  @Post('pecas/:id/word')
  async word(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const finalizar = b.finalizar === true || b.finalizar === 'true';
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query<{ processo_id: string; titulo: string; texto: string; versao: number }>(
        'select processo_id, titulo, texto, versao from app.pecas where id = $1', [id])).rows[0];
      if (!p) throw new NotFoundException('Peça não encontrada.');
      if (!p.texto.trim()) throw new BadRequestException('A peça está vazia.');
      const dados = gerarDocx(p.texto, p.titulo);
      const nome = `${p.titulo.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140)} (v${p.versao}).docx`;
      const chave = novaChaveArquivo(ctx.escritorioId, nome);
      gravarArquivo(chave, dados);
      const doc = (await c.query<{ id: string }>(
        `insert into app.documentos (processo_id, tipo, descricao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por, texto, texto_status, texto_extraido_em)
         values ($1, 'peca', $2, $3, $4, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', $5, $6, app.usuario_atual(), $7, 'extraido', now())
         returning id`,
        [p.processo_id, `Peça "${p.titulo}", versão ${p.versao}`, nome, chave, dados.length, createHash('sha256').update(dados).digest('hex'), p.texto.replace(/\*\*/g, '')])).rows[0]!;
      await c.query(`update app.pecas set documento_id = $2, status = case when $3 then 'finalizada' else status end where id = $1`, [id, doc.id, finalizar]);
      return { documentoId: doc.id, nome };
    });
  }

  @Post('pecas/:id/reabrir')
  @HttpCode(200)
  async reabrir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await c.query(`update app.pecas set status = 'rascunho' where id = $1`, [id]);
      return { id };
    });
  }

  @Delete('pecas/:id')
  async excluir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(`delete from app.pecas where id = $1 and status = 'rascunho' and documento_id is null`, [id]);
      if (!r.rowCount) throw new BadRequestException('Só dá para excluir rascunho que nunca virou Word.');
      return { id };
    });
  }

  /**
   * Revisão antes de protocolar (backlog 245): a conferência automática com a ficha do processo e,
   * com o assistente de IA ligado, os pontos que ele achar (pedidos, prazos e datas citados).
   */
  @Post('pecas/:id/revisar')
  @HttpCode(200)
  async revisar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const comIa = b.ia === true || b.ia === 'true';
    const ficha = await this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query<{ texto: string; tipo_peca: string; processo_id: string; numero_cnj: string | null; orgao_julgador: string | null; classe: string | null }>(
        `select pc.texto, pc.tipo_peca, pc.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, pr.orgao_julgador, pr.classe
           from app.pecas pc join app.processos pr on pr.id = pc.processo_id where pc.id = $1`, [id])).rows[0];
      if (!p) throw new NotFoundException('Peça não encontrada.');
      const partes = (await c.query<{ nome: string; polo: string; eh_cliente: boolean }>(
        'select coalesce(pe.nome, pp.nome) nome, pp.polo::text polo, pp.eh_cliente from app.processo_partes pp left join app.pessoas pe on pe.id = pp.pessoa_id where pp.processo_id = $1', [p.processo_id])).rows;
      const prazos = (await c.query<{ descricao: string; data_vencimento: string }>(
        `select descricao, data_vencimento::text data_vencimento from app.prazos where processo_id = $1 and status = 'aberto' order by data_vencimento limit 5`, [p.processo_id])).rows;
      return { ...p, partes, prazos };
    });
    const pontos: PontoPeca[] = conferirPeca(ficha.texto, {
      numeroCnj: ficha.numero_cnj, orgaoJulgador: ficha.orgao_julgador, tipoPeca: ficha.tipo_peca,
      partes: ficha.partes.map((x) => ({ nome: x.nome, polo: x.polo, ehCliente: x.eh_cliente })),
    });
    let ia: { pontos: PontoPeca[]; erro: string | null } | null = null;
    if (comIa) {
      try {
        const resposta = await this.ia.perguntar(ctx.escritorioId,
          'Você revisa peças processuais de um escritório de advocacia brasileiro antes do protocolo. Compare a peça com a ficha do processo e '
          + 'aponte só problemas concretos: pedidos que faltam ou não decorrem dos fatos, prazos e datas citados que não batem com a ficha, '
          + 'valores divergentes, partes trocadas, fundamentos citados de forma incompleta. Responda SÓ com JSON: {"pontos": [{"ponto": "<curto>", '
          + '"situacao": "atencao" | "falta", "trecho": "<trecho literal curto ou null>", "comentario": "<uma ou duas frases>"}]}. '
          + 'Lista vazia se não houver problema. Não invente fatos fora da peça e da ficha; o advogado decide.',
          `<ficha>\nProcesso: ${ficha.numero_cnj ?? '(sem número)'}\nClasse: ${ficha.classe ?? '-'}\nJuízo: ${ficha.orgao_julgador ?? '-'}\n`
          + `Partes: ${ficha.partes.map((x) => `${x.nome} (${x.polo}${x.eh_cliente ? ', cliente' : ''})`).join('; ')}\n`
          + `Prazos abertos: ${ficha.prazos.map((x) => `${x.descricao} até ${x.data_vencimento}`).join('; ') || 'nenhum'}\nTipo da peça: ${ficha.tipo_peca}\n</ficha>\n`
          + `<peca>\n${ficha.texto.slice(0, LIMITE_IA)}\n</peca>`, 'medium', 4000, { timeout: 180_000, recurso: 'revisao_peca', usuarioId: ctx.usuarioId });
        const json = /\{[\s\S]*\}/.exec(resposta)?.[0];
        const lidos = json ? (JSON.parse(json) as { pontos?: Partial<PontoPeca>[] }).pontos ?? [] : [];
        ia = { pontos: lidos.filter((x) => x.ponto && x.comentario).slice(0, 20).map((x) => ({
          ponto: String(x.ponto).slice(0, 200), situacao: x.situacao === 'falta' ? 'falta' : 'atencao', trecho: x.trecho ? String(x.trecho).slice(0, 300) : null, comentario: String(x.comentario).slice(0, 600),
        })), erro: null };
      } catch (erro) {
        ia = { pontos: [], erro: erro instanceof ErroIa ? erro.message : 'Não foi possível ler a resposta do assistente.' };
      }
    }
    return { pontos, ia };
  }

  // --- 244 e 247: biblioteca de teses, trechos e julgados -------------------------------------

  @Get('biblioteca')
  async buscar(@Contexto() ctx: ContextoRequisicao, @Query('busca') busca?: string, @Query('tipo') tipo?: string, @Query('area') areaQ?: string) {
    const t = (TIPOS_BIBLIOTECA as readonly string[]).includes(tipo ?? '') ? tipo! : null;
    const area = (AREAS as readonly string[]).includes(areaQ ?? '') ? areaQ! : null;
    const palavras = (busca ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((p) => p.length > 1).slice(0, 8);
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select b.id, b.tipo, b.titulo, b.texto, b.area, b.etiquetas, b.tribunal, b.numero, b.relator, b.julgado_em::text julgado_em, b.link, b.usos, u.nome criado_por,
              b.criado_por = app.usuario_atual() or app.papel_atual() in ('socio_admin', 'coordenador')
                or exists (select 1 from app.biblioteca_curadores bc where bc.area::text = ${AREA_DO_ITEM} and bc.curador_id = app.usuario_atual()) pode_remover
         from app.biblioteca b join app.usuarios u on u.id = b.criado_por
        where ($1::text is null or b.tipo = $1) and ($4::text is null or ${AREA_DO_ITEM} = $4)
          and ($2::text = '' or b.busca @@ to_tsquery('simple', $2) or exists (select 1 from unnest(b.etiquetas) e where app.sem_acento(lower(e)) = any($3::text[])))
        order by case when $2::text = '' then 0 else ts_rank(b.busca, to_tsquery('simple', $2)) end desc, b.usos desc, b.criado_em desc limit 50`,
      [t, palavras.map((p) => `${p}:*`).join(' & '), palavras, area])).rows);
  }

  // --- 381: biblioteca por área, mantida por quem é da área ----------------------------------

  /** Cada área com quem cuida dela, quantos itens da biblioteca, modelos e esteiras tem. */
  @Get('biblioteca/areas')
  async areas(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select a.area, bc.curador_id, u.nome curador,
              (select count(*)::int from app.biblioteca b where ${AREA_DO_ITEM} = a.area) itens,
              (select count(*)::int from app.modelos m where app.sem_acento(lower(trim(m.area))) = a.area) modelos,
              (select count(*)::int from app.esteira_modelos e where e.area::text = a.area) esteiras
         from unnest($1::text[]) with ordinality a(area, ordem)
         left join app.biblioteca_curadores bc on bc.area::text = a.area
         left join app.usuarios u on u.id = bc.curador_id
        order by a.ordem`, [AREAS])).rows);
  }

  /** A gestão diz quem cuida de cada área (ou tira, com curadorId vazio); quem passa a cuidar é avisado. */
  @Put('biblioteca/areas/:area')
  @HttpCode(200)
  async definirCurador(@Contexto() ctx: ContextoRequisicao, @Param('area') area: string, @Body() b: Record<string, unknown>) {
    if (!(AREAS as readonly string[]).includes(area)) throw new NotFoundException('Área não encontrada.');
    const curadorId = uuid(b.curadorId, 'quem cuida', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query<{ ok: boolean }>(`select app.papel_atual() in ('socio_admin', 'coordenador') ok`)).rows[0]!.ok) {
        throw new ForbiddenException('Quem cuida de cada área é decisão do sócio ou da coordenação.');
      }
      if (!curadorId) {
        await c.query('delete from app.biblioteca_curadores where area = $1::app.area_direito', [area]);
        return { area, curadorId: null };
      }
      if (!(await c.query('select 1 from app.usuarios where id = $1 and ativo', [curadorId])).rowCount) throw new NotFoundException('Pessoa não encontrada na equipe.');
      await c.query(
        `insert into app.biblioteca_curadores (area, curador_id) values ($1::app.area_direito, $2)
         on conflict (escritorio_id, area) do update set curador_id = excluded.curador_id, definido_por = app.usuario_atual(), definido_em = now()`,
        [area, curadorId]);
      if (curadorId !== ctx.usuarioId) {
        await alertar(c, {
          destinatarioId: curadorId, nivel: 'informativo', tipo: 'biblioteca_curadoria',
          titulo: `Você cuida da biblioteca da área ${area}`, corpo: `${await quemSouEu(c)} passou a área para você: o que entrar nela chega como aviso, e você pode tirar o que estiver errado.`,
          chave: `curadoria:${area}:${curadorId}`,
        });
      }
      return { area, curadorId };
    });
  }

  @Post('biblioteca')
  async guardar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o tipo', TIPOS_BIBLIOTECA)!;
    const etiquetas = (Array.isArray(b.etiquetas) ? b.etiquetas : typeof b.etiquetas === 'string' ? b.etiquetas.split(',') : [])
      .map((e) => String(e).trim().toLowerCase()).filter(Boolean).slice(0, 10);
    const dados = {
      titulo: texto(b.titulo, 'o título', { max: 300 })!, texto: texto(b.texto, tipo === 'julgado' ? 'a ementa' : 'o texto', { max: 50_000 })!,
      area: b.area === undefined || b.area === null || b.area === '' ? null : umDe(b.area, 'a área', AREAS)!, tribunal: texto(b.tribunal, 'o tribunal', { max: 40, obrigatorio: tipo === 'julgado' }),
      numero: texto(b.numero, 'o número', { max: 120, obrigatorio: false }), relator: texto(b.relator, 'o relator', { max: 200, obrigatorio: false }),
      julgadoEm: typeof b.julgadoEm === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.julgadoEm) ? b.julgadoEm : null,
      link: typeof b.link === 'string' && /^https?:\/\//.test(b.link.trim()) ? b.link.trim().slice(0, 1000) : null,
    };
    return this.banco.comEscritorio(ctx, async (c) => {
      const novo = (await c.query<{ id: string }>(
        `insert into app.biblioteca (tipo, titulo, texto, area, etiquetas, tribunal, numero, relator, julgado_em, link)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
        [tipo, dados.titulo, dados.texto, dados.area, etiquetas, dados.tribunal, dados.numero, dados.relator, dados.julgadoEm, dados.link])).rows[0]!;
      // 381: o que entra numa área com quem cuide dela chega a essa pessoa, para conferir.
      if (dados.area) {
        const curador = (await c.query<{ curador_id: string }>('select curador_id from app.biblioteca_curadores where area = $1::app.area_direito', [dados.area])).rows[0]?.curador_id;
        if (curador && curador !== ctx.usuarioId) {
          await alertar(c, {
            destinatarioId: curador, nivel: 'informativo', tipo: 'biblioteca_curadoria',
            titulo: `Novo na biblioteca (${dados.area}): ${dados.titulo}`.slice(0, 200), corpo: `${await quemSouEu(c)} guardou um item na área que você cuida. Confira e tire se estiver errado.`,
            chave: `biblioteca:${novo.id}`,
          });
        }
      }
      return novo;
    });
  }

  /** Julgado guardado num processo (156) vai para a biblioteca, para ser citado em outras peças. */
  @Post('processos/:id/jurisprudencia/:julgado/biblioteca')
  async julgadoParaBiblioteca(@Contexto() ctx: ContextoRequisicao, @Param('julgado', ParseUUIDPipe) julgado: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const j = (await c.query<{ tribunal: string; numero: string | null; julgado_em: string | null; ementa: string; link: string | null }>(
        'select tribunal, numero, julgado_em::text julgado_em, ementa, link from app.processo_jurisprudencia where id = $1', [julgado])).rows[0];
      if (!j) throw new NotFoundException('Julgado não encontrado.');
      const ja = (await c.query<{ id: string }>(`select id from app.biblioteca where tipo = 'julgado' and tribunal = $1 and numero is not distinct from $2`, [j.tribunal, j.numero])).rows[0];
      if (ja) return { id: ja.id, jaExistia: true };
      return (await c.query<{ id: string }>(
        `insert into app.biblioteca (tipo, titulo, texto, tribunal, numero, julgado_em, link) values ('julgado', $1, $2, $3, $4, $5, $6) returning id`,
        [`${j.tribunal}${j.numero ? ` ${j.numero}` : ''}`, j.ementa, j.tribunal, j.numero, j.julgado_em, j.link])).rows[0];
    });
  }

  @Delete('biblioteca/:id')
  async apagar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(
        `delete from app.biblioteca b where b.id = $1 and (b.criado_por = app.usuario_atual() or app.papel_atual() in ('socio_admin', 'coordenador')
           or exists (select 1 from app.biblioteca_curadores bc where bc.area::text = ${AREA_DO_ITEM} and bc.curador_id = app.usuario_atual()))`, [id]);
      if (!r.rowCount) throw new NotFoundException('Item não encontrado, ou só quem criou, quem cuida da área e a gestão apagam.');
      return { id };
    });
  }

  /** Texto pronto para colar na peça; conta o uso (os mais usados aparecem primeiro). */
  @Post('biblioteca/:id/usar')
  @HttpCode(200)
  async usar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const i = (await c.query<{ tipo: string; texto: string; tribunal: string | null; numero: string | null; relator: string | null; julgado_em: string | null; link: string | null }>(
        'update app.biblioteca set usos = usos + 1 where id = $1 returning tipo, texto, tribunal, numero, relator, julgado_em::text julgado_em, link', [id])).rows[0];
      if (!i) throw new NotFoundException('Item não encontrado.');
      return { texto: textoParaPeca(i) };
    });
  }
}

/** Julgado vira citação no padrão: a ementa entre aspas e a referência (tribunal, número, relator, data e link). */
export function textoParaPeca(i: { tipo: string; texto: string; tribunal: string | null; numero: string | null; relator: string | null; julgado_em: string | null; link: string | null }) {
  if (i.tipo !== 'julgado') return i.texto.trim();
  const data = i.julgado_em ? `j. ${i.julgado_em.split('-').reverse().join('/')}` : null;
  const ref = [i.tribunal, i.numero, i.relator ? `Rel. ${i.relator}` : null, data].filter(Boolean).join(', ');
  return `"${i.texto.trim()}"\n(${ref}${i.link ? `. Disponível em: ${i.link}` : ''}.)`;
}

