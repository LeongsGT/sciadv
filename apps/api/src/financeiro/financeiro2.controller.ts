import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type pg from 'pg';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { data, texto, umDe, uuid } from '../validacao.js';
import { conciliacaoAutomatica, csvContabil, mesesAPartir, montarDre, PLANO_PADRAO, projetarFluxo, sugerirConciliacao, validarRateio,
  type CandidatoConciliacao, type LancamentoContabil } from './analise.js';
import { Asaas } from './asaas.js';
import { amigavel, comGestao, configAsaas } from './cobrancas.service.js';
import { dinheiro } from './financeiro.controller.js';
import { FinanceiroRotinasService } from './financeiro-rotinas.service.js';
import { decodificarOfx, lerOfx } from './ofx.js';
import { lerRegua } from './regua.js';

const CATEGORIAS = ['honorarios', 'exito', 'sucumbencia', 'reembolso', 'custas', 'pericia', 'deslocamento', 'copias', 'aluguel',
  'salarios', 'impostos', 'sistemas', 'tarifas', 'outros'] as const;
const FORMAS = ['pix', 'boleto', 'transferencia', 'dinheiro', 'cartao', 'cheque', 'outro'] as const;
const AREAS = ['civel', 'trabalhista', 'previdenciario', 'tributario', 'criminal', 'familia', 'consumidor', 'administrativo', 'empresarial', 'outra'] as const;
const FIXAS = ['aluguel', 'salarios', 'sistemas', 'impostos'];
const centavos = (v: unknown) => Math.round(Number(v ?? 0) * 100);

/**
 * Financeiro, segunda rodada (backlog 171 a 180): conciliação bancária, DRE e fluxo projetado,
 * honorários previstos, régua de cobrança, faturamento por horas, centros de custo, metas,
 * exportação ao contador, mensalidade recorrente no Asaas e adiantamentos do cliente.
 */
@Controller()
@UseGuards(ContextoGuard)
export class Financeiro2Controller {
  constructor(private readonly banco: BancoService, private readonly rotinas: FinanceiroRotinasService) {}

  private gestao<T>(ctx: ContextoRequisicao, fn: (c: pg.PoolClient) => Promise<T>) {
    return comGestao(this.banco, ctx, fn);
  }

