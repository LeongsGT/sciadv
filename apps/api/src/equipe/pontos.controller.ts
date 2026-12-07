import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { data, inteiro, texto, uuid } from '../validacao.js';
import { ajustarPesos, custoPorPonto, dividirBonus, montarDia, type ItemDoDia, situacao } from './pontos.js';

const papel = async (c: pg.PoolClient) => (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p;
const gestao = async (c: pg.PoolClient) => ['socio_admin', 'coordenador'].includes((await papel(c)) ?? '');

/**
 * Produtividade por peso (backlog 341 a 347): o que cada tarefa vale, a meta, o custo do ponto, o
 * bônus e o dia que cabe no dia.
 */
@Controller()
@UseGuards(ContextoGuard)
export class PontosController {
  constructor(private readonly banco: BancoService) {}

  // --- 341: o peso de cada tipo de tarefa --------------------------------------------------------

  @Get('pontos/tipos')
  async tipos(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      itens: (await c.query(
        `select t.id, t.nome, t.pontos, t.minutos_tipicos, t.ativo,
                (select count(*)::int from app.tarefas x where x.tipo_tarefa_id = t.id) usos
           from app.tipos_tarefa t order by t.ativo desc, t.pontos desc`)).rows,
      gestao: await gestao(c),
    }));
  }

  @Put('pontos/tipos')
  async salvarTipo(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome do tipo', { max: 80 })!;
    const pontos = inteiro(b.pontos, 'os pontos', { min: 1, max: 1000 });
    const minutos = b.minutosTipicos === undefined || b.minutosTipicos === null || b.minutosTipicos === ''
      ? null : inteiro(b.minutosTipicos, 'os minutos típicos', { min: 1, max: 2400 });
    const id = uuid(b.id, 'o tipo', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papel(c));
      if (id) {
        const r = await c.query('update app.tipos_tarefa set nome = $2, pontos = $3, minutos_tipicos = $4, ativo = $5 where id = $1 returning id',
          [id, nome, pontos, minutos, b.ativo !== false]);
        if (!r.rowCount) throw new NotFoundException('Tipo não encontrado.');
        return { id };
      }
      const novo = await c.query<{ id: string }>(
        `insert into app.tipos_tarefa (escritorio_id, nome, pontos, minutos_tipicos) values ($1, $2, $3, $4)
         on conflict (escritorio_id, nome) do update set pontos = $3, minutos_tipicos = $4, ativo = true returning id`,
        [ctx.escritorioId, nome, pontos, minutos]);
      return { id: novo.rows[0]!.id };
    });
  }

  @Delete('pontos/tipos/:id')
  async apagarTipo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papel(c));
      const usos = (await c.query<{ n: number }>('select count(*)::int n from app.tarefas where tipo_tarefa_id = $1', [id])).rows[0]!.n;
      // Tipo já usado não some: desliga, para o histórico continuar fazendo sentido.
      if (usos) {
        await c.query('update app.tipos_tarefa set ativo = false where id = $1', [id]);
        return { id, desligado: true, usos };
      }
      await c.query('delete from app.tipos_tarefa where id = $1', [id]);
      return { id, apagado: true };
    });
  }

  // --- 341, 342 e 346: o placar do período -------------------------------------------------------

  @Get('pontos')
  async placar(@Contexto() ctx: ContextoRequisicao, @Query('de') de?: string, @Query('ate') ate?: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const hoje = (await c.query<{ d: string }>(
        'select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;
      const inicio = data(de, 'a data inicial', { obrigatorio: false }) ?? `${hoje.slice(0, 7)}-01`;
      const fim = data(ate, 'a data final', { obrigatorio: false }) ?? hoje;
      const todos = await gestao(c);
      const pessoas = (await c.query<{ id: string; nome: string; papel: string; pontos: number; tarefas: number; minutos: number; meta: number | null; prazos_no_prazo: number }>(
        `select u.id, u.nome, u.papel::text papel,
                (select coalesce(sum(t.pontos), 0)::int from app.tarefas t
                  where t.responsavel_id = u.id and app.dia_local(t.concluida_em) between $1 and $2) pontos,
                (select count(*)::int from app.tarefas t
                  where t.responsavel_id = u.id and app.dia_local(t.concluida_em) between $1 and $2 and t.pontos is not null) tarefas,
                (select coalesce(sum(a.minutos), 0)::int from app.apontamentos a
                  where a.usuario_id = u.id and a.data between $1 and $2 and a.minutos is not null) minutos,
                (select m.pontos from app.metas_pontos m
                  where m.usuario_id = u.id and m.mes = date_trunc('month', $1::date)::date) meta,
                (select count(*)::int from app.prazos pz
                  where pz.responsavel_id = u.id and app.dia_local(pz.baixado_em) between $1 and $2
                    and app.dia_local(pz.baixado_em) <= pz.data_vencimento) prazos_no_prazo
           from app.usuarios u
          where u.ativo and not coalesce(u.externo, false) and ($3 or u.id = app.usuario_atual())
          order by 4 desc, u.nome`, [inicio, fim, todos])).rows;
      const metaEquipe = (await c.query<{ pontos: number }>(
        `select pontos from app.metas_pontos where usuario_id is null and mes = date_trunc('month', $1::date)::date`, [inicio])).rows[0]?.pontos ?? null;
      // Quanto do período já passou, para comparar com o esperado até aqui.
      const dias = (await c.query<{ corridos: number; totais: number }>(
        `select greatest(1, least($3::date, $2::date) - $1::date + 1) corridos, ($2::date - $1::date + 1) totais`,
        [inicio, fim, hoje])).rows[0]!;
      return {
        de: inicio,
        ate: fim,
        todos,
        metaEquipe,
        pontosEquipe: pessoas.reduce((s, p) => s + p.pontos, 0),
        dias,
        pessoas: pessoas.map((p) => ({ ...p, ...situacao(p.pontos, p.meta, dias.corridos, dias.totais) })),
      };
    });
  }

  @Put('pontos/metas')
  async salvarMeta(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const mes = data(b.mes, 'o mês')!;
    const pontos = inteiro(b.pontos, 'os pontos', { min: 0, max: 1_000_000 });
    const usuarioId = uuid(b.usuarioId, 'a pessoa', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papel(c));
      const primeiro = `${mes.slice(0, 7)}-01`;
      if (usuarioId) {
        await c.query(
          `insert into app.metas_pontos (escritorio_id, usuario_id, mes, pontos) values ($1, $2, $3, $4)
           on conflict (escritorio_id, usuario_id, mes) where usuario_id is not null
           do update set pontos = $4, atualizado_em = now()`, [ctx.escritorioId, usuarioId, primeiro, pontos]);
      } else {
        await c.query(
          `insert into app.metas_pontos (escritorio_id, usuario_id, mes, pontos) values ($1, null, $2, $3)
           on conflict (escritorio_id, mes) where usuario_id is null
           do update set pontos = $3, atualizado_em = now()`, [ctx.escritorioId, primeiro, pontos]);
      }
      return { mes: primeiro, pontos };
    });
  }

  /** 346: o peso combinado contra o tempo apontado de verdade. */
  @Get('pontos/pesos')
  async pesos(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const tipos = (await c.query<{ tipo: string; pontos: number; minutos_tipicos: number | null; amostras: number; minutos_medianos: number | null }>(
        `select tt.nome tipo, tt.pontos, tt.minutos_tipicos,
                count(*) filter (where m.minutos is not null)::int amostras,
                percentile_cont(0.5) within group (order by m.minutos)::int minutos_medianos
           from app.tipos_tarefa tt
           left join app.tarefas t on t.tipo_tarefa_id = tt.id and t.concluida_em is not null
           left join lateral (select sum(a.minutos) minutos from app.apontamentos a where a.tarefa_id = t.id) m on true
          where tt.ativo group by tt.id, tt.nome, tt.pontos, tt.minutos_tipicos order by tt.pontos desc`)).rows;
      return {
        itens: ajustarPesos(tipos.map((t) => ({
          tipo: t.tipo, pontos: t.pontos, minutosTipicos: t.minutos_tipicos,
          amostras: t.amostras, minutosMedianos: t.minutos_medianos,
        }))),
      };
    });
  }

  // --- 343: quanto custa um ponto ----------------------------------------------------------------

  @Get('pontos/custo')
  async custo(@Contexto() ctx: ContextoRequisicao, @Query('meses') meses?: string) {
    const janela = inteiro(meses ?? 6, 'os meses', { min: 1, max: 24 });
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query<{ pode: boolean }>(`select app.pode('financeiro') pode`)).rows[0]?.pode) {
        return { meses: [], aviso: 'O custo por ponto é do financeiro.' };
      }
      const linhas = (await c.query<{ mes: string; despesas: string; pontos: number; tarefas: number }>(
        `with meses as (
           select generate_series(date_trunc('month', now()) - make_interval(months => $1::int - 1), date_trunc('month', now()), interval '1 month')::date mes)
         select to_char(m.mes, 'MM/YYYY') mes,
                coalesce((select sum(l.valor_pago) from app.lancamentos l
                           where l.natureza = 'despesa' and l.pago_em >= m.mes and l.pago_em < m.mes + interval '1 month'), 0)::text despesas,
                coalesce((select sum(t.pontos) from app.tarefas t
                           where t.concluida_em >= m.mes and t.concluida_em < m.mes + interval '1 month'), 0)::int pontos,
                coalesce((select count(*) from app.tarefas t
                           where t.concluida_em >= m.mes and t.concluida_em < m.mes + interval '1 month' and t.pontos is not null), 0)::int tarefas
           from meses m order by m.mes desc`, [janela])).rows;
      return {
        meses: linhas.map((l) => ({
          mes: l.mes,
          despesasCentavos: Math.round(Number(l.despesas) * 100),
          pontos: l.pontos,
          tarefas: l.tarefas,
          custoPorPontoCentavos: custoPorPonto(Math.round(Number(l.despesas) * 100), l.pontos),
        })),
        aviso: null,
      };
    });
  }

  // --- 345: bônus --------------------------------------------------------------------------------

  @Get('pontos/bonus')
  async bonus(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query<{ pode: boolean }>(`select app.pode('financeiro') pode`)).rows[0]?.pode) return { itens: [] };
      return {
        itens: (await c.query(
          `select p.id, p.inicio::text inicio, p.fim::text fim, p.total_centavos, p.regra, p.fechado_em, u.nome criado_por,
                  coalesce((select json_agg(json_build_object('nome', us.nome, 'pontos', i.pontos, 'prazos', i.prazos_no_prazo,
                                                              'parte', i.parte, 'valor_centavos', i.valor_centavos) order by i.valor_centavos desc)
                              from app.bonus_itens i join app.usuarios us on us.id = i.usuario_id where i.periodo_id = p.id), '[]') itens
             from app.bonus_periodos p left join app.usuarios u on u.id = p.criado_por
            order by p.inicio desc limit 24`)).rows,
      };
    });
  }

  /** Simula ou fecha a divisão do bônus do período. Fechar é do sócio. */
  @Post('pontos/bonus')
  @HttpCode(200)
  async calcularBonus(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const inicio = data(b.inicio, 'o início')!;
    const fim = data(b.fim, 'o fim')!;
    if (fim < inicio) throw new BadRequestException('O fim do período é antes do início.');
    const total = Math.round(Number(String(b.totalReais ?? '0').replace(/[R$\s.]/g, '').replace(',', '.')) * 100);
    if (!Number.isFinite(total) || total < 0) throw new BadRequestException('Valor do bônus inválido.');
    const pesoPontos = Number(b.pesoPontos ?? 0.7);
    const pesoPrazos = Number(b.pesoPrazos ?? 0.3);
    if (!Number.isFinite(pesoPontos) || !Number.isFinite(pesoPrazos) || pesoPontos < 0 || pesoPrazos < 0 || pesoPontos + pesoPrazos <= 0) {
      throw new BadRequestException('Os pesos do bônus precisam somar mais que zero.');
    }
    const fechar = b.fechar === true;
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query<{ pode: boolean }>(`select app.pode('financeiro') pode`)).rows[0]?.pode) {
        throw new BadRequestException('O bônus é do financeiro: peça a um sócio ou à coordenação.');
      }
      if (fechar && (await papel(c)) !== 'socio_admin') throw new BadRequestException('Somente o sócio administrador fecha o bônus.');
      const partes = (await c.query<{ usuario_id: string; nome: string; pontos: number; prazos: number }>(
        `select u.id usuario_id, u.nome,
                (select coalesce(sum(t.pontos), 0)::int from app.tarefas t
                  where t.responsavel_id = u.id and app.dia_local(t.concluida_em) between $1 and $2) pontos,
                (select count(*)::int from app.prazos pz
                  where pz.responsavel_id = u.id and app.dia_local(pz.baixado_em) between $1 and $2
                    and app.dia_local(pz.baixado_em) <= pz.data_vencimento) prazos
           from app.usuarios u where u.ativo and not coalesce(u.externo, false)`, [inicio, fim])).rows;
      const divisao = dividirBonus(
        partes.map((p) => ({ usuarioId: p.usuario_id, nome: p.nome, pontos: p.pontos, prazosNoPrazo: p.prazos })),
        total, { pontos: pesoPontos, prazos: pesoPrazos });
      if (!fechar) return { simulacao: true, inicio, fim, totalCentavos: total, itens: divisao };
      const periodo = (await c.query<{ id: string }>(
        `insert into app.bonus_periodos (escritorio_id, inicio, fim, total_centavos, regra, fechado_em)
         values ($1, $2, $3, $4, $5, now()) returning id`,
        [ctx.escritorioId, inicio, fim, total, { peso_pontos: pesoPontos, peso_prazos: pesoPrazos, observacao: texto(b.observacao, 'a observação', { obrigatorio: false, max: 500 }) }])).rows[0]!;
      for (const d of divisao) {
        await c.query(
          `insert into app.bonus_itens (escritorio_id, periodo_id, usuario_id, pontos, prazos_no_prazo, parte, valor_centavos)
           values ($1, $2, $3, $4, $5, $6, $7)`,
          [ctx.escritorioId, periodo.id, d.usuarioId, d.pontos, d.prazosNoPrazo, d.parte, d.valorCentavos]);
      }
      return { simulacao: false, id: periodo.id, inicio, fim, totalCentavos: total, itens: divisao };
    });
  }

  // --- 347: o dia que cabe no dia ----------------------------------------------------------------

  @Get('pontos/meu-dia')
  async meuDia(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const cap = (await c.query<{ pontos: number }>(
        `select coalesce(u.pontos_por_dia, (select pontos_por_dia from app.config_equipe), 40) pontos
           from app.usuarios u where u.id = app.usuario_atual()`)).rows[0]!.pontos;
      const prazos = (await c.query<{ id: string; titulo: string; vence: string; atrasado: boolean }>(
        `select p.id, p.descricao || ' · ' || app.cnj_formatar(pr.numero_cnj) titulo, p.data_vencimento::text vence,
                p.data_vencimento < (now() at time zone e.fuso_horario)::date atrasado
           from app.prazos p join app.processos pr on pr.id = p.processo_id
           join app.escritorios e on e.id = p.escritorio_id
          where p.status = 'aberto' and p.responsavel_id = app.usuario_atual()
            and p.data_vencimento <= (now() at time zone e.fuso_horario)::date + 3
          order by p.data_vencimento limit 30`)).rows;
      const tarefas = (await c.query<{ id: string; titulo: string; pontos: number | null; quando: string | null; atrasada: boolean }>(
        `select t.id, t.titulo, coalesce(t.pontos, tt.pontos) pontos, t.data_interna::date::text quando,
                t.data_interna::date < (now() at time zone e.fuso_horario)::date atrasada
           from app.tarefas t
           join app.escritorios e on e.id = t.escritorio_id
           left join app.tipos_tarefa tt on tt.id = t.tipo_tarefa_id
          where t.responsavel_id = app.usuario_atual() and t.status not in ('concluida', 'cancelada')
            and (t.data_interna is null or t.data_interna::date <= (now() at time zone e.fuso_horario)::date + 3)
          order by t.data_interna nulls last, t.prioridade limit 40`)).rows;
      const itens: ItemDoDia[] = [
        ...prazos.map((p) => ({ tipo: 'prazo' as const, id: p.id, titulo: p.titulo, pontos: 10, inadiavel: true, quando: p.vence })),
        ...tarefas.map((t) => ({
          tipo: 'tarefa' as const, id: t.id, titulo: t.titulo, pontos: t.pontos ?? 10,
          inadiavel: t.atrasada, quando: t.quando,
        })),
      ];
      return montarDia(itens, cap);
    });
  }
}
