import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { data, texto, umDe, uuid } from '../validacao.js';
import { csvContabil, mesesAPartir, montarDre, PLANO_PADRAO, projetarFluxo, validarRateio, type LancamentoContabil } from './analise.js';
import { dinheiro } from './financeiro.controller.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { FinanceiroBase, AREAS, FIXAS } from './financeiro2-base.js';

/** Resultados e contabilidade: DRE e fluxo projetado, centros de custo, metas e exportação ao contador (backlog 172, 176, 177 e 178). */
@Controller()
@UseGuards(ContextoGuard)
export class ResultadosController extends FinanceiroBase {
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
}
