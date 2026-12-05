import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type pg from 'pg';
import { guardarArquivo, lerArquivo } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { data, inteiro, texto, umDe, uuid } from '../validacao.js';
import { sugerirConciliacao } from './analise.js';
import { dinheiro } from './financeiro.controller.js';
import { CATEGORIAS, FinanceiroBase } from './financeiro2-base.js';
import { FinanceiroRotinasService } from './financeiro-rotinas.service.js';
import { type ConfigImpostos, distribuirLucros, impostosDoMes, lerFaturaCsv, mesDaFatura, riscoInadimplencia } from './gestao.js';
import { FinanceiroGestaoService, montarRelatorioMensal } from './gestao.service.js';
import { decodificarOfx, lerOfx } from './ofx.js';

// Financeiro, terceira rodada (backlog 251 a 260): contas a pagar com aprovação e boleto, impostos,
// fechamento do mês, relatório aos sócios, orçamento, risco de inadimplência, honorários por fase,
// distribuição de lucros e cartão de crédito.

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const primeiroDia = (mes: string) => `${mes}-01`;

@Controller()
@UseGuards(ContextoGuard)
export class FinanceiroGestaoController extends FinanceiroBase {
  constructor(banco: BancoService, rotinas: FinanceiroRotinasService, private readonly servico: FinanceiroGestaoService) {
    super(banco, rotinas);
  }

  private async exigirSocio(c: pg.PoolClient, oQue: string) {
    const p = (await c.query<{ p: string | null }>('select app.papel_atual()::text p')).rows[0]?.p;
    if (p !== 'socio_admin') throw new ForbiddenException(`Somente o sócio ${oQue}.`);
  }

  // --- 251: contas a pagar --------------------------------------------------------------------

  @Get('financeiro/aprovacoes')
  async aprovacoes(@Contexto() ctx: ContextoRequisicao) {
    return this.gestao(ctx, async (c) => ({
      limite: (await c.query<{ v: string | null }>('select aprovacao_despesas_acima v from app.escritorios where id = app.tenant_atual()')).rows[0]?.v ?? null,
      pendentes: (await c.query(
        `select l.id, l.descricao, l.categoria, l.valor, l.vencimento::text vencimento, l.boleto_nome, l.codigo_barras, u.nome criado_por, l.criado_em
           from app.lancamentos l join app.usuarios u on u.id = l.criado_por
          where l.aprovacao = 'pendente' and l.cancelado_em is null order by l.vencimento`)).rows,
    }));
  }

  @Put('financeiro/aprovacoes/limite')
  async limiteAprovacao(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const limite = b.limite === null || b.limite === '' || b.limite === undefined ? null : dinheiro(b.limite, 'o valor a partir do qual a despesa espera aprovação');
    return this.gestao(ctx, async (c) => {
      await this.exigirSocio(c, 'muda a regra de aprovação');
      await c.query('update app.escritorios set aprovacao_despesas_acima = $1 where id = app.tenant_atual()', [limite]);
      return { limite };
    });
  }