  private async hoje(c: pg.PoolClient) {
    return (await c.query<{ d: string }>('select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;
  }

  /** Baixa igual à da tela (gera os repasses da divisão de honorários). */
  private async baixar(c: pg.PoolClient, id: string, pagoEm: string, valor: number, forma: string) {
    const r = await c.query(
      `update app.lancamentos set pago_em = $2, valor_pago = $3, forma_pagamento = $4
        where id = $1 and pago_em is null and cancelado_em is null`, [id, pagoEm, valor, forma]);
    if (!r.rowCount) throw new BadRequestException('O lançamento já está baixado ou foi cancelado.');
    await c.query('select app.gerar_repasses($1)', [id]);
  }

  // --- 171: extrato e conciliação ---------------------------------------------------------------

  private async candidatos(c: pg.PoolClient, de: string, ate: string): Promise<CandidatoConciliacao[]> {
    return (await c.query<CandidatoConciliacao>(
      `select l.id, l.natureza::text natureza, l.valor::float8 valor, l.vencimento::text vencimento, l.pago_em::text pago_em,
              l.valor_pago::float8 valor_pago, l.descricao, pe.nome pessoa
         from app.lancamentos l left join app.pessoas pe on pe.id = l.pessoa_id
        where l.cancelado_em is null
          and (l.pago_em is null and l.vencimento between $1::date - 45 and $2::date + 45 or l.pago_em between $1::date - 5 and $2::date + 5)
          and not exists (select 1 from app.extrato_itens x where x.lancamento_id = l.id)`, [de, ate])).rows;
  }

  @Post('financeiro/extrato')
  async importarExtrato(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const dados = Buffer.from(typeof b.arquivoBase64 === 'string' ? b.arquivoBase64 : '', 'base64');
    if (!dados.length) throw new BadRequestException('Escolha o arquivo OFX do extrato.');
    if (dados.length > 10 * 1024 * 1024) throw new BadRequestException('O extrato pode ter no máximo 10 MB.');
    let extrato: ReturnType<typeof lerOfx>;
    try {
      extrato = lerOfx(decodificarOfx(dados));
    } catch (erro) {
      throw new BadRequestException((erro as Error).message);
    }
    if (!extrato.itens.length) throw new BadRequestException('O extrato não tem movimentações.');
    return this.gestao(ctx, async (c) => {
      let novos = 0;
      for (const i of extrato.itens) {
        const r = await c.query(
          `insert into app.extrato_itens (conta, fitid, data, valor, descricao) values ($1, $2, $3, $4, $5)
           on conflict (escritorio_id, conta, fitid) do nothing`, [extrato.conta, i.fitid, i.data, i.valor, i.descricao]);
        novos += r.rowCount ?? 0;
      }
      // Casamento automático só do que já estava baixado (mesmo valor e data, um candidato só).
      const datas = extrato.itens.map((i) => i.data).sort();
      const cands = await this.candidatos(c, datas[0]!, datas[datas.length - 1]!);
      const pendentes = (await c.query<{ id: string; data: string; valor: number; descricao: string }>(
        `select id, data::text data, valor::float8 valor, descricao from app.extrato_itens where situacao = 'pendente' and conta = $1`, [extrato.conta])).rows;
      let automaticos = 0;
      const usados = new Set<string>();
      for (const p of pendentes) {
        const alvo = conciliacaoAutomatica(sugerirConciliacao(p, cands.filter((x) => !usados.has(x.id))));
        if (!alvo) continue;
        usados.add(alvo);
        await c.query(`update app.extrato_itens set lancamento_id = $2, situacao = 'conciliado', conciliado_em = now(), conciliado_por = app.usuario_atual() where id = $1`, [p.id, alvo]);
        automaticos++;
      }
      return { conta: extrato.conta, itens: extrato.itens.length, novos, repetidos: extrato.itens.length - novos, automaticos, saldo: extrato.saldo };
    });
  }

  @Get('financeiro/extrato')
  async extrato(@Contexto() ctx: ContextoRequisicao, @Query('situacao') situacao = 'pendente') {
    const s = umDe(situacao, 'a situação', ['pendente', 'conciliado', 'ignorado', 'todos'] as const)!;
    return this.gestao(ctx, async (c) => {
      const itens = (await c.query<{ id: string; conta: string; data: string; valor: number; descricao: string; situacao: string; lancamento_id: string | null; lancamento: string | null }>(
        `select x.id, x.conta, x.data::text data, x.valor::float8 valor, x.descricao, x.situacao, x.lancamento_id, l.descricao lancamento
           from app.extrato_itens x left join app.lancamentos l on l.id = x.lancamento_id
          where ($1 = 'todos' or x.situacao = $1) order by x.data desc, x.valor desc limit 300`, [s])).rows;
      if (s !== 'pendente' || !itens.length) return { itens: itens.map((i) => ({ ...i, sugestoes: [] })) };
      const datas = itens.map((i) => i.data).sort();
      const cands = await this.candidatos(c, datas[0]!, datas[datas.length - 1]!);
      const porId = new Map(cands.map((x) => [x.id, x]));
      return {
        itens: itens.map((i) => ({
          ...i,
          sugestoes: sugerirConciliacao(i, cands).map((sg) => {
            const l = porId.get(sg.id)!;
            return { ...sg, descricao: l.descricao, pessoa: l.pessoa, vencimento: l.vencimento, pago_em: l.pago_em };
          }),
        })),
      };
    });
  }

  /** Concilia com um lançamento: se ele está em aberto, dá a baixa com a data e o valor do banco. */
  @Post('financeiro/extrato/:id/conciliar')
  @HttpCode(200)
  async conciliar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const lancamentoId = uuid(b.lancamentoId, 'o lançamento')!;
    return this.gestao(ctx, async (c) => {
      const x = (await c.query<{ data: string; valor: string; situacao: string }>('select data::text data, valor, situacao from app.extrato_itens where id = $1', [id])).rows[0];
      if (!x) throw new NotFoundException('Item do extrato não encontrado.');
      if (x.situacao !== 'pendente') throw new BadRequestException('Este item do extrato já foi tratado.');
      const l = (await c.query<{ natureza: string; valor: string; pago_em: string | null; valor_pago: string | null; cancelado_em: string | null }>(
        'select natureza::text natureza, valor, pago_em::text pago_em, valor_pago, cancelado_em from app.lancamentos where id = $1', [lancamentoId])).rows[0];
      if (!l || l.cancelado_em) throw new NotFoundException('Lançamento não encontrado.');
      if ((Number(x.valor) > 0) !== (l.natureza === 'receita')) throw new BadRequestException('Entrada no banco casa com receita; saída, com despesa.');
      if ((await c.query('select 1 from app.extrato_itens where lancamento_id = $1', [lancamentoId])).rowCount) {
        throw new BadRequestException('Este lançamento já está conciliado com outro item do extrato.');
      }
      if (!l.pago_em) await this.baixar(c, lancamentoId, x.data, Math.abs(Number(x.valor)), 'transferencia');
      else if (centavos(l.valor_pago) !== centavos(Math.abs(Number(x.valor)))) {
        throw new BadRequestException('O valor baixado no lançamento é diferente do valor no banco. Corrija a baixa antes.');
      }
      await c.query(`update app.extrato_itens set lancamento_id = $2, situacao = 'conciliado', conciliado_em = now(), conciliado_por = app.usuario_atual() where id = $1`, [id, lancamentoId]);
      return { id, lancamentoId, baixado: !l.pago_em };
    });
  }

  /** Lança e concilia de uma vez o que não tinha lançamento (tarifa, rendimento, despesa esquecida). */
  @Post('financeiro/extrato/:id/lancar')
  async lancarDoExtrato(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const categoria = umDe(b.categoria, 'a categoria', CATEGORIAS)!;
    const descricao = texto(b.descricao, 'a descrição', { obrigatorio: false, max: 300 });
    return this.gestao(ctx, async (c) => {
      const x = (await c.query<{ data: string; valor: string; descricao: string; situacao: string }>('select data::text data, valor, descricao, situacao from app.extrato_itens where id = $1', [id])).rows[0];
      if (!x) throw new NotFoundException('Item do extrato não encontrado.');
      if (x.situacao !== 'pendente') throw new BadRequestException('Este item do extrato já foi tratado.');
      const valor = Math.abs(Number(x.valor));
      const l = (await c.query<{ id: string }>(
        `insert into app.lancamentos (natureza, categoria, descricao, valor, vencimento, pago_em, valor_pago, forma_pagamento, criado_por)
         values ($1, $2, $3, $4, $5, $5, $4, 'transferencia', app.usuario_atual()) returning id`,
        [Number(x.valor) > 0 ? 'receita' : 'despesa', categoria, (descricao ?? x.descricao) || 'Movimento do extrato', valor, x.data])).rows[0]!;
      await c.query(`update app.extrato_itens set lancamento_id = $2, situacao = 'conciliado', conciliado_em = now(), conciliado_por = app.usuario_atual() where id = $1`, [id, l.id]);
      return { id, lancamentoId: l.id };
    });
  }

  @Post('financeiro/extrato/:id/ignorar')
  @HttpCode(200)
  async ignorar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const desfazer = b.desfazer === true;
    return this.gestao(ctx, async (c) => {
      const r = await c.query(
        `update app.extrato_itens set situacao = $2, lancamento_id = null, conciliado_em = case when $2 = 'pendente' then null else now() end,
                conciliado_por = case when $2 = 'pendente' then null else app.usuario_atual() end
          where id = $1 and situacao = $3`, [id, desfazer ? 'pendente' : 'ignorado', desfazer ? 'ignorado' : 'pendente']);
      if (!r.rowCount) throw new BadRequestException('Este item do extrato não está nessa situação.');
      return { id };
    });
  }

  // --- 172: DRE e fluxo de caixa projetado --------------------------------------------------------

  @Get('financeiro/dre')
  async dre(@Contexto() ctx: ContextoRequisicao, @Query('ano') ano?: string) {
    return this.gestao(ctx, async (c) => {
      const a = ano && /^\d{4}$/.test(ano) ? ano : (await this.hoje(c)).slice(0, 4);
      const meses = mesesAPartir(`${a}-01`, 12);
      const pagos = (await c.query<{ natureza: 'receita' | 'despesa'; categoria: string; valor: number; mes: string }>(
        `select natureza::text natureza, categoria, valor_pago::float8 valor, to_char(pago_em, 'YYYY-MM') mes
           from app.lancamentos where cancelado_em is null and pago_em is not null and extract(year from pago_em) = $1
             and categoria not in ('repasse')`, [Number(a)])).rows;
      // Repasses de honorários a sócios e correspondentes saem como despesa própria da DRE.
      const repasses = (await c.query<{ valor: number; mes: string }>(
        `select valor_pago::float8 valor, to_char(pago_em, 'YYYY-MM') mes from app.lancamentos
          where cancelado_em is null and pago_em is not null and categoria = 'repasse' and extract(year from pago_em) = $1`, [Number(a)])).rows;
      return { ano: Number(a), ...montarDre([...pagos, ...repasses.map((r) => ({ natureza: 'despesa' as const, categoria: 'repasse', ...r }))], meses) };
    });
  }

