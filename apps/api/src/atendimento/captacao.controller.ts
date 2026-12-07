import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { RelacionamentoService } from '../clientes/relacionamento.service.js';
import { data, inteiro, texto, umDe, uuid } from '../validacao.js';
import { AtendimentoService, hashToken, novoToken } from './atendimento.service.js';
import { registrarSaida } from './conversas.js';

const dinheiro = (v: unknown, campo: string, { obrigatorio = true } = {}): number | null => {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) throw new BadRequestException(`Informe ${campo}.`);
    return null;
  }
  const n = Number(String(v).replace(/[R$\s.]/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 99_999_999) throw new BadRequestException(`${campo} inválido.`);
  return Math.round(n * 100) / 100;
};

interface OpcaoProposta { nome: string; descricao: string | null; entrada: number; parcelas: number; valorParcela: number; exitoPct: number | null }

/**
 * Captação (backlog 305, 308, 309, 311, 312, 313, 319): a proposta de honorários com até três
 * opções e validade, o score do lead, de onde o lead veio, por que se perdeu, os parceiros que
 * indicam e o link de assinatura e de pagamento na própria conversa.
 */
@Controller('captacao')
@UseGuards(ContextoGuard)
export class CaptacaoController {
  constructor(private readonly banco: BancoService, private readonly rel: RelacionamentoService, private readonly servico: AtendimentoService) {}

  // --- 313: proposta de honorários ----------------------------------------------------------------