  @Post('financeiro/lancamentos/:id/aprovacao')
  @HttpCode(200)
  async decidir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const decisao = umDe(b.decisao, 'a decisão', ['aprovar', 'recusar'] as const)!;
    const motivo = texto(b.motivo, 'o motivo', { obrigatorio: decisao === 'recusar', max: 500 });
    return this.gestao(ctx, async (c) => {
      await this.exigirSocio(c, 'aprova ou recusa despesas');
      const r = await c.query(
        `update app.lancamentos set aprovacao = $2, aprovado_por = app.usuario_atual(), aprovado_em = now(), aprovacao_motivo = $3
          where id = $1 and aprovacao = 'pendente' and cancelado_em is null`, [id, decisao === 'aprovar' ? 'aprovada' : 'recusada', motivo]);
      if (!r.rowCount) throw new BadRequestException('Esta despesa não está esperando aprovação.');
      return { aprovacao: decisao === 'aprovar' ? 'aprovada' : 'recusada' };
    });
  }

  /** Anexa o boleto (PDF ou imagem) e, se informado, o código de barras da conta a pagar. */
  @Post('financeiro/lancamentos/:id/boleto')
  @HttpCode(200)
  async boleto(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const codigo = typeof b.codigoBarras === 'string' ? b.codigoBarras.replace(/\D/g, '') : '';
    if (codigo && (codigo.length < 44 || codigo.length > 48)) throw new BadRequestException('O código de barras do boleto tem 44, 47 ou 48 números.');
    const arquivo = typeof b.arquivoBase64 === 'string' && b.arquivoBase64 ? guardarArquivo(ctx.escritorioId, b, 'o boleto') : null;
    if (arquivo && !/^(application\/pdf|image\/(png|jpe?g))$/.test(arquivo.mime)) throw new BadRequestException('Anexe o boleto em PDF ou foto.');
    if (!arquivo && !codigo) throw new BadRequestException('Anexe o boleto ou informe o código de barras.');
    return this.gestao(ctx, async (c) => {
      const r = await c.query(
        `update app.lancamentos set boleto_storage_key = coalesce($2, boleto_storage_key), boleto_nome = coalesce($3, boleto_nome),
                boleto_mime = coalesce($4, boleto_mime), codigo_barras = coalesce($5, codigo_barras)
          where id = $1 and natureza = 'despesa' and cancelado_em is null`, [id, arquivo?.chave ?? null, arquivo?.nome ?? null, arquivo?.mime ?? null, codigo || null]);
      if (!r.rowCount) throw new NotFoundException('Conta a pagar não encontrada.');
      return { boleto: arquivo?.nome ?? null, codigoBarras: codigo || null };
    });
  }

  @Get('financeiro/lancamentos/:id/boleto')
  async baixarBoleto(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const l = await this.gestao(ctx, async (c) => (await c.query<{ boleto_storage_key: string | null; boleto_nome: string; boleto_mime: string }>(
      'select boleto_storage_key, boleto_nome, boleto_mime from app.lancamentos where id = $1', [id])).rows[0]);
    if (!l?.boleto_storage_key) throw new NotFoundException('Esta conta não tem boleto anexado.');
    const conteudo = await lerArquivo(l.boleto_storage_key);
    res.setHeader('content-type', l.boleto_mime);
    res.setHeader('content-length', String(conteudo.length));
    res.setHeader('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(l.boleto_nome)}`);
    res.setHeader('x-content-type-options', 'nosniff');
    res.end(conteudo);
  }

  // --- 252: impostos --------------------------------------------------------------------------

  @Get('financeiro/impostos')
  async impostos(@Contexto() ctx: ContextoRequisicao, @Query('ano') anoQ?: string) {
    return this.gestao(ctx, async (c) => {
      const hoje = await this.hoje(c);
      const ano = anoQ && /^\d{4}$/.test(anoQ) ? Number(anoQ) : Number(hoje.slice(0, 4));
      const cfg = (await c.query<{ impostos: ConfigImpostos | null }>('select impostos from app.escritorios where id = app.tenant_atual()')).rows[0]?.impostos ?? null;
      const receitas = new Map((await c.query<{ mes: number; v: number }>(
        `select extract(month from pago_em)::int mes, sum(valor_pago)::float8 v from app.lancamentos
          where natureza = 'receita' and categoria not in ('repasse', 'reembolso') and cancelado_em is null and extract(year from pago_em) = $1 group by 1`, [ano])).rows.map((r) => [r.mes, r.v]));
      const lancados = (await c.query<{ competencia: string; tributo: string; pago: boolean }>(
        `select i.competencia::text competencia, i.tributo, l.pago_em is not null pago from app.impostos_lancados i join app.lancamentos l on l.id = i.lancamento_id
          where extract(year from i.competencia) = $1`, [ano])).rows;
      const meses = Array.from({ length: 12 }, (_, i) => {
        const mes = `${ano}-${String(i + 1).padStart(2, '0')}`;
        const receita = receitas.get(i + 1) ?? 0;
        const trimestre = (i + 1) % 3 === 0 ? [i - 1, i, i + 1].reduce((s, m) => s + (receitas.get(m) ?? 0), 0) : null;
        const tributos = cfg ? impostosDoMes(cfg, mes, receita, trimestre) : [];
        return {
          competencia: mes, receita, fechado: mes < hoje.slice(0, 7),
          tributos: tributos.map((t) => ({ ...t, lancado: lancados.find((l) => l.competencia === primeiroDia(mes) && l.tributo === t.tributo) ?? null })),
        };
      });
      return { ano, config: cfg, meses };
    });
  }

  @Put('financeiro/impostos/config')
  async configImpostos(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const regime = umDe(b.regime, 'o regime', ['simples', 'presumido'] as const)!;
    const pct = (v: unknown, campo: string) => {
      if (v === undefined || v === null || v === '') return null;
      const n = Number(String(v).replace(',', '.'));
      if (!(n >= 0 && n <= 30)) throw new BadRequestException(`${campo} vai de 0% a 30%.`);
      return n;
    };
    const cfg: ConfigImpostos = {
      regime, aliquotaSimples: pct(b.aliquotaSimples, 'A alíquota do Simples'), issAliquota: pct(b.issAliquota, 'A alíquota do ISS'),
      issFixoMensal: b.issFixoMensal ? dinheiro(b.issFixoMensal, 'o ISS fixo') : null,
      issDia: b.issDia ? inteiro(b.issDia, 'o dia do ISS', { min: 1, max: 31 }) : null,
    };
    if (regime === 'simples' && !cfg.aliquotaSimples) throw new BadRequestException('Informe a alíquota efetiva do Simples (veja no último DAS ou com o contador).');
    return this.gestao(ctx, async (c) => {
      await this.exigirSocio(c, 'define o regime de impostos');
      await c.query('update app.escritorios set impostos = $1 where id = app.tenant_atual()', [JSON.stringify(cfg)]);
      return cfg;
    });
  }

  /** Lança como contas a pagar (categoria impostos) os tributos ainda não lançados da competência. */
  @Post('financeiro/impostos/:competencia/lancar')
  async lancarImpostos(@Contexto() ctx: ContextoRequisicao, @Param('competencia') competencia: string) {
    if (!MES.test(competencia)) throw new BadRequestException('Competência inválida.');
    const ano = Number(competencia.slice(0, 4));
    const r = await this.impostos(ctx, String(ano));
    const mes = r.meses.find((m) => m.competencia === competencia)!;
    if (!r.config) throw new BadRequestException('Defina o regime de impostos primeiro.');
    if (!mes.fechado) throw new BadRequestException('A competência ainda não terminou: a receita do mês pode mudar.');
    return this.gestao(ctx, async (c) => {
      let n = 0;
      for (const t of mes.tributos) {
        if (t.lancado || t.valor <= 0) continue;
        const l = (await c.query<{ id: string }>(
          `insert into app.lancamentos (natureza, categoria, descricao, valor, vencimento, observacoes, criado_por)
           values ('despesa', 'impostos', $1, $2, $3, $4, app.usuario_atual()) returning id`,
          [`${t.nome} - competência ${competencia.slice(5)}/${competencia.slice(0, 4)}`, t.valor, t.vencimento,
            `Provisão calculada sobre ${t.base.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}${t.observacao ? `; ${t.observacao}` : ''}. Confira o valor da guia.`])).rows[0]!;
        await c.query('insert into app.impostos_lancados (competencia, tributo, lancamento_id) values ($1, $2, $3)', [primeiroDia(competencia), t.tributo, l.id]);
        n++;
      }
      return { lancados: n };
    });
  }

  // --- 253: fechamento do mês -----------------------------------------------------------------

  @Get('financeiro/fechamentos')
  async fechamentos(@Contexto() ctx: ContextoRequisicao) {
    return this.gestao(ctx, async (c) => (await c.query(
      `select to_char(f.mes, 'YYYY-MM') mes, f.fechado_em, uf.nome fechado_por, f.totais, f.reaberto_em, ur.nome reaberto_por, f.motivo_reabertura
         from app.meses_fechados f join app.usuarios uf on uf.id = f.fechado_por left join app.usuarios ur on ur.id = f.reaberto_por
        order by f.mes desc limit 24`)).rows);
  }

  @Post('financeiro/fechamentos/:mes/fechar')
  async fechar(@Contexto() ctx: ContextoRequisicao, @Param('mes') mes: string) {
    if (!MES.test(mes)) throw new BadRequestException('Mês inválido.');
    return this.gestao(ctx, async (c) => {
      if (mes >= (await this.hoje(c)).slice(0, 7)) throw new BadRequestException('Só dá para fechar um mês que já terminou.');
      const t = (await c.query<{ receitas: number; despesas: number; lancamentos: number; pendentes: number }>(
        `select coalesce(sum(valor_pago) filter (where natureza = 'receita'), 0)::float8 receitas, coalesce(sum(valor_pago) filter (where natureza = 'despesa'), 0)::float8 despesas,
                count(*)::int lancamentos,
                (select count(*)::int from app.extrato_itens x where x.situacao = 'pendente' and x.data >= $1::date and x.data < $1::date + interval '1 month') pendentes
           from app.lancamentos where cancelado_em is null and pago_em >= $1::date and pago_em < $1::date + interval '1 month'`, [primeiroDia(mes)])).rows[0]!;
      const totais = { ...t, resultado: Math.round((t.receitas - t.despesas) * 100) / 100 };
      await c.query(
        `insert into app.meses_fechados (mes, totais) values ($1, $2)
         on conflict (escritorio_id, mes) do update set fechado_por = app.usuario_atual(), fechado_em = now(), totais = excluded.totais,
           reaberto_por = null, reaberto_em = null, motivo_reabertura = null
         where app.meses_fechados.reaberto_em is not null`, [primeiroDia(mes), JSON.stringify(totais)]);
      return { mes, totais, aviso: t.pendentes ? `${t.pendentes} item(ns) do extrato do mês ainda sem conciliar.` : null };
    });
  }

  @Post('financeiro/fechamentos/:mes/reabrir')
  @HttpCode(200)
  async reabrir(@Contexto() ctx: ContextoRequisicao, @Param('mes') mes: string, @Body() b: Record<string, unknown>) {
    if (!MES.test(mes)) throw new BadRequestException('Mês inválido.');
    const motivo = texto(b.motivo, 'o motivo da reabertura', { max: 500 })!;
    if (motivo.length < 5) throw new BadRequestException('Explique o motivo da reabertura.');
    return this.gestao(ctx, async (c) => {
      await this.exigirSocio(c, 'reabre um mês fechado');
      const r = await c.query(
        `update app.meses_fechados set reaberto_por = app.usuario_atual(), reaberto_em = now(), motivo_reabertura = $2 where mes = $1 and reaberto_em is null`,
        [primeiroDia(mes), motivo]);
      if (!r.rowCount) throw new BadRequestException('Este mês não está fechado.');
      return { mes, reaberto: true };
    });
  }

  // --- 254: relatório mensal aos sócios -------------------------------------------------------

  @Get('financeiro/relatorio-mensal')
  async relatorio(@Contexto() ctx: ContextoRequisicao, @Query('mes') mesQ?: string) {
    return this.gestao(ctx, async (c) => {
      const hoje = await this.hoje(c);
      const anterior = new Date(`${hoje.slice(0, 7)}-01T00:00:00Z`);
      anterior.setUTCMonth(anterior.getUTCMonth() - 1);
      const mes = mesQ && MES.test(mesQ) ? mesQ : anterior.toISOString().slice(0, 7);
      const e = (await c.query<{ ligado: boolean }>('select relatorio_financeiro_mensal ligado from app.escritorios where id = app.tenant_atual()')).rows[0]!;
      const enviados = (await c.query('select to_char(mes, \'YYYY-MM\') mes, enviado_em, destinatarios from app.relatorios_financeiros order by mes desc limit 6')).rows;
      return { ligado: e.ligado, relatorio: await montarRelatorioMensal(c, primeiroDia(mes)), enviados };
    });
  }

  @Put('financeiro/relatorio-mensal')
  async ligarRelatorio(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const ligado = b.ligado === true || b.ligado === 'true' || b.ligado === 'on';
    return this.gestao(ctx, async (c) => {
      await this.exigirSocio(c, 'liga ou desliga o relatório');
      await c.query('update app.escritorios set relatorio_financeiro_mensal = $1 where id = app.tenant_atual()', [ligado]);
      return { ligado };
    });
  }

  @Post('financeiro/relatorio-mensal/enviar')
  async enviarRelatorio(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const mes = typeof b.mes === 'string' && MES.test(b.mes) ? b.mes : null;
    if (!mes) throw new BadRequestException('Escolha o mês.');
    await this.gestao(ctx, async () => null);
    return { enviados: await this.servico.enviarRelatorio(ctx.escritorioId, primeiroDia(mes)) };
  }

  // --- 256: orçamento -------------------------------------------------------------------------

  @Get('financeiro/orcamento')
  async orcamento(@Contexto() ctx: ContextoRequisicao, @Query('ano') anoQ?: string) {
    return this.gestao(ctx, async (c) => {
      const ano = anoQ && /^\d{4}$/.test(anoQ) ? Number(anoQ) : Number((await this.hoje(c)).slice(0, 4));
      const centros = (await c.query<{ id: string; nome: string }>('select id, nome from app.centros_custo where ativo order by nome')).rows;
      const previstos = (await c.query<{ centro_id: string | null; natureza: 'receita' | 'despesa'; mes: number; valor: string }>(
        'select centro_id, natureza, mes, valor from app.orcamentos where ano = $1', [ano])).rows;
      const realizados = (await c.query<{ centro_id: string | null; natureza: 'receita' | 'despesa'; mes: number; valor: number }>(
        `select null::uuid centro_id, natureza, extract(month from pago_em)::int mes, sum(valor_pago)::float8 valor from app.lancamentos
          where cancelado_em is null and extract(year from pago_em) = $1 and not (natureza = 'receita' and categoria = 'repasse') group by 2, 3
         union all
         select lc.centro_id, l.natureza, extract(month from l.pago_em)::int, sum(l.valor_pago * lc.percentual / 100)::float8 from app.lancamentos l
           join app.lancamento_centros lc on lc.lancamento_id = l.id
          where l.cancelado_em is null and extract(year from l.pago_em) = $1 group by 1, 2, 3`, [ano])).rows;
      const linhas = [null, ...centros.map((x) => x.id)].flatMap((centro) => (['receita', 'despesa'] as const).map((natureza) => {
        const meses = Array.from({ length: 12 }, (_, i) => ({
          mes: i + 1,
          previsto: Number(previstos.find((p) => p.centro_id === centro && p.natureza === natureza && p.mes === i + 1)?.valor ?? 0),
          realizado: Math.round((realizados.find((p) => p.centro_id === centro && p.natureza === natureza && p.mes === i + 1)?.valor ?? 0) * 100) / 100,
        }));
        const previsto = meses.reduce((s, m) => s + m.previsto, 0);
        const realizado = Math.round(meses.reduce((s, m) => s + m.realizado, 0) * 100) / 100;
        return { centroId: centro, centro: centro ? centros.find((x) => x.id === centro)!.nome : 'Escritório todo', natureza, meses, previsto, realizado,
          percentual: previsto > 0 ? Math.round((realizado / previsto) * 100) : null };
      }));
      return { ano, centros, linhas };
    });
  }

  @Put('financeiro/orcamento')
  async definirOrcamento(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const ano = inteiro(b.ano, 'o ano', { min: 2000, max: 2100 });
    const centroId = uuid(b.centroId, 'o centro de custo', { obrigatorio: false });
    const natureza = umDe(b.natureza, 'a natureza', ['receita', 'despesa'] as const)!;
    const lista = Array.isArray(b.valores) ? b.valores : [];
    // Um valor só (o ano todo) é dividido pelos 12 meses.
    const valores = lista.length === 12 ? lista.map((v, i) => dinheiro(v === '' ? 0 : v, `o valor do mês ${i + 1}`, { obrigatorio: false }) ?? 0)
      : b.anual !== undefined ? (() => {
        const total = Math.round((dinheiro(b.anual, 'o valor do ano') ?? 0) * 100);
        const base = Math.floor(total / 12);
        return Array.from({ length: 12 }, (_, i) => (base + (i < total - base * 12 ? 1 : 0)) / 100);
      })() : null;
    if (!valores) throw new BadRequestException('Informe os 12 meses ou o valor do ano.');
    return this.gestao(ctx, async (c) => {
      if (centroId && !(await c.query('select 1 from app.centros_custo where id = $1', [centroId])).rowCount) throw new NotFoundException('Centro de custo não encontrado.');
      for (const [i, v] of valores.entries()) {
        await c.query(
          `insert into app.orcamentos (ano, centro_id, natureza, mes, valor) values ($1, $2, $3, $4, $5)
           on conflict (escritorio_id, ano, centro_id, natureza, mes) do update set valor = excluded.valor`, [ano, centroId, natureza, i + 1, v]);
      }
      return { ano, centroId, natureza, total: Math.round(valores.reduce((s, v) => s + v * 100, 0)) / 100 };
    });
  }

  // --- 257: risco de inadimplência ------------------------------------------------------------

  private async historicos(c: pg.PoolClient, pessoaId: string | null) {
    return (await c.query<{ pessoa_id: string; nome: string; vencimento: string; pago_em: string | null; valor: number }>(
      `select l.pessoa_id, pe.nome, l.vencimento::text vencimento, l.pago_em::text pago_em, l.valor::float8 valor
         from app.lancamentos l join app.pessoas pe on pe.id = l.pessoa_id
        where l.natureza = 'receita' and l.cancelado_em is null and l.categoria not in ('repasse', 'reembolso')
          and l.vencimento >= current_date - interval '3 years' and ($1::uuid is null or l.pessoa_id = $1)`, [pessoaId])).rows;
  }

  @Get('financeiro/risco-clientes')
  async riscoClientes(@Contexto() ctx: ContextoRequisicao) {
    return this.gestao(ctx, async (c) => {
      const hoje = await this.hoje(c);
      const porCliente = new Map<string, { nome: string; h: { vencimento: string; pago_em: string | null; valor: number }[] }>();
      for (const r of await this.historicos(c, null)) {
        const x = porCliente.get(r.pessoa_id) ?? { nome: r.nome, h: [] };
        x.h.push(r);
        porCliente.set(r.pessoa_id, x);
      }
      return [...porCliente.entries()].map(([id, x]) => ({ pessoaId: id, nome: x.nome, ...riscoInadimplencia(x.h, hoje) }))
        .filter((r) => r.nivel !== 'sem_historico').sort((a, b) => b.pontos - a.pontos || b.valorVencido - a.valorVencido);
    });
  }

  @Get('clientes/:id/risco')
  async riscoCliente(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.gestao(ctx, async (c) => riscoInadimplencia(await this.historicos(c, id), await this.hoje(c)));
  }

  // --- 258: honorários por fase ---------------------------------------------------------------

  @Get('processos/:id/honorarios-fase')
  async honorariosFase(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.gestao(ctx, async (c) => ({
      faseAtual: (await c.query<{ fase: string | null }>('select fase from app.processos where id = $1', [id])).rows[0]?.fase ?? null,
      parcelas: (await c.query(
        `select h.id, h.fase, h.descricao, h.valor, h.prazo_dias, h.faturado_em, h.lancamento_id, h.contrato_id, l.vencimento::text vencimento, l.pago_em::text pago_em
           from app.honorarios_fase h left join app.lancamentos l on l.id = h.lancamento_id where h.processo_id = $1 order by h.criado_em`, [id])).rows,
    }));
  }

  @Post('processos/:id/honorarios-fase')
  async criarHonorarioFase(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const fase = texto(b.fase, 'a fase', { max: 100 })!;
    const descricao = texto(b.descricao, 'a descrição', { max: 200 })!;
    const valor = dinheiro(b.valor, 'o valor')!;
    const prazo = b.prazoDias === undefined || b.prazoDias === '' ? 10 : inteiro(b.prazoDias, 'o prazo para pagar', { min: 0, max: 120 });
    const contratoId = uuid(b.contratoId, 'o contrato', { obrigatorio: false });
    return this.gestao(ctx, async (c) => {
      if (!(await c.query('select 1 from app.processos where id = $1', [id])).rowCount) throw new NotFoundException('Processo não encontrado.');
      return (await c.query('insert into app.honorarios_fase (processo_id, contrato_id, fase, descricao, valor, prazo_dias) values ($1, $2, $3, $4, $5, $6) returning id',
        [id, contratoId, fase, descricao, valor, prazo])).rows[0];
    });
  }

  /** Lança agora a parcela (o processo já está na fase, ou o acordo mudou). */
  @Post('honorarios-fase/:id/faturar')
  async faturarAgora(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.gestao(ctx, async (c) => {
      const h = (await c.query<{ processo_id: string; fase: string; faturado_em: string | null }>('select processo_id, fase, faturado_em from app.honorarios_fase where id = $1', [id])).rows[0];
      if (!h) throw new NotFoundException('Parcela não encontrada.');
      if (h.faturado_em) throw new BadRequestException('Esta parcela já foi lançada.');
      const n = (await c.query<{ n: number }>('select app.faturar_fase($1, $2) n', [h.processo_id, h.fase])).rows[0]!.n;
      return { lancadas: n };
    });
  }

  @Delete('honorarios-fase/:id')
  async apagarHonorarioFase(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.gestao(ctx, async (c) => {
      const r = await c.query('delete from app.honorarios_fase where id = $1 and faturado_em is null', [id]);
      if (!r.rowCount) throw new BadRequestException('Só a parcela ainda não lançada pode ser removida.');
      return { id };
    });
  }

  // --- 259: distribuição de lucros ------------------------------------------------------------

  @Get('financeiro/socios')
  async socios(@Contexto() ctx: ContextoRequisicao) {
    return this.gestao(ctx, async (c) => ({
      quotas: (await c.query(
        `select u.id "usuarioId", u.nome, u.papel, q.percentual from app.usuarios u left join app.quotas_socios q on q.usuario_id = u.id
          where u.ativo and (u.papel = 'socio_admin' or q.usuario_id is not null) order by q.percentual desc nulls last, u.nome`)).rows,
      distribuicoes: (await c.query(
        `select d.id, d.de::text de, d.ate::text ate, d.receitas, d.despesas, d.reserva_percentual, d.reserva, d.distribuido, d.itens, d.observacao, d.criado_em, u.nome criado_por
           from app.distribuicoes_lucros d join app.usuarios u on u.id = d.criado_por order by d.ate desc, d.criado_em desc limit 24`)).rows,
    }));
  }

  @Put('financeiro/socios/quotas')
  async definirQuotas(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const quotas = (Array.isArray(b.quotas) ? b.quotas : []).map((q: Record<string, unknown>) => ({
      usuarioId: uuid(q.usuarioId, 'o sócio')!, percentual: Number(String(q.percentual ?? '').replace(',', '.')),
    })).filter((q) => q.percentual > 0);
    const soma = quotas.reduce((s, q) => s + Math.round(q.percentual * 100), 0);
    if (soma !== 10_000) throw new BadRequestException(`As quotas precisam somar 100% (hoje somam ${(soma / 100).toLocaleString('pt-BR')}%).`);
    return this.gestao(ctx, async (c) => {
      await this.exigirSocio(c, 'define as quotas');
      await c.query('delete from app.quotas_socios');
      for (const q of quotas) await c.query('insert into app.quotas_socios (usuario_id, percentual) values ($1, $2)', [q.usuarioId, q.percentual]);
      return { quotas };
    });
  }

  private async calcularDistribuicao(c: pg.PoolClient, de: string, ate: string, reserva: number) {
    const t = (await c.query<{ receitas: number; despesas: number }>(
      `select coalesce(sum(valor_pago) filter (where natureza = 'receita' and categoria <> 'repasse'), 0)::float8 receitas,
              coalesce(sum(valor_pago) filter (where natureza = 'despesa'), 0)::float8 despesas
         from app.lancamentos where cancelado_em is null and pago_em between $1 and $2`, [de, ate])).rows[0]!;
    const quotas = (await c.query<{ usuarioId: string; nome: string; percentual: number }>(
      `select q.usuario_id "usuarioId", u.nome, q.percentual::float8 percentual from app.quotas_socios q join app.usuarios u on u.id = q.usuario_id order by q.percentual desc`)).rows;
    if (!quotas.length) throw new BadRequestException('Defina as quotas dos sócios primeiro.');
    try {
      return { receitas: t.receitas, despesas: t.despesas, ...distribuirLucros(t.receitas, t.despesas, reserva, quotas) };
    } catch (erro) {
      throw new BadRequestException((erro as Error).message);
    }
  }

  private periodo(b: Record<string, unknown>) {
    const de = data(b.de, 'o início do período')!;
    const ate = data(b.ate, 'o fim do período')!;
    if (ate < de) throw new BadRequestException('O fim vem antes do início.');
    const reserva = b.reservaPercentual === undefined || b.reservaPercentual === '' ? 0 : Number(String(b.reservaPercentual).replace(',', '.'));
    return { de, ate, reserva };
  }

  @Post('financeiro/distribuicoes/simular')
  @HttpCode(200)
  async simular(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const p = this.periodo(b);
    return this.gestao(ctx, async (c) => this.calcularDistribuicao(c, p.de, p.ate, p.reserva));
  }

  @Post('financeiro/distribuicoes')
  async registrarDistribuicao(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const p = this.periodo(b);
    const obs = texto(b.observacao, 'a observação', { obrigatorio: false, max: 1000 });
    return this.gestao(ctx, async (c) => {
      await this.exigirSocio(c, 'registra a distribuição de lucros');
      const d = await this.calcularDistribuicao(c, p.de, p.ate, p.reserva);
      if (d.distribuido <= 0) throw new BadRequestException('Sem lucro no período: nada a distribuir.');
      const r = (await c.query<{ id: string }>(
        `insert into app.distribuicoes_lucros (de, ate, receitas, despesas, reserva_percentual, reserva, distribuido, itens, observacao)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
        [p.de, p.ate, d.receitas, d.despesas, p.reserva, d.reserva, d.distribuido, JSON.stringify(d.itens), obs])).rows[0]!;
      return { id: r.id, ...d };
    });
  }

  // --- 260: cartão de crédito -----------------------------------------------------------------

  @Get('financeiro/cartoes')
  async cartoes(@Contexto() ctx: ContextoRequisicao) {
    return this.gestao(ctx, async (c) => (await c.query(
      `select k.id, k.nome, k.final, k.dia_vencimento, k.ativo,
              (select count(*)::int from app.cartao_itens i where i.cartao_id = k.id and i.situacao = 'pendente') pendentes
         from app.cartoes k order by k.ativo desc, k.nome`)).rows);
  }

  @Post('financeiro/cartoes')
  async criarCartao(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome do cartão', { max: 60 })!;
    const final = texto(b.final, 'o final do cartão', { obrigatorio: false, max: 4 });
    if (final && !/^\d{4}$/.test(final)) throw new BadRequestException('O final do cartão são os 4 últimos números.');
    const dia = inteiro(b.diaVencimento, 'o dia do vencimento', { min: 1, max: 31 });
    return this.gestao(ctx, async (c) => (await c.query('insert into app.cartoes (nome, final, dia_vencimento) values ($1, $2, $3) returning id', [nome, final, dia])).rows[0]);
  }

  /** Importa a fatura (OFX ou planilha CSV). Pagamentos da fatura e estornos entram como ignorados. */
  @Post('financeiro/cartoes/:id/fatura')
  async importarFatura(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const nome = texto(b.arquivoNome, 'o arquivo da fatura', { max: 200 })!;
    const dados = Buffer.from(typeof b.arquivoBase64 === 'string' ? b.arquivoBase64 : '', 'base64');
    if (!dados.length || dados.length > 5_000_000) throw new BadRequestException('Envie a fatura em OFX ou CSV (até 5 MB).');
    let itens: { chave: string; data: string; descricao: string; valor: number; parcela: string | null }[];
    try {
      if (/\.ofx$/i.test(nome) || /<OFX>/i.test(dados.subarray(0, 4000).toString('latin1'))) {
        // No OFX do cartão, a compra vem negativa (débito) e o pagamento, positivo.
        itens = lerOfx(decodificarOfx(dados)).itens.map((i) => ({ chave: i.fitid, data: i.data, descricao: i.descricao, valor: -i.valor, parcela: /\b(\d{1,2}\/\d{1,2})\b/.exec(i.descricao)?.[1] ?? null }));
      } else {
        itens = lerFaturaCsv(dados.toString('utf8'));
      }
    } catch (erro) {
      throw new BadRequestException((erro as Error).message);
    }
    if (!itens.length) throw new BadRequestException('Nenhuma compra encontrada no arquivo. Use o OFX do banco ou um CSV com data, descrição e valor.');
    return this.gestao(ctx, async (c) => {
      const k = (await c.query<{ dia_vencimento: number }>('select dia_vencimento from app.cartoes where id = $1', [id])).rows[0];
      if (!k) throw new NotFoundException('Cartão não encontrado.');
      let novos = 0;
      let ignorados = 0;
      for (const i of itens) {
        const ignorar = i.valor < 0;
        const r = await c.query(
          `insert into app.cartao_itens (cartao_id, fatura, chave, data, descricao, valor, parcela, situacao) values ($1, $2, $3, $4, $5, $6, $7, $8)
           on conflict (cartao_id, chave) do nothing`,
          [id, mesDaFatura(i.data, k.dia_vencimento), i.chave, i.data, i.descricao || 'Compra no cartão', i.valor, i.parcela, ignorar ? 'ignorado' : 'pendente']);
        if (r.rowCount) { novos++; if (ignorar) ignorados++; }
      }
      return { lidos: itens.length, novos, ignorados, repetidos: itens.length - novos };
    });
  }

  @Get('financeiro/cartoes/:id/fatura')
  async fatura(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Query('mes') mesQ?: string) {
    return this.gestao(ctx, async (c) => {
      const faturas = (await c.query<{ mes: string }>(`select distinct to_char(fatura, 'YYYY-MM') mes from app.cartao_itens where cartao_id = $1 order by 1 desc`, [id])).rows.map((r) => r.mes);
      const mes = mesQ && MES.test(mesQ) ? mesQ : faturas[0] ?? null;
      if (!mes) return { faturas, mes: null, total: 0, itens: [] };
      const itens = (await c.query<{ id: string; data: string; descricao: string; valor: number; parcela: string | null; situacao: string; lancamento_id: string | null; lancamento: string | null }>(
        `select i.id, i.data::text data, i.descricao, i.valor::float8 valor, i.parcela, i.situacao, i.lancamento_id, l.descricao lancamento
           from app.cartao_itens i left join app.lancamentos l on l.id = i.lancamento_id where i.cartao_id = $1 and i.fatura = $2 order by i.data, i.descricao`, [id, primeiroDia(mes)])).rows;
      const pendentes = itens.filter((i) => i.situacao === 'pendente');
      const cands = pendentes.length ? (await c.query<{ id: string; natureza: 'despesa'; valor: number; vencimento: string; pago_em: string | null; valor_pago: number | null; descricao: string; pessoa: string | null }>(
        `select l.id, l.natureza, l.valor::float8 valor, l.vencimento::text vencimento, l.pago_em::text pago_em, l.valor_pago::float8 valor_pago, l.descricao, null pessoa
           from app.lancamentos l where l.natureza = 'despesa' and l.cancelado_em is null and l.vencimento between $1::date - 60 and $2::date + 60
            and not exists (select 1 from app.cartao_itens ci where ci.lancamento_id = l.id) and not exists (select 1 from app.extrato_itens x where x.lancamento_id = l.id)`,
        [pendentes.map((p) => p.data).sort()[0], pendentes.map((p) => p.data).sort().at(-1)])).rows : [];
      return {
        faturas, mes, total: Math.round(itens.filter((i) => i.situacao !== 'ignorado').reduce((s, i) => s + i.valor * 100, 0)) / 100,
        itens: itens.map((i) => ({
          ...i, sugestoes: i.situacao !== 'pendente' ? [] : sugerirConciliacao({ data: i.data, valor: -i.valor, descricao: i.descricao }, cands)
            .map((s) => ({ ...s, descricao: cands.find((x) => x.id === s.id)!.descricao })),
        })),
      };
    });
  }

  private async itemCartao(c: pg.PoolClient, id: string) {
    const i = (await c.query<{ id: string; data: string; descricao: string; valor: string; situacao: string }>(
      'select id, data::text data, descricao, valor, situacao from app.cartao_itens where id = $1 for update', [id])).rows[0];
    if (!i) throw new NotFoundException('Item da fatura não encontrado.');
    if (i.situacao !== 'pendente') throw new BadRequestException('Este item já foi conciliado ou ignorado.');
    return i;
  }

  /** Liga a compra a uma despesa já lançada; se estava em aberto, baixa como paga no cartão na data da compra. */
  @Post('financeiro/cartao-itens/:id/conciliar')
  @HttpCode(200)
  async conciliarCartao(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const lancamentoId = uuid(b.lancamentoId, 'a despesa')!;
    return this.gestao(ctx, async (c) => {
      const i = await this.itemCartao(c, id);
      const l = (await c.query<{ pago_em: string | null; natureza: string }>('select pago_em, natureza from app.lancamentos where id = $1 and cancelado_em is null', [lancamentoId])).rows[0];
      if (!l || l.natureza !== 'despesa') throw new NotFoundException('Despesa não encontrada.');
      if (!l.pago_em) await this.baixar(c, lancamentoId, i.data, Number(i.valor), 'cartao');
      await c.query(`update app.cartao_itens set situacao = 'conciliado', lancamento_id = $2 where id = $1`, [id, lancamentoId]);
      return { situacao: 'conciliado' };
    });
  }

  @Post('financeiro/cartao-itens/:id/lancar')
  async lancarCartao(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const categoria = umDe(b.categoria ?? 'outros', 'a categoria', CATEGORIAS)!;
    const descricao = texto(b.descricao, 'a descrição', { obrigatorio: false, max: 300 });
    return this.gestao(ctx, async (c) => {
      const i = await this.itemCartao(c, id);
      const l = (await c.query<{ id: string }>(
        `insert into app.lancamentos (natureza, categoria, descricao, valor, vencimento, pago_em, valor_pago, forma_pagamento, criado_por)
         values ('despesa', $1, $2, $3, $4, $4, $3, 'cartao', app.usuario_atual()) returning id`,
        [categoria, (descricao ?? i.descricao).slice(0, 300), Number(i.valor), i.data])).rows[0]!;
      await c.query(`update app.cartao_itens set situacao = 'conciliado', lancamento_id = $2 where id = $1`, [id, l.id]);
      return { lancamentoId: l.id };
    });
  }

  @Post('financeiro/cartao-itens/:id/ignorar')
  @HttpCode(200)
  async ignorarCartao(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.gestao(ctx, async (c) => {
      await this.itemCartao(c, id);
      await c.query(`update app.cartao_itens set situacao = 'ignorado' where id = $1`, [id]);
      return { situacao: 'ignorado' };
    });
  }
}