  @Get('financeiro/fluxo-projetado')
  async fluxo(@Contexto() ctx: ContextoRequisicao, @Query('saldo') saldo?: string) {
    const saldoInicial = saldo ? Number(saldo.replace(/\./g, '').replace(',', '.')) : 0;
    if (!Number.isFinite(saldoInicial)) throw new BadRequestException('Saldo inicial inválido.');
    return this.gestao(ctx, async (c) => {
      const hoje = await this.hoje(c);
      const meses = mesesAPartir(hoje.slice(0, 7), 12);
      const abertos = (await c.query<{ natureza: 'receita' | 'despesa'; valor: number; mes: string; vencido: boolean }>(
        `select natureza::text natureza, valor::float8 valor, to_char(vencimento, 'YYYY-MM') mes, vencimento < $1::date vencido
           from app.lancamentos where cancelado_em is null and pago_em is null and vencimento < $1::date + 400`, [hoje])).rows;
      const mensais = (await c.query<{ valor: number; mesesLancados: string[] }>(
        `select k.valor::float8 valor,
                coalesce((select array_agg(distinct to_char(l.vencimento, 'YYYY-MM')) from app.lancamentos l where l.contrato_id = k.id and l.cancelado_em is null), '{}') "mesesLancados"
           from app.contratos_honorarios k where k.status = 'ativo' and k.tipo = 'mensal' and k.valor is not null`)).rows;
      const previstos = (await c.query<{ valor: number; chance: number | null; mes: string | null }>(
        `select h.valor::float8 valor, p.chance_exito chance, to_char(h.previsto_para, 'YYYY-MM') mes
           from app.honorarios_previstos h join app.processos p on p.id = h.processo_id where h.status = 'previsto'`)).rows;
      const fixas = (await c.query<{ media: number }>(
        `select coalesce(sum(valor_pago), 0)::float8 / 3 media from app.lancamentos
          where cancelado_em is null and natureza = 'despesa' and categoria = any($2) and pago_em >= date_trunc('month', $1::date) - interval '3 months'
            and pago_em < date_trunc('month', $1::date)`, [hoje, FIXAS])).rows[0]!.media;
      return { hoje, saldoInicial, ...projetarFluxo(meses, { abertos, mensais, previstos, fixasUltimos3Meses: Math.round(fixas * 100) / 100, saldoInicial }) };
    });
  }

  // --- 173: honorários de êxito e sucumbência previstos -----------------------------------------