  @Get('propostas')
  async listar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      itens: (await c.query(
        `select p.id, p.oportunidade_id, o.titulo, pe.nome pessoa, p.opcoes, p.validade::text validade, p.estado,
                p.opcao_aceita, p.enviada_em, p.respondida_em, p.motivo_recusa, u.nome criado_por, p.criado_em
           from app.propostas p
           join app.oportunidades o on o.id = p.oportunidade_id
           join app.pessoas pe on pe.id = o.pessoa_id
           left join app.usuarios u on u.id = p.criado_por
          order by p.criado_em desc limit 200`)).rows,
    }));
  }

  @Post('propostas')
  async criarProposta(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const oportunidadeId = uuid(b.oportunidadeId, 'a oportunidade')!;
    const validade = data(b.validade, 'a validade')!;
    if (validade < new Date().toISOString().slice(0, 10)) throw new BadRequestException('A validade precisa ser hoje ou depois.');
    const bruto = Array.isArray(b.opcoes) ? b.opcoes : [];
    if (!bruto.length || bruto.length > 3) throw new BadRequestException('A proposta tem de uma a três opções.');
    const opcoes: OpcaoProposta[] = bruto.map((o, i) => {
      const x = o as Record<string, unknown>;
      const parcelas = inteiro(x.parcelas ?? 1, `o número de parcelas da opção ${i + 1}`, { min: 1, max: 60 });
      const exito = x.exitoPct === undefined || x.exitoPct === null || x.exitoPct === '' ? null : Number(x.exitoPct);
      if (exito !== null && (!Number.isFinite(exito) || exito <= 0 || exito > 100)) throw new BadRequestException(`O percentual de êxito da opção ${i + 1} é inválido.`);
      return {
        nome: texto(x.nome, `o nome da opção ${i + 1}`, { max: 80 })!,
        descricao: texto(x.descricao, `a descrição da opção ${i + 1}`, { obrigatorio: false, max: 500 }),
        entrada: dinheiro(x.entrada ?? 0, `a entrada da opção ${i + 1}`, { obrigatorio: false }) ?? 0,
        parcelas,
        valorParcela: dinheiro(x.valorParcela ?? 0, `o valor da parcela da opção ${i + 1}`, { obrigatorio: false }) ?? 0,
        exitoPct: exito,
      };
    });
    if (opcoes.some((o) => !o.entrada && !o.valorParcela && !o.exitoPct)) {
      throw new BadRequestException('Cada opção precisa ter entrada, parcela ou percentual de êxito.');
    }
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.oportunidades where id = $1', [oportunidadeId])).rowCount) throw new NotFoundException('Oportunidade não encontrada.');
      const r = await c.query<{ id: string }>(
        `insert into app.propostas (escritorio_id, oportunidade_id, opcoes, validade) values ($1, $2, $3, $4) returning id`,
        [ctx.escritorioId, oportunidadeId, JSON.stringify(opcoes), validade]);
      return { id: r.rows[0]!.id };
    });
  }

  /** Envia a proposta: gera o link público, manda pelo canal e move a oportunidade para "proposta". */
  @Post('propostas/:id/enviar')
  async enviarProposta(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const canal = umDe(b.canal, 'o canal', ['whatsapp', 'email'] as const)!;
    const token = novoToken();
    const d = await this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query<{ oportunidade_id: string; pessoa_id: string; titulo: string; estado: string }>(
        `select p.oportunidade_id, o.pessoa_id, o.titulo, p.estado from app.propostas p
           join app.oportunidades o on o.id = p.oportunidade_id where p.id = $1`, [id])).rows[0];
      if (!p) throw new NotFoundException('Proposta não encontrada.');
      if (p.estado === 'aceita') throw new BadRequestException('Esta proposta já foi aceita.');
      await c.query(`update app.propostas set estado = 'enviada', token_hash = $2, enviada_em = now() where id = $1`, [id, hashToken(token)]);
      await c.query(`update app.oportunidades set etapa = 'proposta' where id = $1 and etapa = 'lead'`, [p.oportunidade_id]);
      return p;
    });
    const endereco = await this.rel.enderecoPublico(ctx.escritorioId);
    const link = `${endereco}/proposta/${token}`;
    const r = await this.rel.enviar(ctx.escritorioId, {
      pessoaId: d.pessoa_id, autorId: ctx.usuarioId, titulo: 'Proposta de honorários',
      texto: `Segue a nossa proposta para ${d.titulo}. Você pode ver as opções e responder aqui: ${link}`,
      canais: [canal],
    });
    return { link, resultado: r };
  }

  /** Quando a proposta é aceita: cliente, contrato e as parcelas no financeiro, de uma vez (308 e 309). */
  @Post('propostas/:id/fechar')
  async fecharProposta(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const opcao = b.opcao === undefined ? null : inteiro(b.opcao, 'a opção', { min: 0, max: 2 });
    return this.banco.comEscritorio(ctx, async (c) => {
      // Fechar cria contrato e parcelas: é dinheiro, e quem não vê o financeiro não faz isso.
      if (!(await c.query<{ pode: boolean }>(`select app.pode('financeiro') pode`)).rows[0]?.pode) {
        throw new ForbiddenException('Fechar a proposta cria o contrato e as parcelas no financeiro. Peça a um sócio ou à coordenação.');
      }
      const p = (await c.query<{ oportunidade_id: string; pessoa_id: string; titulo: string; opcoes: OpcaoProposta[]; opcao_aceita: number | null }>(
        `select p.oportunidade_id, o.pessoa_id, o.titulo, p.opcoes, p.opcao_aceita
           from app.propostas p join app.oportunidades o on o.id = p.oportunidade_id where p.id = $1`, [id])).rows[0];
      if (!p) throw new NotFoundException('Proposta não encontrada.');
      const i = opcao ?? p.opcao_aceita ?? 0;
      const o = p.opcoes[i];
      if (!o) throw new BadRequestException('Opção inexistente nesta proposta.');
      await c.query(`update app.propostas set estado = 'aceita', opcao_aceita = $2, respondida_em = coalesce(respondida_em, now()) where id = $1`, [id, i]);
      await c.query(`update app.oportunidades set etapa = 'fechado', fechado_em = coalesce(fechado_em, now()) where id = $1`, [p.oportunidade_id]);
      await c.query('update app.pessoas set eh_cliente = true, ativo = true where id = $1', [p.pessoa_id]);
      const contrato = (await c.query<{ id: string }>(
        `insert into app.contratos_honorarios (escritorio_id, pessoa_id, tipo, descricao, valor, percentual_exito, criado_por)
         values ($1, $2, $3, $4, $5, $6, app.usuario_atual()) returning id`,
        [ctx.escritorioId, p.pessoa_id, o.exitoPct && !o.entrada && !o.valorParcela ? 'exito' : 'fixo',
          `${p.titulo} — ${o.nome}`.slice(0, 300), o.entrada + o.valorParcela * o.parcelas || null, o.exitoPct])).rows[0]!;
      // Entrada e parcelas como receita a receber: a cobrança (link, boleto, Pix) é a do financeiro.
      const lancamentos: string[] = [];
      const hoje = new Date();
      const vencimento = (meses: number) => {
        const d = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() + meses, hoje.getUTCDate()));
        return d.toISOString().slice(0, 10);
      };
      if (o.entrada > 0) {
        lancamentos.push((await c.query<{ id: string }>(
          `insert into app.lancamentos (escritorio_id, natureza, categoria, descricao, valor, vencimento, pessoa_id, contrato_id, criado_por)
           values ($1, 'receita', 'honorarios', $2, $3, $4, $5, $6, app.usuario_atual()) returning id`,
          [ctx.escritorioId, `Entrada — ${p.titulo}`.slice(0, 300), o.entrada, vencimento(0), p.pessoa_id, contrato.id])).rows[0]!.id);
      }
      for (let n = 1; n <= o.parcelas && o.valorParcela > 0; n++) {
        lancamentos.push((await c.query<{ id: string }>(
          `insert into app.lancamentos (escritorio_id, natureza, categoria, descricao, valor, vencimento, pessoa_id, contrato_id, parcela, parcelas, criado_por)
           values ($1, 'receita', 'honorarios', $2, $3, $4, $5, $6, $7, $8, app.usuario_atual()) returning id`,
          [ctx.escritorioId, `${p.titulo} — parcela ${n}/${o.parcelas}`.slice(0, 300), o.valorParcela, vencimento(n), p.pessoa_id, contrato.id, n, o.parcelas])).rows[0]!.id);
      }
      // 319: a comissão do parceiro que indicou nasce como despesa a pagar.
      const ind = (await c.query<{ id: string; parceiro: string; pct: string; pessoa_id: string }>(
        `select i.id, pe.nome parceiro, i.comissao_pct::text pct, pa.pessoa_id
           from app.indicacoes i join app.parceiros pa on pa.id = i.parceiro_id join app.pessoas pe on pe.id = pa.pessoa_id
          where i.oportunidade_id = $1 and i.lancamento_id is null`, [p.oportunidade_id])).rows[0];
      let comissao: string | null = null;
      if (ind) {
        const base = o.entrada + o.valorParcela * o.parcelas;
        const valor = Math.round(base * Number(ind.pct)) / 100;
        if (valor > 0) {
          comissao = (await c.query<{ id: string }>(
            `insert into app.lancamentos (escritorio_id, natureza, categoria, descricao, valor, vencimento, pessoa_id, criado_por)
             values ($1, 'despesa', 'outros', $2, $3, $4, $5, app.usuario_atual()) returning id`,
            [ctx.escritorioId, `Comissão de indicação — ${ind.parceiro}`.slice(0, 300), valor, vencimento(1), ind.pessoa_id])).rows[0]!.id;
          await c.query('update app.indicacoes set comissao_valor = $2, lancamento_id = $3 where id = $1', [ind.id, valor, comissao]);
        }
      }
      return { contratoId: contrato.id, lancamentos, comissaoId: comissao };
    });
  }

  /** Recusa registrada por quem atende (quando a pessoa avisa por telefone, não pelo link). */
  @Patch('propostas/:id')
  async mexerProposta(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const estado = umDe(b.estado, 'o estado', ['recusada', 'vencida'] as const)!;
    const motivo = texto(b.motivoRecusa, 'o motivo', { obrigatorio: estado === 'recusada', max: 500 });
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('update app.propostas set estado = $2, motivo_recusa = $3, respondida_em = now() where id = $1 returning id', [id, estado, motivo]);
      if (!r.rowCount) throw new NotFoundException('Proposta não encontrada.');
      return { id };
    });
  }

  // --- 308 e 309: link de assinatura e de pagamento na conversa ---------------------------------

  /**
   * Manda na conversa um link que já existe no SciAdv: o da assinatura do contrato (ZapSign) ou o
   * da cobrança (Asaas). Não cria nada, só leva o link para onde a pessoa está falando.
   */
  @Post('conversas/:id/link')
  async mandarLink(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o tipo do link', ['assinatura', 'cobranca'] as const)!;
    const alvo = uuid(b.alvoId, tipo === 'assinatura' ? 'a assinatura' : 'a cobrança')!;
    const d = await this.banco.comEscritorio(ctx, async (c) => {
      const cv = (await c.query<{ pessoa_id: string; canal: string }>('select pessoa_id, canal from app.conversas where id = $1', [id])).rows[0];
      if (!cv) throw new NotFoundException('Conversa não encontrada.');
      const link = tipo === 'assinatura'
        ? (await c.query<{ l: string | null }>(
          `select (signatarios->0->>'link') l from app.assinaturas where id = $1 and status = 'pendente'`, [alvo])).rows[0]?.l
        : (await c.query<{ l: string | null }>(
          `select coalesce(link, link_boleto) l from app.cobrancas where id = $1`, [alvo])).rows[0]?.l;
      if (!link) throw new BadRequestException(tipo === 'assinatura' ? 'Esta assinatura não tem link para enviar.' : 'Esta cobrança não tem link para enviar.');
      return { ...cv, link };
    });
    const texto1 = tipo === 'assinatura'
      ? `Para assinar o contrato, é só abrir este link: ${d.link}`
      : `Para pagar, use este link: ${d.link}`;
    if (d.canal === 'whatsapp' || d.canal === 'email' || d.canal === 'portal') {
      const r = await this.rel.enviar(ctx.escritorioId, {
        pessoaId: d.pessoa_id, autorId: ctx.usuarioId, titulo: tipo === 'assinatura' ? 'Contrato para assinar' : 'Pagamento',
        texto: texto1, canais: [d.canal], conversaId: id,
      });
      return { link: d.link, resultado: r };
    }
    await this.banco.comEscritorio(ctx, (c) => registrarSaida(c, ctx.escritorioId, {
      pessoaId: d.pessoa_id, canal: d.canal as 'telefone', texto: texto1, autorId: ctx.usuarioId, conversaId: id,
    }));
    return { link: d.link, resultado: [{ canal: d.canal, ok: true }] };
  }

  // --- 312: score do lead -------------------------------------------------------------------------

  @Post('oportunidades/:id/score')
  @HttpCode(200)
  async score(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.banco.comEscritorio(ctx, (c) => this.servico.calcularScore(c, ctx.escritorioId, id));
    if (!r) throw new NotFoundException('Oportunidade não encontrada.');
    return r;
  }

  // --- 305 e 311: de onde vem e por que se perde -------------------------------------------------

  @Patch('oportunidades/:id/origem')
  async origem(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const campos = ['campanha', 'anuncio', 'utm_source', 'utm_medium', 'utm_campaign', 'termo', 'pagina', 'canal'] as const;
    const detalhe: Record<string, string> = {};
    for (const k of campos) {
      const v = texto((b as Record<string, unknown>)[k], k, { obrigatorio: false, max: 200 });
      if (v) detalhe[k] = v;
    }
    if (!Object.keys(detalhe).length) throw new BadRequestException('Informe pelo menos um dado da origem.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('update app.oportunidades set origem_detalhe = coalesce(origem_detalhe, \'{}\'::jsonb) || $2::jsonb where id = $1 returning id',
        [id, JSON.stringify(detalhe)]);
      if (!r.rowCount) throw new NotFoundException('Oportunidade não encontrada.');
      return { id, origem: detalhe };
    });
  }

  /** O que mais faz perder caso, e o que mais traz caso: os dois no mesmo relatório. */
  @Get('relatorio')
  async relatorio(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const janela = inteiro(dias ?? 180, 'os dias', { min: 7, max: 1095 });
    return this.banco.comEscritorio(ctx, async (c) => ({
      janela,
      perdas: (await c.query(
        `select coalesce(nullif(trim(motivo_perda), ''), 'não informado') motivo, count(*)::int total,
                coalesce(sum(valor_estimado), 0)::text valor
           from app.oportunidades where etapa = 'perdido' and atualizado_em > now() - make_interval(days => $1)
          group by 1 order by 2 desc limit 20`, [janela])).rows,
      origens: (await c.query(
        `select coalesce(origem, 'nao_informada') origem,
                coalesce(origem_detalhe->>'campanha', origem_detalhe->>'utm_campaign', '—') campanha,
                count(*)::int total, count(*) filter (where etapa = 'fechado')::int fechados,
                coalesce(sum(valor_estimado) filter (where etapa = 'fechado'), 0)::text valor_fechado
           from app.oportunidades where criado_em > now() - make_interval(days => $1)
          group by 1, 2 order by 3 desc limit 50`, [janela])).rows,
      propostas: (await c.query<{ enviadas: number; aceitas: number; recusadas: number; vencidas: number }>(
        `select count(*) filter (where estado <> 'rascunho')::int enviadas,
                count(*) filter (where estado = 'aceita')::int aceitas,
                count(*) filter (where estado = 'recusada')::int recusadas,
                count(*) filter (where estado = 'vencida')::int vencidas
           from app.propostas where criado_em > now() - make_interval(days => $1)`, [janela])).rows[0]!,
      avaliacoes: (await c.query<{ respostas: number; media: string | null }>(
        `select count(*) filter (where respondida_em is not null)::int respostas, avg(nota)::numeric(3,2)::text media
           from app.avaliacoes_atendimento where enviada_em > now() - make_interval(days => $1)`, [janela])).rows[0]!,
    }));
  }

  // --- 319: parceiros e indicações ---------------------------------------------------------------

  @Get('parceiros')
  async parceiros(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      itens: (await c.query(
        `select pa.id, pa.pessoa_id, pe.nome, pe.telefone, pe.email, pa.comissao_pct::text comissao_pct, pa.observacao, pa.ativo,
                (select count(*)::int from app.indicacoes i where i.parceiro_id = pa.id) indicacoes,
                (select count(*)::int from app.indicacoes i join app.oportunidades o on o.id = i.oportunidade_id
                  where i.parceiro_id = pa.id and o.etapa = 'fechado') fechadas
           from app.parceiros pa join app.pessoas pe on pe.id = pa.pessoa_id order by pe.nome`)).rows,
    }));
  }

  @Post('parceiros')
  async novoParceiro(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const pessoaId = uuid(b.pessoaId, 'a pessoa')!;
    const pct = Number(b.comissaoPct ?? 0);
    if (!Number.isFinite(pct) || pct < 0 || pct > 50) throw new BadRequestException('A comissão vai de 0 a 50%.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query<{ id: string }>(
        `insert into app.parceiros (escritorio_id, pessoa_id, comissao_pct, observacao) values ($1, $2, $3, $4)
         on conflict (escritorio_id, pessoa_id) do update set comissao_pct = $3, observacao = $4, ativo = true returning id`,
        [ctx.escritorioId, pessoaId, pct, texto(b.observacao, 'a observação', { obrigatorio: false, max: 500 })]);
      return { id: r.rows[0]!.id };
    });
  }

  /** Liga a indicação ao lead: a comissão é calculada quando a proposta é fechada. */
  @Post('indicacoes')
  async indicar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const parceiroId = uuid(b.parceiroId, 'o parceiro')!;
    const oportunidadeId = uuid(b.oportunidadeId, 'a oportunidade')!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const pct = (await c.query<{ p: string }>('select comissao_pct::text p from app.parceiros where id = $1 and ativo', [parceiroId])).rows[0];
      if (!pct) throw new NotFoundException('Parceiro não encontrado.');
      const r = await c.query<{ id: string }>(
        `insert into app.indicacoes (escritorio_id, parceiro_id, oportunidade_id, comissao_pct) values ($1, $2, $3, $4)
         on conflict (escritorio_id, oportunidade_id) do update set parceiro_id = $2, comissao_pct = $4 returning id`,
        [ctx.escritorioId, parceiroId, oportunidadeId, Number(pct.p)]);
      await c.query(`update app.oportunidades set origem = 'parceiro' where id = $1 and origem is null`, [oportunidadeId]);
      return { id: r.rows[0]!.id };
    });
  }

  @Get('indicacoes')
  async indicacoes(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      itens: (await c.query(
        `select i.id, pe.nome parceiro, o.titulo, o.etapa, i.comissao_pct::text comissao_pct, i.comissao_valor::text comissao_valor,
                i.lancamento_id, l.pago_em::text pago_em, i.criado_em
           from app.indicacoes i
           join app.parceiros pa on pa.id = i.parceiro_id join app.pessoas pe on pe.id = pa.pessoa_id
           join app.oportunidades o on o.id = i.oportunidade_id
           left join app.lancamentos l on l.id = i.lancamento_id
          order by i.criado_em desc limit 200`)).rows,
    }));
  }
}
