import { BadRequestException, Body, Controller, Delete, Get, Param, Put, Query, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { inteiro, texto, umDe } from '../validacao.js';
import { conferirTeto, ehRecurso, emReais, RECURSOS } from './custo.js';
import { LIMITES_IA } from './limites.js';

/**
 * Custo da IA, modelo por tarefa, preços e acerto (backlog 322, 324, 338, 339 e 340). Quem não vê
 * o financeiro não vê os valores (a RLS de app.ia_chamadas cuida disso).
 */
@Controller('ia')
@UseGuards(ContextoGuard)
export class IaGestaoController {
  constructor(private readonly banco: BancoService) {}

  // --- 322: onde o dinheiro da IA foi -----------------------------------------------------------

  @Get('custo')
  async custo(@Contexto() ctx: ContextoRequisicao, @Query('meses') meses?: string) {
    const janela = inteiro(meses ?? 6, 'os meses', { min: 1, max: 24 });
    return this.banco.comEscritorio(ctx, async (c) => {
      const cfg = (await c.query<{ teto_mes_centavos: number | null }>('select teto_mes_centavos from app.config_ia')).rows[0];
      const gasto = Number((await c.query<{ g: string }>('select app.ia_gasto_mes($1) g', [ctx.escritorioId])).rows[0]?.g ?? 0);
      const porMes = (await c.query(
        `select to_char(date_trunc('month', em), 'MM/YYYY') mes, count(*)::int chamadas,
                sum(tokens_entrada)::bigint entrada, sum(tokens_saida)::bigint saida,
                round(sum(custo_centavos))::int centavos, count(*) filter (where not ok)::int falhas
           from app.ia_chamadas where em > date_trunc('month', now()) - make_interval(months => $1::int)
          group by 1, date_trunc('month', em) order by date_trunc('month', em) desc`, [janela])).rows;
      // Por modelo em cada mês: mostra quanto foi para o modelo leve e quanto para o principal.
      const porModelo = (await c.query<{ mes: string; modelo: string; chamadas: number; entrada: string; saida: string; centavos: number }>(
        `select to_char(date_trunc('month', em), 'MM/YYYY') mes, modelo, count(*)::int chamadas,
                sum(tokens_entrada)::bigint entrada, sum(tokens_saida)::bigint saida, round(sum(custo_centavos))::int centavos
           from app.ia_chamadas where em > date_trunc('month', now()) - make_interval(months => $1::int)
          group by 1, date_trunc('month', em), 2 order by date_trunc('month', em) desc, 6 desc nulls last, 3 desc, 2`, [janela])).rows;
      const porRecurso = (await c.query<{ recurso: string; chamadas: number; centavos: number; modelos: string }>(
        `select recurso, count(*)::int chamadas, round(sum(custo_centavos))::int centavos,
                string_agg(distinct modelo, ', ') modelos
           from app.ia_chamadas where em >= date_trunc('month', now())
          group by 1 order by 3 desc nulls last, 2 desc`)).rows;
      const porPessoa = (await c.query(
        `select coalesce(u.nome, 'rotinas do sistema') pessoa, count(*)::int chamadas, round(sum(ch.custo_centavos))::int centavos
           from app.ia_chamadas ch left join app.usuarios u on u.id = ch.usuario_id
          where ch.em >= date_trunc('month', now()) group by 1 order by 2 desc limit 30`)).rows;
      const semPreco = (await c.query<{ modelo: string }>(
        `select distinct ch.modelo from app.ia_chamadas ch
          where ch.em >= date_trunc('month', now())
            and not exists (select 1 from app.ia_precos p where p.modelo = ch.modelo)`)).rows.map((x) => x.modelo);
      const precos = (await c.query('select modelo, entrada_centavos_mi::text entrada, saida_centavos_mi::text saida, atualizado_em from app.ia_precos order by modelo')).rows;
      return {
        tetoCentavos: cfg?.teto_mes_centavos ?? null,
        gastoCentavos: Math.round(gasto),
        gastoReais: emReais(gasto),
        situacao: conferirTeto({ teto_mes_centavos: cfg?.teto_mes_centavos ?? null, gasto_centavos: gasto }),
        porMes,
        porModelo,
        porRecurso: porRecurso.map((r) => ({ ...r, rotulo: ehRecurso(r.recurso) ? RECURSOS[r.recurso].rotulo : r.recurso })),
        porPessoa,
        // Sem preço cadastrado o SciAdv não inventa: conta os tokens e avisa.
        semPreco,
        precos,
      };
    });
  }

  @Get('chamadas')
  async chamadas(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      itens: (await c.query(
        `select ch.id, ch.recurso, ch.modelo, ch.local, ch.tokens_entrada, ch.tokens_saida,
                round(ch.custo_centavos, 2)::text centavos, ch.ms, ch.ok, ch.erro, ch.em, u.nome pessoa
           from app.ia_chamadas ch left join app.usuarios u on u.id = ch.usuario_id
          order by ch.em desc limit 100`)).rows,
    }));
  }

  @Put('precos')
  async salvarPrecos(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const modelo = texto(b.modelo, 'o modelo', { max: 100 })!;
    const num = (v: unknown, campo: string) => {
      const n = Number(String(v ?? '').replace(',', '.'));
      if (!Number.isFinite(n) || n < 0 || n > 1_000_000) throw new BadRequestException(`${campo} inválido.`);
      return Math.round(n * 10_000) / 10_000;
    };
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p);
      await c.query(
        `insert into app.ia_precos (escritorio_id, modelo, entrada_centavos_mi, saida_centavos_mi) values ($1, $2, $3, $4)
         on conflict (escritorio_id, modelo) do update set entrada_centavos_mi = $3, saida_centavos_mi = $4, atualizado_em = now()`,
        [ctx.escritorioId, modelo, num(b.entrada, 'O preço de entrada'), num(b.saida, 'O preço de saída')]);
      return { modelo };
    });
  }

  @Delete('precos/:modelo')
  async apagarPreco(@Contexto() ctx: ContextoRequisicao, @Param('modelo') modelo: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p);
      await c.query('delete from app.ia_precos where modelo = $1', [modelo]);
      return { ok: true };
    });
  }

  // --- 324: modelo por tarefa --------------------------------------------------------------------

  @Get('modelos')
  async modelos(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const escolhas = (await c.query<{ recurso: string; modelo: string; esforco: string }>(
        'select recurso, modelo, esforco from app.ia_modelos')).rows;
      const local = (await c.query<{ base_url: string | null; modelo_local: string | null }>(
        'select base_url, modelo_local from app.config_ia')).rows[0];
      return {
        local: local ?? { base_url: null, modelo_local: null },
        itens: Object.entries(RECURSOS).map(([recurso, padrao]) => {
          const e = escolhas.find((x) => x.recurso === recurso);
          return {
            recurso, rotulo: padrao.rotulo,
            modelo: e?.modelo ?? padrao.modelo, esforco: e?.esforco ?? padrao.esforco,
            padrao: !e, modeloPadrao: padrao.modelo,
          };
        }),
      };
    });
  }

  @Put('modelos')
  async salvarModelo(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const recurso = texto(b.recurso, 'o recurso', { max: 50 })!;
    if (!ehRecurso(recurso)) throw new BadRequestException('Esse uso da IA não existe.');
    const esforco = umDe(b.esforco, 'o esforço', ['low', 'medium', 'high'] as const, { obrigatorio: false }) ?? 'low';
    const modelo = texto(b.modelo, 'o modelo', { obrigatorio: false, max: 100 });
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p);
      if (!modelo) {
        await c.query('delete from app.ia_modelos where recurso = $1', [recurso]);
        return { recurso, padrao: true };
      }
      await c.query(
        `insert into app.ia_modelos (escritorio_id, recurso, modelo, esforco) values ($1, $2, $3, $4)
         on conflict (escritorio_id, recurso) do update set modelo = $3, esforco = $4, atualizado_em = now()`,
        [ctx.escritorioId, recurso, modelo, esforco]);
      return { recurso, modelo, esforco };
    });
  }

  // --- 338, 339 e 340: o que a IA não faz e o quanto ela acerta ----------------------------------

  @Get('limites')
  limites() {
    return { itens: LIMITES_IA };
  }

  @Get('qualidade')
  async qualidade(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const janela = inteiro(dias ?? 90, 'os dias', { min: 7, max: 730 });
    return this.banco.comEscritorio(ctx, async (c) => {
      const porRecurso = (await c.query<{ recurso: string; amostras: number; seguidas: number }>(
        `select recurso, count(*)::int amostras, count(*) filter (where resultado = 'seguida')::int seguidas
           from app.ia_conferencias where em > now() - make_interval(days => $1) group by 1 order by 2 desc`, [janela])).rows;
      // A sugestão de prazo já era medida antes desta rodada (backlog 235): entra na mesma tabela da tela.
      const prazos = (await c.query<{ amostras: number; seguidas: number }>(
        `select count(*)::int amostras, count(*) filter (where sugestao_resultado = 'seguida')::int seguidas
           from app.prazos where sugestao_resultado is not null and criado_em > now() - make_interval(days => $1)`, [janela])).rows[0]!;
      const itens = [
        ...porRecurso,
        ...(prazos.amostras ? [{ recurso: 'sugestao_prazo', amostras: prazos.amostras, seguidas: prazos.seguidas }] : []),
      ].map((r) => ({
        recurso: r.recurso,
        rotulo: ehRecurso(r.recurso) ? RECURSOS[r.recurso].rotulo : r.recurso,
        amostras: r.amostras,
        acerto: r.amostras ? Math.round((r.seguidas / r.amostras) * 100) : null,
        // Com menos de 10 conferências, a porcentagem ainda não diz nada.
        confiavel: r.amostras >= 10,
      }));
      return { janela, itens, aviso: itens.find((i) => i.confiavel && (i.acerto ?? 100) < 60) ?? null };
    });
  }
}