  @Post('processos/:id/honorarios-previstos')
  async prever(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) processoId: string, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o tipo', ['exito', 'sucumbencia'] as const)!;
    const base = dinheiro(b.base, 'a base de cálculo', { obrigatorio: false });
    const percentual = b.percentual === undefined || b.percentual === '' ? null : Number(String(b.percentual).replace(',', '.'));
    if (percentual !== null && !(percentual > 0 && percentual <= 100)) throw new BadRequestException('Percentual inválido.');
    let valor = dinheiro(b.valor, 'o valor', { obrigatorio: false });
    if (!valor && base && percentual) valor = Math.round(base * percentual) / 100;
    if (!valor) throw new BadRequestException('Informe o valor ou a base e o percentual.');
    const previstoPara = data(b.previstoPara, 'a data prevista', { obrigatorio: false });
    const observacoes = texto(b.observacoes, 'as observações', { obrigatorio: false, max: 1000 });
    return this.gestao(ctx, async (c) => {
      if (!(await c.query('select 1 from app.processos where id = $1', [processoId])).rowCount) throw new NotFoundException('Processo não encontrado.');
      // Êxito: paga o cliente (pelo contrato de êxito do processo, se houver). Sucumbência: a parte contrária.
      const contrato = tipo === 'exito' ? (await c.query<{ id: string; pessoa_id: string }>(
        `select id, pessoa_id from app.contratos_honorarios where processo_id = $1 and status = 'ativo' and tipo in ('exito', 'misto') order by criado_em desc limit 1`, [processoId])).rows[0] : undefined;
      const cliente = (await c.query<{ pessoa_id: string | null }>(
        'select pessoa_id from app.processo_partes where processo_id = $1 and eh_cliente and pessoa_id is not null order by nome limit 1', [processoId])).rows[0]?.pessoa_id ?? null;
      const r = (await c.query<{ id: string }>(
        `insert into app.honorarios_previstos (processo_id, contrato_id, pessoa_id, tipo, base, percentual, valor, previsto_para, observacoes)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
        [processoId, contrato?.id ?? null, tipo === 'exito' ? contrato?.pessoa_id ?? cliente : null, tipo, base, percentual, valor, previstoPara, observacoes])).rows[0]!;
      return { id: r.id, valor };
    });
  }

  @Get('financeiro/honorarios-previstos')
  async previstos(@Contexto() ctx: ContextoRequisicao, @Query('processoId') processoId?: string) {
    const p = uuid(processoId, 'o processo', { obrigatorio: false });
    return this.gestao(ctx, async (c) => (await c.query(
      `select h.id, h.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, h.tipo, h.base, h.percentual, h.valor, h.previsto_para::text previsto_para,
              h.observacoes, pr.chance_exito, pr.risco::text risco, round(h.valor * coalesce(pr.chance_exito, 50) / 100, 2) ponderado,
              case when h.status = 'lancado' and l.pago_em is not null then 'recebido'
                   when h.status = 'lancado' and l.cancelado_em is not null then 'previsto' else h.status end situacao,
              h.lancamento_id, l.vencimento::text vencimento, l.pago_em::text recebido_em, l.valor_pago,
              coalesce(pe.nome, (select string_agg(pp.nome, ', ') from app.processo_partes pp where pp.processo_id = h.processo_id and pp.eh_cliente)) cliente
         from app.honorarios_previstos h join app.processos pr on pr.id = h.processo_id
         left join app.lancamentos l on l.id = h.lancamento_id left join app.pessoas pe on pe.id = h.pessoa_id
        where ($1::uuid is null or h.processo_id = $1)
        order by (h.status = 'previsto') desc, h.previsto_para nulls last, h.criado_em desc limit 300`, [p])).rows);
  }

  /** Ganhou: vira receita (êxito ou sucumbência) com vencimento, e passa a ser acompanhada até o recebimento. */
  @Post('financeiro/honorarios-previstos/:id/lancar')
  async lancarPrevisto(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const vencimento = data(b.vencimento, 'o vencimento')!;
    const valor = dinheiro(b.valor, 'o valor', { obrigatorio: false });
    return this.gestao(ctx, async (c) => {
      const h = (await c.query<{ processo_id: string; contrato_id: string | null; pessoa_id: string | null; tipo: string; valor: string; status: string; lanc_cancelado: boolean | null; numero: string }>(
        `select h.processo_id, h.contrato_id, h.pessoa_id, h.tipo, h.valor, h.status, l.cancelado_em is not null lanc_cancelado, app.cnj_formatar(p.numero_cnj) numero
           from app.honorarios_previstos h join app.processos p on p.id = h.processo_id left join app.lancamentos l on l.id = h.lancamento_id where h.id = $1`, [id])).rows[0];
      if (!h) throw new NotFoundException('Previsão não encontrada.');
      if (h.status === 'perdido' || (h.status === 'lancado' && !h.lanc_cancelado)) throw new BadRequestException('Esta previsão já foi lançada ou dada como perdida.');
      const l = (await c.query<{ id: string }>(
        `insert into app.lancamentos (natureza, categoria, descricao, valor, vencimento, pessoa_id, processo_id, contrato_id, criado_por)
         values ('receita', $1, $2, $3, $4, $5, $6, $7, app.usuario_atual()) returning id`,
        [h.tipo, `${h.tipo === 'exito' ? 'Honorários de êxito' : 'Honorários de sucumbência'} - processo ${h.numero}`, valor ?? Number(h.valor),
          vencimento, h.pessoa_id, h.processo_id, h.contrato_id])).rows[0]!;
      await c.query(`update app.honorarios_previstos set status = 'lancado', lancamento_id = $2 where id = $1`, [id, l.id]);
      return { id, lancamentoId: l.id };
    });
  }

  @Post('financeiro/honorarios-previstos/:id/perdido')
  @HttpCode(200)
  async perdido(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.gestao(ctx, async (c) => {
      const r = await c.query(`update app.honorarios_previstos set status = 'perdido' where id = $1 and status = 'previsto'`, [id]);
      if (!r.rowCount) throw new BadRequestException('Só uma previsão ainda não lançada pode ser dada como perdida.');
      return { id };
    });
  }

  // --- 174: régua de cobrança -----------------------------------------------------------------

  @Get('financeiro/regua')
  async regua(@Contexto() ctx: ContextoRequisicao) {
    return this.gestao(ctx, async (c) => {
      const r = lerRegua((await c.query<{ r: unknown }>('select regua_cobranca r from app.escritorios where id = app.tenant_atual()')).rows[0]!.r);
      const enviados = (await c.query(
        `select lc.dia, lc.canal, lc.enviado_em, lc.erro, l.descricao, l.valor, l.vencimento::text vencimento, pe.nome cliente
           from app.lembretes_cobranca lc join app.lancamentos l on l.id = lc.lancamento_id left join app.pessoas pe on pe.id = l.pessoa_id
          order by lc.criado_em desc limit 50`)).rows;
      return { ...r, enviados };
    });
  }

  @Put('financeiro/regua')
  async definirRegua(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const dias = (Array.isArray(b.dias) ? b.dias : String(b.dias ?? '').split(/[,;\s]+/)).filter((x) => x !== '').map(Number);
    if (dias.some((d) => !Number.isInteger(d) || d < -30 || d > 90)) throw new BadRequestException('Use dias entre -30 (antes do vencimento) e 90 (depois).');
    const regua = lerRegua({ ativa: b.ativa === true || b.ativa === 'on', dias, email: b.email === true || b.email === 'on', whatsapp: b.whatsapp === true || b.whatsapp === 'on' });
    if (regua.ativa && !regua.dias.length) throw new BadRequestException('Informe ao menos um dia da régua.');
    if (regua.ativa && !regua.email && !regua.whatsapp) throw new BadRequestException('Escolha e-mail, WhatsApp ou os dois.');
    return this.gestao(ctx, async (c) => {
      await c.query('update app.escritorios set regua_cobranca = $1 where id = app.tenant_atual()', [JSON.stringify(regua)]);
      return regua;
    });
  }

  /** "Enviar agora" na tela: roda a régua deste escritório sem esperar o horário comercial. */
  @Post('financeiro/regua/executar')
  @HttpCode(200)
  async executarRegua(@Contexto() ctx: ContextoRequisicao) {
    await this.gestao(ctx, async () => undefined);
    return { enviados: await this.rotinas.regua({ escritorioId: ctx.escritorioId, qualquerHora: true }) };
  }

  // --- 175: faturamento por horas -------------------------------------------------------------

  @Get('financeiro/valores-hora')
  async valoresHora(@Contexto() ctx: ContextoRequisicao) {
    return this.gestao(ctx, async (c) => (await c.query(
      `select u.id usuario_id, u.nome, v.valor from app.usuarios u left join app.valores_hora v on v.usuario_id = u.id
        where u.ativo order by u.nome`)).rows);
  }

  @Put('financeiro/valores-hora')
  async definirValoresHora(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const lista = Array.isArray(b.valores) ? b.valores as Record<string, unknown>[] : [];
    const valores = lista.map((v) => ({ usuarioId: uuid(v.usuarioId, 'a pessoa')!, valor: dinheiro(v.valor, 'o valor da hora', { obrigatorio: false }) }));
    return this.gestao(ctx, async (c) => {
      for (const v of valores) {
        if (v.valor) await c.query('insert into app.valores_hora (usuario_id, valor) values ($1, $2) on conflict (escritorio_id, usuario_id) do update set valor = excluded.valor', [v.usuarioId, v.valor]);
        else await c.query('delete from app.valores_hora where usuario_id = $1', [v.usuarioId]);
      }
      return { ok: true };
    });
  }

  /** Horas faturáveis do mês ainda não faturadas, por cliente (o valor do contrato vale mais que o da pessoa). */
  private async horasDoMes(c: pg.PoolClient, mes: string, pessoaId: string | null) {
    return (await c.query<{ pessoa_id: string; cliente: string; apontamento_id: string; data: string; usuario: string; descricao: string | null;
      numero_cnj: string | null; minutos: number; valor_hora: string | null }>(
      `with cliente_do_processo as (
         select distinct on (pp.processo_id) pp.processo_id, pp.pessoa_id from app.processo_partes pp
          where pp.eh_cliente and pp.pessoa_id is not null order by pp.processo_id, pp.nome)
       select cp.pessoa_id, pe.nome cliente, a.id apontamento_id, a.data::text data, u.nome usuario, coalesce(a.descricao, t.titulo) descricao,
              app.cnj_formatar(pr.numero_cnj) numero_cnj, a.minutos,
              coalesce((select k.valor_hora from app.contratos_honorarios k where k.pessoa_id = cp.pessoa_id and k.status = 'ativo' and k.valor_hora is not null
                         and (k.processo_id is null or k.processo_id = a.processo_id) order by k.processo_id nulls last limit 1), v.valor) valor_hora
         from app.apontamentos a
         join cliente_do_processo cp on cp.processo_id = a.processo_id
         join app.pessoas pe on pe.id = cp.pessoa_id
         join app.processos pr on pr.id = a.processo_id
         join app.usuarios u on u.id = a.usuario_id
         left join app.tarefas t on t.id = a.tarefa_id
         left join app.valores_hora v on v.usuario_id = a.usuario_id
        where a.faturavel and a.minutos is not null and to_char(a.data, 'YYYY-MM') = $1 and ($2::uuid is null or cp.pessoa_id = $2)
          and not exists (select 1 from app.fatura_horas f join app.lancamentos l on l.id = f.lancamento_id
                           where f.apontamento_id = a.id and l.cancelado_em is null)
        order by pe.nome, a.data, u.nome`, [mes, pessoaId])).rows;
  }

  @Get('financeiro/horas')
  async horas(@Contexto() ctx: ContextoRequisicao, @Query('mes') mes?: string) {
    return this.gestao(ctx, async (c) => {
      const m = mes && /^\d{4}-\d{2}$/.test(mes) ? mes : (await this.hoje(c)).slice(0, 7);
      const linhas = await this.horasDoMes(c, m, null);
      const porCliente = new Map<string, { pessoaId: string; cliente: string; minutos: number; valor: number; semValor: number; itens: typeof linhas }>();
      for (const l of linhas) {
        const g = porCliente.get(l.pessoa_id) ?? { pessoaId: l.pessoa_id, cliente: l.cliente, minutos: 0, valor: 0, semValor: 0, itens: [] };
        g.minutos += l.minutos;
        if (l.valor_hora) g.valor = Math.round(g.valor * 100 + Math.round(Number(l.valor_hora) * l.minutos / 60 * 100)) / 100;
        else g.semValor += l.minutos;
        g.itens.push(l);
        porCliente.set(l.pessoa_id, g);
      }
      return { mes: m, clientes: [...porCliente.values()] };
    });
  }

  @Post('financeiro/horas/faturar')
  async faturar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const mes = typeof b.mes === 'string' && /^\d{4}-\d{2}$/.test(b.mes) ? b.mes : null;
    if (!mes) throw new BadRequestException('Escolha o mês.');
    const pessoaId = uuid(b.pessoaId, 'o cliente')!;
    const vencimento = data(b.vencimento, 'o vencimento')!;
    return this.gestao(ctx, async (c) => {
      const itens = await this.horasDoMes(c, mes, pessoaId);
      if (!itens.length) throw new BadRequestException('Não há horas faturáveis em aberto deste cliente no mês.');
      const sem = itens.filter((i) => !i.valor_hora);
      if (sem.length) throw new BadRequestException(`Falta o valor da hora de ${[...new Set(sem.map((i) => i.usuario))].join(', ')}. Cadastre em Financeiro → Horas.`);
      const minutos = itens.reduce((s, i) => s + i.minutos, 0);
      const valor = itens.reduce((s, i) => s + Math.round(Number(i.valor_hora) * i.minutos / 60 * 100), 0) / 100;
      const h = `${Math.floor(minutos / 60)}h${String(minutos % 60).padStart(2, '0')}`;
      const l = (await c.query<{ id: string }>(
        `insert into app.lancamentos (natureza, categoria, descricao, valor, vencimento, pessoa_id, criado_por)
         values ('receita', 'honorarios', $1, $2, $3, $4, app.usuario_atual()) returning id`,
        [`Horas de ${mes.slice(5)}/${mes.slice(0, 4)} (${h})`, valor, vencimento, pessoaId])).rows[0]!;
      for (const i of itens) {
        await c.query('insert into app.fatura_horas (lancamento_id, apontamento_id, minutos, valor_hora) values ($1, $2, $3, $4)',
          [l.id, i.apontamento_id, i.minutos, i.valor_hora]);
      }
      return { lancamentoId: l.id, valor, minutos };
    });
  }

  /** Detalhe da fatura de horas (para imprimir e mandar ao cliente). */
  @Get('financeiro/faturas/:id')
  async fatura(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.gestao(ctx, async (c) => {
      const l = (await c.query(
        `select l.id, l.descricao, l.valor, l.vencimento::text vencimento, l.pago_em::text pago_em, l.cancelado_em, pe.nome cliente, pe.documento,
                e.nome escritorio, e.cnpj escritorio_cnpj
           from app.lancamentos l join app.escritorios e on e.id = l.escritorio_id left join app.pessoas pe on pe.id = l.pessoa_id where l.id = $1`, [id])).rows[0];
      if (!l) throw new NotFoundException('Fatura não encontrada.');
      const itens = (await c.query(
        `select a.data::text data, u.nome usuario, coalesce(a.descricao, t.titulo) descricao, app.cnj_formatar(pr.numero_cnj) numero_cnj,
                f.minutos, f.valor_hora, round(f.valor_hora * f.minutos / 60.0, 2) valor
           from app.fatura_horas f join app.apontamentos a on a.id = f.apontamento_id join app.usuarios u on u.id = a.usuario_id
           left join app.processos pr on pr.id = a.processo_id left join app.tarefas t on t.id = a.tarefa_id
          where f.lancamento_id = $1 order by a.data, u.nome`, [id])).rows;
      if (!itens.length) throw new NotFoundException('Este lançamento não é uma fatura de horas.');
      return { ...l, itens };
    });
  }

  // --- 176: centros de custo ------------------------------------------------------------------

  @Get('financeiro/centros')
  async centros(@Contexto() ctx: ContextoRequisicao) {
    return this.gestao(ctx, async (c) => (await c.query(
      `select cc.id, cc.nome, cc.usuario_id, u.nome usuario, cc.ativo from app.centros_custo cc left join app.usuarios u on u.id = cc.usuario_id
        order by cc.ativo desc, cc.nome`)).rows);
  }

  @Post('financeiro/centros')
  async criarCentro(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome do centro de custo', { max: 60 })!;
    const usuarioId = uuid(b.usuarioId, 'o sócio', { obrigatorio: false });
    return this.gestao(ctx, async (c) => {
      try {
        return (await c.query<{ id: string }>('insert into app.centros_custo (nome, usuario_id) values ($1, $2) returning id', [nome, usuarioId])).rows[0]!;
      } catch (erro) {
        if ((erro as { code?: string }).code === '23505') throw new BadRequestException('Já existe um centro de custo com esse nome.');
        throw erro;
      }
    });
  }

  @Post('financeiro/centros/:id/ativo')
  @HttpCode(200)
  async ativarCentro(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    return this.gestao(ctx, async (c) => {
      await c.query('update app.centros_custo set ativo = $2 where id = $1', [id, b.ativo !== false]);
      return { id };
    });
  }

  @Put('financeiro/lancamentos/:id/centros')
  async ratearLancamento(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const partes = (Array.isArray(b.partes) ? b.partes as Record<string, unknown>[] : [])
      .map((p) => ({ centroId: uuid(p.centroId, 'o centro de custo')!, percentual: Number(String(p.percentual ?? '').replace(',', '.')) }));
    const erro = validarRateio(partes);
    if (erro) throw new BadRequestException(erro);
    return this.gestao(ctx, async (c) => {
      if (!(await c.query('select 1 from app.lancamentos where id = $1', [id])).rowCount) throw new NotFoundException('Lançamento não encontrado.');
      await c.query('delete from app.lancamento_centros where lancamento_id = $1', [id]);
      for (const p of partes) await c.query('insert into app.lancamento_centros (lancamento_id, centro_id, percentual) values ($1, $2, $3)', [id, p.centroId, p.percentual]);
      return { id, partes };
    });
  }

  /** Receitas e despesas pagas no período, divididas pelos centros (o que não foi rateado fica "sem centro"). */
  @Get('financeiro/centros/resultado')
  async resultadoCentros(@Contexto() ctx: ContextoRequisicao, @Query('de') de?: string, @Query('ate') ate?: string) {
    return this.gestao(ctx, async (c) => {
      const hoje = await this.hoje(c);
      const inicio = data(de, 'a data inicial', { obrigatorio: false }) ?? `${hoje.slice(0, 4)}-01-01`;
      const fim = data(ate, 'a data final', { obrigatorio: false }) ?? hoje;
      const linhas = (await c.query<{ centro: string | null; natureza: string; valor: number }>(
        `select cc.nome centro, l.natureza::text natureza,
                sum(round(l.valor_pago * coalesce(lc.percentual, 100) / 100, 2))::float8 valor
           from app.lancamentos l left join app.lancamento_centros lc on lc.lancamento_id = l.id left join app.centros_custo cc on cc.id = lc.centro_id
          where l.cancelado_em is null and l.pago_em between $1 and $2
          group by cc.nome, l.natureza`, [inicio, fim])).rows;
      const mapa = new Map<string, { centro: string; receitas: number; despesas: number; resultado: number }>();
      for (const l of linhas) {
        const k = l.centro ?? 'Sem centro de custo';
        const g = mapa.get(k) ?? { centro: k, receitas: 0, despesas: 0, resultado: 0 };
        if (l.natureza === 'receita') g.receitas = l.valor; else g.despesas = l.valor;
        g.resultado = Math.round((g.receitas - g.despesas) * 100) / 100;
        mapa.set(k, g);
      }
      return { de: inicio, ate: fim, centros: [...mapa.values()].sort((a, b) => b.receitas - a.receitas) };
    });
  }

  // --- 177: metas ----------------------------------------------------------------------------

  @Get('financeiro/metas')
  async metas(@Contexto() ctx: ContextoRequisicao, @Query('ano') ano?: string) {
    return this.gestao(ctx, async (c) => {
      const hoje = await this.hoje(c);
      const a = ano && /^\d{4}$/.test(ano) ? Number(ano) : Number(hoje.slice(0, 4));
      // Realizado: receitas recebidas no ano (sem reembolsos nem repasses). Sócio: processos em que ele é o responsável.
      const metas = (await c.query(
        `select m.id, m.ano, m.alvo, m.usuario_id, u.nome usuario, m.area::text area, m.valor,
                (select coalesce(sum(l.valor_pago), 0) from app.lancamentos l left join app.processos p on p.id = l.processo_id
                  where l.natureza = 'receita' and l.cancelado_em is null and l.pago_em is not null and extract(year from l.pago_em) = m.ano
                    and l.categoria not in ('reembolso', 'repasse')
                    and (m.alvo = 'escritorio' or (m.alvo = 'socio' and p.responsavel_id = m.usuario_id) or (m.alvo = 'area' and p.area = m.area))) realizado
           from app.metas_financeiras m left join app.usuarios u on u.id = m.usuario_id
          where m.ano = $1 order by m.alvo = 'escritorio' desc, u.nome, m.area`, [a])).rows as { valor: string; realizado: string }[];
      // Proporção esperada até hoje (para dizer se está no ritmo).
      const fracaoAno = a < Number(hoje.slice(0, 4)) ? 1 : a > Number(hoje.slice(0, 4)) ? 0
        : (Date.parse(`${hoje}T00:00:00Z`) - Date.parse(`${a}-01-01T00:00:00Z`)) / (Date.parse(`${a + 1}-01-01T00:00:00Z`) - Date.parse(`${a}-01-01T00:00:00Z`));
      return {
        ano: a, fracaoAno: Math.round(fracaoAno * 1000) / 1000,
        metas: metas.map((m) => ({ ...m, percentual: Math.round(Number(m.realizado) / Number(m.valor) * 1000) / 10, esperado: Math.round(Number(m.valor) * fracaoAno * 100) / 100 })),
      };
    });
  }

  @Put('financeiro/metas')
  async definirMeta(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const ano = Number(b.ano);
    if (!Number.isInteger(ano) || ano < 2000 || ano > 2100) throw new BadRequestException('Ano inválido.');
    const alvo = umDe(b.alvo, 'o alvo da meta', ['escritorio', 'socio', 'area'] as const)!;
    const usuarioId = alvo === 'socio' ? uuid(b.usuarioId, 'o sócio')! : null;
    const area = alvo === 'area' ? umDe(b.area, 'a área', AREAS)! : null;
    const valor = dinheiro(b.valor, 'o valor da meta')!;
    return this.gestao(ctx, async (c) => {
      const existe = (await c.query<{ id: string }>(
        `select id from app.metas_financeiras where ano = $1 and alvo = $2 and usuario_id is not distinct from $3 and area is not distinct from $4::app.area_direito`,
        [ano, alvo, usuarioId, area])).rows[0];
      if (existe) {
        await c.query('update app.metas_financeiras set valor = $2 where id = $1', [existe.id, valor]);
        return { id: existe.id };
      }
      return (await c.query<{ id: string }>('insert into app.metas_financeiras (ano, alvo, usuario_id, area, valor) values ($1, $2, $3, $4, $5) returning id',
        [ano, alvo, usuarioId, area, valor])).rows[0]!;
    });
  }

  @Delete('financeiro/metas/:id')
  async apagarMeta(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.gestao(ctx, async (c) => {
      await c.query('delete from app.metas_financeiras where id = $1', [id]);
      return { id };
    });
  }

  // --- 178: exportação para o contador -----------------------------------------------------------

  @Get('financeiro/plano-contas')
  async planoContas(@Contexto() ctx: ContextoRequisicao) {
    return this.gestao(ctx, async (c) => {
      const p = (await c.query<{ p: Record<string, string> | null }>('select plano_contas p from app.escritorios where id = app.tenant_atual()')).rows[0]!.p;
      return { padrao: PLANO_PADRAO, plano: { ...PLANO_PADRAO, ...(p ?? {}) } };
    });
  }

  @Put('financeiro/plano-contas')
  async definirPlano(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const plano: Record<string, string> = {};
    for (const k of Object.keys(PLANO_PADRAO)) {
      const v = typeof b[k] === 'string' ? (b[k] as string).trim() : '';
      if (v && !/^[\w.\-/]{1,30}$/.test(v)) throw new BadRequestException(`Código de conta inválido em "${k}".`);
      if (v) plano[k] = v;
    }
    return this.gestao(ctx, async (c) => {
      await c.query('update app.escritorios set plano_contas = $1 where id = app.tenant_atual()', [JSON.stringify(plano)]);
      return { plano: { ...PLANO_PADRAO, ...plano } };
    });
  }

  @Get('financeiro/contabil.csv')
  async contabil(@Contexto() ctx: ContextoRequisicao, @Query('de') de: string | undefined, @Query('ate') ate: string | undefined, @Res() res: Response) {
    const inicio = data(de, 'a data inicial')!;
    const fim = data(ate, 'a data final')!;
    const { csv } = await this.gestao(ctx, async (c) => {
      const plano = (await c.query<{ p: Record<string, string> | null }>('select plano_contas p from app.escritorios where id = app.tenant_atual()')).rows[0]!.p ?? {};
      const lancs = (await c.query<LancamentoContabil>(
        `select l.id, l.pago_em::text pago_em, l.natureza::text natureza, l.categoria, l.valor_pago::float8 valor_pago, l.descricao, pe.nome pessoa, pe.documento
           from app.lancamentos l left join app.pessoas pe on pe.id = l.pessoa_id
          where l.cancelado_em is null and l.pago_em between $1 and $2`, [inicio, fim])).rows;
      return { csv: csvContabil(lancs, plano) };
    });
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="lancamentos-contabeis-${inicio}-a-${fim}.csv"`);
    res.setHeader('cache-control', 'private, no-store');
    res.end(csv);
  }

  // --- 179: mensalidade recorrente no Asaas --------------------------------------------------------

  @Post('financeiro/contratos/:id/assinatura')
  async assinar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const forma = umDe(b.forma, 'a forma', ['pix', 'boleto', 'boleto_pix'] as const) ?? 'pix';
    const primeiro = data(b.primeiroVencimento, 'o primeiro vencimento')!;
    const { k, cfg } = await this.gestao(ctx, async (c) => {
      const k = (await c.query<{ tipo: string; valor: string | null; status: string; descricao: string; pessoa_id: string; nome: string; documento: string | null; email: string | null; assinatura: string | null }>(
        `select k.tipo::text tipo, k.valor, k.status, k.descricao, k.pessoa_id, pe.nome, pe.documento, pe.email, k.asaas_assinatura_id assinatura
           from app.contratos_honorarios k join app.pessoas pe on pe.id = k.pessoa_id where k.id = $1`, [id])).rows[0];
      if (!k) throw new NotFoundException('Contrato não encontrado.');
      if (k.tipo !== 'mensal' || !k.valor) throw new BadRequestException('Só contrato mensal, com valor, vira mensalidade recorrente.');
      if (k.status !== 'ativo') throw new BadRequestException('O contrato não está ativo.');
      if (k.assinatura) throw new BadRequestException('Este contrato já tem mensalidade recorrente no Asaas.');
      if (!k.documento) throw new BadRequestException(`Cadastre o CPF ou CNPJ de ${k.nome} para criar a mensalidade.`);
      if ((await c.query(`select 1 from app.lancamentos where contrato_id = $1 and pago_em is null and cancelado_em is null and vencimento >= $2`, [id, primeiro])).rowCount) {
        throw new BadRequestException('O contrato já tem parcelas lançadas a partir dessa data. Cancele essas parcelas ou escolha um vencimento depois delas.');
      }
      const cfg = await configAsaas(c);
      if (!cfg) throw new BadRequestException('Configure o Asaas em Configurações › Cobrança para criar a mensalidade.');
      return { k, cfg };
    });
    const asaas = new Asaas(cfg.chave, cfg.ambiente);
    const sub = await amigavel(async () => {
      const cliente = await asaas.cliente({ nome: k.nome, documento: k.documento!, email: k.email, referencia: k.pessoa_id });
      return asaas.criarAssinatura({ cliente, forma: forma === 'pix' ? 'PIX' : forma === 'boleto' ? 'BOLETO' : 'UNDEFINED', valor: Number(k.valor),
        proximoVencimento: primeiro, descricao: k.descricao, referencia: id });
    });
    try {
      await this.gestao(ctx, (c) => c.query('update app.contratos_honorarios set asaas_assinatura_id = $2, assinatura_forma = $3 where id = $1',
        [id, sub.id, forma === 'pix' ? 'PIX' : forma === 'boleto' ? 'BOLETO' : 'UNDEFINED']));
    } catch (erro) {
      await asaas.cancelarAssinatura(sub.id).catch(() => undefined);
      throw erro;
    }
    const novas = await this.rotinas.assinaturas({ escritorioId: ctx.escritorioId });
    return { id, assinatura: sub.id, cobrancas: novas };
  }

  @Delete('financeiro/contratos/:id/assinatura')
  async cancelarAssinatura(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const { assinatura, cfg } = await this.gestao(ctx, async (c) => {
      const assinatura = (await c.query<{ a: string | null }>('select asaas_assinatura_id a from app.contratos_honorarios where id = $1', [id])).rows[0]?.a;
      if (!assinatura) throw new BadRequestException('Este contrato não tem mensalidade recorrente.');
      const cfg = await configAsaas(c);
      if (!cfg) throw new BadRequestException('Configure o Asaas em Configurações › Cobrança.');
      return { assinatura, cfg };
    });
    await amigavel(() => new Asaas(cfg.chave, cfg.ambiente).cancelarAssinatura(assinatura));
    await this.gestao(ctx, (c) => c.query('update app.contratos_honorarios set asaas_assinatura_id = null, assinatura_forma = null where id = $1', [id]));
    return { id };
  }

  @Post('financeiro/assinaturas/atualizar')
  @HttpCode(200)
  async atualizarAssinaturas(@Contexto() ctx: ContextoRequisicao) {
    await this.gestao(ctx, async () => undefined);
    return { novas: await this.rotinas.assinaturas({ escritorioId: ctx.escritorioId }) };
  }

  // --- 180: adiantamento do cliente ---------------------------------------------------------------

  @Get('financeiro/adiantamentos')
  async saldos(@Contexto() ctx: ContextoRequisicao) {
    return this.gestao(ctx, async (c) => (await c.query(
      `select a.pessoa_id, pe.nome,
              sum(case when a.tipo = 'deposito' then a.valor else -a.valor end) saldo, max(a.data)::text ultimo
         from app.adiantamentos a join app.pessoas pe on pe.id = a.pessoa_id
        where a.cancelado_em is null group by a.pessoa_id, pe.nome order by pe.nome`)).rows);
  }

  private async saldo(c: pg.PoolClient, pessoaId: string) {
    return Number((await c.query<{ s: string }>(
      `select coalesce(sum(case when tipo = 'deposito' then valor else -valor end), 0) s from app.adiantamentos where pessoa_id = $1 and cancelado_em is null`,
      [pessoaId])).rows[0]!.s);
  }

  @Get('financeiro/adiantamentos/:pessoaId')
  async adiantamentos(@Contexto() ctx: ContextoRequisicao, @Param('pessoaId', ParseUUIDPipe) pessoaId: string) {
    return this.gestao(ctx, async (c) => {
      const pessoa = (await c.query<{ nome: string }>('select nome from app.pessoas where id = $1', [pessoaId])).rows[0];
      if (!pessoa) throw new NotFoundException('Cliente não encontrado.');
      const movimentos = (await c.query(
        `select a.id, a.tipo, a.valor, a.data::text data, a.descricao, a.forma, a.lancamento_id, a.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj,
                a.cancelado_em, u.nome criado_por
           from app.adiantamentos a left join app.processos pr on pr.id = a.processo_id left join app.usuarios u on u.id = a.criado_por
          where a.pessoa_id = $1 order by a.data desc, a.criado_em desc`, [pessoaId])).rows;
      // Reembolsos em aberto do cliente: podem ser quitados com o saldo.
      const reembolsos = (await c.query(
        `select l.id, l.descricao, l.valor, l.vencimento::text vencimento, app.cnj_formatar(pr.numero_cnj) numero_cnj
           from app.lancamentos l left join app.processos pr on pr.id = l.processo_id
          where l.pessoa_id = $1 and l.natureza = 'receita' and l.categoria = 'reembolso' and l.pago_em is null and l.cancelado_em is null
          order by l.vencimento`, [pessoaId])).rows;
      return { pessoaId, nome: pessoa.nome, saldo: await this.saldo(c, pessoaId), movimentos, reembolsos };
    });
  }

  /** Depósito do cliente ou devolução do saldo a ele. */
  @Post('financeiro/adiantamentos')
  async movimentar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const pessoaId = uuid(b.pessoaId, 'o cliente')!;
    const tipo = umDe(b.tipo, 'o tipo', ['deposito', 'devolucao'] as const)!;
    const valor = dinheiro(b.valor, 'o valor')!;
    const dataMov = data(b.data, 'a data')!;
    const forma = umDe(b.forma, 'a forma', FORMAS, { obrigatorio: false });
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    const descricao = texto(b.descricao, 'a descrição', { obrigatorio: false, max: 300 }) ?? (tipo === 'deposito' ? 'Adiantamento para custas e despesas' : 'Devolução do saldo');
    return this.gestao(ctx, async (c) => {
      if (!(await c.query('select 1 from app.pessoas where id = $1', [pessoaId])).rowCount) throw new NotFoundException('Cliente não encontrado.');
      if (tipo === 'devolucao' && valor > await this.saldo(c, pessoaId)) throw new BadRequestException('A devolução é maior que o saldo do cliente.');
      const r = (await c.query<{ id: string }>(
        'insert into app.adiantamentos (pessoa_id, processo_id, tipo, valor, data, descricao, forma) values ($1, $2, $3, $4, $5, $6, $7) returning id',
        [pessoaId, processoId, tipo, valor, dataMov, descricao, forma])).rows[0]!;
      return { id: r.id, saldo: await this.saldo(c, pessoaId) };
    });
  }

  /** Quita um reembolso em aberto com o saldo do cliente (o lançamento é baixado como "adiantamento"). */
  @Post('financeiro/adiantamentos/usar')
  async usar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const lancamentoId = uuid(b.lancamentoId, 'o reembolso')!;
    return this.gestao(ctx, async (c) => {
      const l = (await c.query<{ pessoa_id: string | null; processo_id: string | null; valor: string; descricao: string; categoria: string; pago_em: string | null; cancelado_em: string | null }>(
        'select pessoa_id, processo_id, valor, descricao, categoria, pago_em, cancelado_em from app.lancamentos where id = $1', [lancamentoId])).rows[0];
      if (!l || l.cancelado_em) throw new NotFoundException('Lançamento não encontrado.');
      if (l.categoria !== 'reembolso' || !l.pessoa_id) throw new BadRequestException('Só reembolso de despesa do cliente é quitado com o adiantamento.');
      if (l.pago_em) throw new BadRequestException('Este reembolso já foi quitado.');
      const valor = Number(l.valor);
      const saldo = await this.saldo(c, l.pessoa_id);
      if (valor > saldo) throw new BadRequestException(`Saldo insuficiente: o cliente tem ${saldo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.`);
      const hoje = await this.hoje(c);
      await this.baixar(c, lancamentoId, hoje, valor, 'adiantamento');
      const r = (await c.query<{ id: string }>(
        `insert into app.adiantamentos (pessoa_id, processo_id, tipo, valor, data, descricao, lancamento_id) values ($1, $2, 'uso', $3, $4, $5, $6) returning id`,
        [l.pessoa_id, l.processo_id, valor, hoje, l.descricao, lancamentoId])).rows[0]!;
      return { id: r.id, saldo: await this.saldo(c, l.pessoa_id) };
    });
  }

  /** Desfaz um movimento (o uso volta o reembolso para "em aberto"). */
  @Post('financeiro/adiantamentos/:id/cancelar')
  @HttpCode(200)
  async cancelarMovimento(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.gestao(ctx, async (c) => {
      const a = (await c.query<{ tipo: string; pessoa_id: string; valor: string; lancamento_id: string | null; cancelado_em: string | null }>(
        'select tipo, pessoa_id, valor, lancamento_id, cancelado_em from app.adiantamentos where id = $1', [id])).rows[0];
      if (!a) throw new NotFoundException('Movimento não encontrado.');
      if (a.cancelado_em) return { id };
      if (a.tipo === 'deposito' && Number(a.valor) > await this.saldo(c, a.pessoa_id)) {
        throw new BadRequestException('Parte deste depósito já foi usada. Desfaça os usos antes.');
      }
      if (a.tipo === 'uso' && a.lancamento_id) {
        await c.query(`update app.lancamentos set pago_em = null, valor_pago = null, forma_pagamento = null where id = $1 and forma_pagamento = 'adiantamento'`, [a.lancamento_id]);
      }
      await c.query('update app.adiantamentos set cancelado_em = now() where id = $1', [id]);
      return { id };
    });
  }
}
