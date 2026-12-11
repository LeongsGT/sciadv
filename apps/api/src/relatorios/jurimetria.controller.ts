import { ExigirRecurso, RecursoGuard } from '../infra/recurso.guard.js';
import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { buscarAmostraDatajud } from '../andamentos/datajud.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { AREAS, RESULTADOS } from './relatorios.controller.js';
import {
  AMOSTRA_MINIMA, analisarPerdaPorCaso, calcularValorEsperado, type CasoEncerrado, estimarChanceExito,
  extrairPedidosFrequentes, montarPainelSocio, resumoDias, resumirAmostraDatajud,
} from './jurimetria.js';
import {
  type Confronto, type Desfecho, montarCarteiraAdversarios, montarRelatorioAnual,
  desfechoDeProcesso, preverEntradaSemanal, SEMANAS_MINIMAS, simularCrescimento,
} from './gestao-carteira.js';

const SENTENCA = `(a.codigo_tpu in (193, 219, 220, 221, 466)
  or app.sem_acento(lower(a.descricao)) ~ '(sentenca|julgad[oa]s? (parcialmente )?(im)?procedente|julgo (parcialmente )?(im)?procedente|^procedencia|^improcedencia|homologad[oa] a? ?(transacao|acordo))')`;

/**
 * Jurimetria e inteligência de dados (backlog 435 a 439 e 446):
 * tempo esperado (vara × classe × fase + amostra externa opcional do DataJud), perfil do juízo,
 * chance de êxito com intervalo de confiança (Wilson 95%), valor esperado contra custo de produção,
 * casos que custaram mais em pontos do que o honorário recebido, e painel do sócio com 6 números.
 *
 * Gestão da carteira (backlog 442, 444, 445 e 448): adversário recorrente, previsão de entrada de
 * trabalho, simulação de crescimento e relatório anual para a reunião de sócios.
 */
@Controller('jurimetria')
@UseGuards(ContextoGuard, RecursoGuard)
@ExigirRecurso('jurimetria')
export class JurimetriaController {
  constructor(private readonly banco: BancoService) {}

  private gestao<T>(ctx: ContextoRequisicao, fn: (c: pg.PoolClient) => Promise<T>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'relatorios', 'Você não tem permissão para ver os relatórios da gestão.');
      return fn(c);
    });
  }

  /**
   * Para os números que somam dinheiro (estimativa, perdas e painel do sócio).
   *
   * Sem a permissão de financeiro, a política de acesso do banco esconde app.lancamentos de quem
   * consulta — e as somas voltam **zero**, não vazias. Honorário, despesa e recebimento zerados
   * fazem a margem do caso parecer melhor do que é, e alguém decide se vale a pena acordar com base
   * num número sem base. Melhor recusar e dizer por quê do que entregar o número errado.
   */
  private gestaoFinanceira<T>(ctx: ContextoRequisicao, fn: (c: pg.PoolClient) => Promise<T>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'relatorios', 'Você não tem permissão para ver os relatórios da gestão.');
      await exigirPermissao(c, 'financeiro',
        'Este número soma honorários, despesas e recebimentos, e sem a permissão de financeiro ele sairia zerado — '
        + 'o que faria o caso parecer mais lucrativo do que é. Peça a permissão de financeiro ao sócio administrador.');
      return fn(c);
    });
  }

  // --- 435: Tempo esperado por vara × classe × fase + amostra externa do DataJud --------------

  @Get('tempo-esperado')
  async tempoEsperado(
    @Contexto() ctx: ContextoRequisicao,
    @Query('vara') vara?: string,
    @Query('classe') classe?: string,
    @Query('tribunal') tribunal?: string,
    @Query('consultarDatajud') consultarDatajud?: string,
  ) {
    const interno = await this.gestao(ctx, async (c) => {
      const linhas = (await c.query<{
        vara: string; classe: string; tribunal: string | null; dias_sentenca: number | null;
      }>(
        `with s as (
           select coalesce(nullif(trim(pr.orgao_julgador), ''), 'Não informada') vara,
                  coalesce(nullif(trim(pr.classe), ''), 'Não informada') classe,
                  t.sigla tribunal,
                  coalesce(pr.data_ajuizamento::timestamptz, (select min(a.data_hora) from app.andamentos a where a.processo_id = pr.id)) inicio,
                  (select min(a.data_hora) from app.andamentos a where a.processo_id = pr.id and ${SENTENCA}) sentenca
             from app.processos pr
             left join ref.tribunais t on t.id = pr.tribunal_id
            where pr.excluido_em is null
              and ($1::text is null or app.sem_acento(lower(coalesce(pr.orgao_julgador, ''))) like '%' || app.sem_acento(lower($1)) || '%')
              and ($2::text is null or app.sem_acento(lower(coalesce(pr.classe, ''))) like '%' || app.sem_acento(lower($2)) || '%')
              and ($3::text is null or upper(coalesce(t.sigla, '')) = upper($3))
         )
         select vara, classe, tribunal,
                case when inicio is not null and sentenca is not null and sentenca >= inicio
                     then extract(epoch from sentenca - inicio) / 86400 else null end dias_sentenca
           from s`,
        [vara?.trim() || null, classe?.trim() || null, tribunal?.trim() || null])).rows;

      const grupos = new Map<string, { vara: string; classe: string; tribunal: string | null; processos: number; dias: number[] }>();
      for (const l of linhas) {
        const k = `${l.vara}|${l.classe}|${l.tribunal ?? ''}`;
        const g = grupos.get(k) ?? { vara: l.vara, classe: l.classe, tribunal: l.tribunal, processos: 0, dias: [] };
        g.processos++;
        if (l.dias_sentenca !== null) g.dias.push(Number(l.dias_sentenca));
        grupos.set(k, g);
      }
      const porVaraClasse = [...grupos.values()]
        .map((g) => ({ vara: g.vara, classe: g.classe, tribunal: g.tribunal, processos: g.processos, ...resumoDias(g.dias) }))
        .sort((a, b) => b.n - a.n || b.processos - a.processos)
        .slice(0, 60);

      const fasesBrutas = (await c.query<{ vara: string; classe: string; fase: string; dias: number }>(
        `select coalesce(nullif(trim(pr.orgao_julgador), ''), 'Não informada') vara,
                coalesce(nullif(trim(pr.classe), ''), 'Não informada') classe,
                f.fase,
                extract(epoch from coalesce(f.fim, now()) - f.inicio) / 86400 dias
           from app.processo_fases f
           join app.processos pr on pr.id = f.processo_id and pr.excluido_em is null
          where ($1::text is null or app.sem_acento(lower(coalesce(pr.orgao_julgador, ''))) like '%' || app.sem_acento(lower($1)) || '%')
            and ($2::text is null or app.sem_acento(lower(coalesce(pr.classe, ''))) like '%' || app.sem_acento(lower($2)) || '%')`,
        [vara?.trim() || null, classe?.trim() || null])).rows;

      const gruposFase = new Map<string, { vara: string; classe: string; fase: string; dias: number[] }>();
      for (const f of fasesBrutas) {
        const k = `${f.vara}|${f.classe}|${f.fase.toLowerCase()}`;
        const g = gruposFase.get(k) ?? { vara: f.vara, classe: f.classe, fase: f.fase, dias: [] };
        g.dias.push(Number(f.dias));
        gruposFase.set(k, g);
      }
      const porFase = [...gruposFase.values()]
        .map((g) => ({ vara: g.vara, classe: g.classe, fase: g.fase, ...resumoDias(g.dias) }))
        .sort((a, b) => b.n - a.n)
        .slice(0, 60);

      return { porVaraClasse, porFase };
    });

    let datajud: (ReturnType<typeof resumirAmostraDatajud> & { tribunal: string; erro?: string }) | null = null;
    if (consultarDatajud === 'sim' && tribunal?.trim() && (vara?.trim() || classe?.trim())) {
      try {
        const amostra = await buscarAmostraDatajud(tribunal.trim(), { orgao: vara, classe });
        datajud = { tribunal: tribunal.trim().toUpperCase(), ...resumirAmostraDatajud(amostra) };
      } catch (erro) {
        datajud = {
          tribunal: tribunal.trim().toUpperCase(),
          processosConsultados: 0, comSentenca: 0, n: 0, temBase: false,
          mediaDias: null, medianaDias: null, p25Dias: null, p75Dias: null, menorDias: null, maiorDias: null,
          aviso: `Não foi possível consultar o DataJud agora: ${(erro as Error).message}.`,
          erro: (erro as Error).message,
        };
      }
    }

    return {
      amostraMinima: AMOSTRA_MINIMA,
      escritorio: interno,
      datajud,
      observacao: `A base do escritório usa a data de distribuição (dataAjuizamento do DataJud) ou, quando ausente, o primeiro andamento. Abaixo de ${AMOSTRA_MINIMA} casos com sentença, o número é marcado como sem base suficiente.`,
    };
  }

  // --- 436: Perfil do juízo -------------------------------------------------------------------

  @Get('perfil-juizo')
  async perfilJuizo(@Contexto() ctx: ContextoRequisicao, @Query('vara') vara?: string, @Query('juiz') juiz?: string) {
    return this.gestao(ctx, async (c) => {
      const processos = (await c.query<{
        id: string; vara: string; juiz: string | null; tribunal: string | null;
        resultado: string | null; polo: string; dias_sentenca: number | null; primeira_sentenca: string | null;
      }>(
        `with s as (
           select pr.id,
                  coalesce(nullif(trim(pr.orgao_julgador), ''), 'Não informada') vara,
                  nullif(trim(pr.juiz), '') juiz,
                  t.sigla tribunal,
                  pr.resultado::text resultado,
                  coalesce((select pp.polo::text from app.processo_partes pp where pp.processo_id = pr.id and pp.eh_cliente order by pp.polo limit 1), 'ativo') polo,
                  coalesce(pr.data_ajuizamento::timestamptz, (select min(a.data_hora) from app.andamentos a where a.processo_id = pr.id)) inicio,
                  (select min(a.data_hora) from app.andamentos a where a.processo_id = pr.id and ${SENTENCA}) primeira_sentenca
             from app.processos pr
             left join ref.tribunais t on t.id = pr.tribunal_id
            where pr.excluido_em is null
              and ($1::text is null or app.sem_acento(lower(coalesce(pr.orgao_julgador, ''))) like '%' || app.sem_acento(lower($1)) || '%')
              and ($2::text is null or app.sem_acento(lower(coalesce(pr.juiz, ''))) like '%' || app.sem_acento(lower($2)) || '%')
         )
         select id, vara, juiz, tribunal, resultado, polo, primeira_sentenca::text primeira_sentenca,
                case when inicio is not null and primeira_sentenca is not null and primeira_sentenca >= inicio
                     then extract(epoch from primeira_sentenca - inicio) / 86400 else null end dias_sentenca
           from s`,
        [vara?.trim() || null, juiz?.trim() || null])).rows;

      const ids = processos.map((p) => p.id);
      const ands = ids.length
        ? (await c.query<{ processo_id: string; descricao: string; data_hora: string }>(
          `select processo_id, descricao, data_hora::text data_hora
             from app.andamentos where processo_id = any($1::uuid[])`, [ids])).rows
        : [];

      const sentPorProc = new Map(processos.map((p) => [p.id, p.primeira_sentenca ? Date.parse(p.primeira_sentenca) : null]));
      const andsPorProc = new Map<string, { processoId: string; descricao: string; ehAntesSentenca: boolean }[]>();
      for (const a of ands) {
        const lim = sentPorProc.get(a.processo_id);
        const ehAntes = lim === null || lim === undefined || Date.parse(a.data_hora) < lim;
        const lista = andsPorProc.get(a.processo_id) ?? [];
        lista.push({ processoId: a.processo_id, descricao: a.descricao, ehAntesSentenca: ehAntes });
        andsPorProc.set(a.processo_id, lista);
      }

      const grupos = new Map<string, {
        vara: string; juiz: string | null; tribunal: string | null; processos: number;
        favoraveis: number; parciais: number; desfavoraveis: number; acordos: number;
        dias: number[]; andamentos: { processoId: string; descricao: string; ehAntesSentenca: boolean }[];
      }>();

      for (const p of processos) {
        const k = `${p.vara}|${p.juiz ?? ''}|${p.tribunal ?? ''}`;
        const g = grupos.get(k) ?? {
          vara: p.vara, juiz: p.juiz, tribunal: p.tribunal, processos: 0,
          favoraveis: 0, parciais: 0, desfavoraveis: 0, acordos: 0, dias: [], andamentos: [],
        };
        g.processos++;
        if (p.resultado === 'acordo') g.acordos++;
        else if (p.resultado === 'parcialmente_procedente') g.parciais++;
        else if (p.resultado === 'procedente') { if (p.polo === 'passivo') g.desfavoraveis++; else g.favoraveis++; }
        else if (p.resultado === 'improcedente') { if (p.polo === 'passivo') g.favoraveis++; else g.desfavoraveis++; }
        if (p.dias_sentenca !== null) g.dias.push(Number(p.dias_sentenca));
        const lista = andsPorProc.get(p.id);
        if (lista) g.andamentos.push(...lista);
        grupos.set(k, g);
      }

      const juizos = [...grupos.values()]
        .map((g) => {
          const julgados = g.favoraveis + g.parciais + g.desfavoraveis;
          const tempo = resumoDias(g.dias);
          return {
            vara: g.vara,
            juiz: g.juiz,
            tribunal: g.tribunal,
            processos: g.processos,
            julgados,
            favoraveis: g.favoraveis,
            parciais: g.parciais,
            desfavoraveis: g.desfavoraveis,
            acordos: g.acordos,
            tempo,
            pedidosFrequentes: extrairPedidosFrequentes(g.andamentos).slice(0, 6),
          };
        })
        .sort((a, b) => b.processos - a.processos)
        .slice(0, 50);

      return { amostraMinima: AMOSTRA_MINIMA, juizos };
    });
  }

  // --- 437 e 438: Chance de êxito e valor esperado do caso ------------------------------------

  @Get('estimativa')
  async estimativa(
    @Contexto() ctx: ContextoRequisicao,
    @Query('area') area?: string,
    @Query('classe') classe?: string,
    @Query('vara') vara?: string,
    @Query('proveito') proveitoQ?: string,
    @Query('pontos') pontosQ?: string,
    @Query('custo') custoQ?: string,
  ) {
    return this.gestaoFinanceira(ctx, async (c) => {
      const historico = (await c.query<{
        area: string | null; classe: string | null; vara: string | null; resultado: string; polo: string;
      }>(
        `select pr.area::text area, pr.classe, pr.orgao_julgador vara, pr.resultado::text resultado,
                coalesce((select pp.polo::text from app.processo_partes pp where pp.processo_id = pr.id and pp.eh_cliente order by pp.polo limit 1), 'ativo') polo
           from app.processos pr
          where pr.excluido_em is null and pr.resultado in ('procedente', 'parcialmente_procedente', 'improcedente')`)).rows;

      const casos: CasoEncerrado[] = historico.map((h) => ({
        area: h.area,
        classe: h.classe,
        vara: h.vara,
        desfecho: h.resultado === 'parcialmente_procedente'
          ? 'parcial'
          : (h.resultado === 'procedente') !== (h.polo === 'passivo')
            ? 'favoravel'
            : 'desfavoravel',
      }));

      const exito = estimarChanceExito(casos, { area, classe, vara });

      // Custo por ponto real dos últimos 180 dias (para estimar custo de produção quando o advogado passa pontos).
      const cppRow = (await c.query<{ despesas: string; pontos: number }>(
        `select coalesce((select sum(l.valor_pago) from app.lancamentos l
                           where l.natureza = 'despesa' and l.cancelado_em is null and l.excluido_em is null
                             and l.pago_em >= current_date - 180), 0)::text despesas,
                coalesce((select sum(t.pontos) from app.tarefas t
                           where t.concluida_em >= now() - interval '180 days' and t.pontos is not null), 0)::int pontos`)).rows[0]!;
      const custoPorPonto = cppRow.pontos > 0 && Number(cppRow.despesas) > 0
        ? Math.round((Number(cppRow.despesas) / cppRow.pontos) * 100) / 100
        : null;

      const proveito = Number(String(proveitoQ ?? '0').replace(',', '.')) || 0;
      const pontos = Number(pontosQ ?? '0') || 0;
      const custoInformado = Number(String(custoQ ?? '0').replace(',', '.')) || 0;
      const custoProducao = custoInformado > 0 ? custoInformado : (pontos > 0 && custoPorPonto ? pontos * custoPorPonto : 0);

      const valorEsperado = calcularValorEsperado(proveito, exito, custoProducao);
      return { exito, custoPorPonto, valorEsperado };
    });
  }

  // --- 439: Onde o escritório perde dinheiro --------------------------------------------------

  @Get('perdas')
  async perdas(@Contexto() ctx: ContextoRequisicao, @Query('dias') diasQ?: string) {
    const dias = Math.min(730, Math.max(30, Number(diasQ) || 180));
    return this.gestaoFinanceira(ctx, async (c) => {
      const cppRow = (await c.query<{ despesas: string; pontos: number }>(
        `select coalesce((select sum(l.valor_pago) from app.lancamentos l
                           where l.natureza = 'despesa' and l.cancelado_em is null and l.excluido_em is null
                             and l.pago_em >= current_date - $1::int), 0)::text despesas,
                coalesce((select sum(t.pontos) from app.tarefas t
                           where t.concluida_em >= now() - make_interval(days => $1) and t.pontos is not null), 0)::int pontos`,
        [dias])).rows[0]!;
      const custoPorPonto = cppRow.pontos > 0 && Number(cppRow.despesas) > 0
        ? Number(cppRow.despesas) / cppRow.pontos
        : null;

      const casos = (await c.query<{
        processo_id: string; numero_cnj: string; cliente: string | null; area: string | null;
        pontos: number; honorarios: string;
      }>(
        `select pr.id processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, pr.area::text area,
                (select string_agg(pp.nome, ', ') from app.processo_partes pp where pp.processo_id = pr.id and pp.eh_cliente) cliente,
                coalesce((select sum(t.pontos) from app.tarefas t
                           where t.processo_id = pr.id and t.concluida_em is not null and t.pontos is not null), 0)::int pontos,
                coalesce((select sum(l.valor_pago) from app.lancamentos l
                           where l.processo_id = pr.id and l.natureza = 'receita' and l.cancelado_em is null and l.excluido_em is null and l.pago_em is not null), 0)::text honorarios
           from app.processos pr
          where pr.excluido_em is null and pr.vinculo = 'carteira'`)).rows;

      return {
        dias,
        ...analisarPerdaPorCaso(
          casos.map((x) => ({
            processoId: x.processo_id, numeroCnj: x.numero_cnj, cliente: x.cliente,
            area: x.area, pontos: x.pontos, honorariosRecebidos: Number(x.honorarios),
          })),
          custoPorPonto,
        ),
      };
    });
  }

  // --- 446: Painel do sócio em uma tela só (seis números + motivo) ----------------------------

  @Get('painel-socio')
  async painelSocio(@Contexto() ctx: ContextoRequisicao) {
    return this.gestaoFinanceira(ctx, async (c) => {
      const r = (await c.query<{
        carteira_ativa: number; entradas_mes: number; encerrados_mes: number;
        prazos_cumpridos_mes: number; prazos_no_prazo_mes: number;
        prazos_cumpridos_ant: number; prazos_no_prazo_ant: number;
        receita_mes: string; receita_ant: string;
        despesa_mes: string; despesa_ant: string;
        pontos_mes: number; pontos_ant: number;
        inadimplencia_atual: string; inadimplencia_ant: string; titulos_vencidos: number;
      }>(
        `select
           (select count(*)::int from app.processos where excluido_em is null and vinculo = 'carteira' and status <> 'arquivado') carteira_ativa,
           (select count(*)::int from app.processos where excluido_em is null and vinculo = 'carteira' and criado_em >= now() - interval '30 days') entradas_mes,
           (select count(*)::int from app.processos where excluido_em is null and vinculo = 'carteira' and encerrado_em >= current_date - 30) encerrados_mes,
           (select count(*)::int from app.prazos where status = 'cumprido' and baixado_em >= now() - interval '30 days') prazos_cumpridos_mes,
           (select count(*)::int from app.prazos where status = 'cumprido' and baixado_em >= now() - interval '30 days' and baixado_em::date <= data_vencimento) prazos_no_prazo_mes,
           (select count(*)::int from app.prazos where status = 'cumprido' and baixado_em >= now() - interval '60 days' and baixado_em < now() - interval '30 days') prazos_cumpridos_ant,
           (select count(*)::int from app.prazos where status = 'cumprido' and baixado_em >= now() - interval '60 days' and baixado_em < now() - interval '30 days' and baixado_em::date <= data_vencimento) prazos_no_prazo_ant,
           coalesce((select sum(valor_pago) from app.lancamentos where natureza = 'receita' and cancelado_em is null and excluido_em is null and pago_em >= current_date - 30), 0)::text receita_mes,
           coalesce((select sum(valor_pago) from app.lancamentos where natureza = 'receita' and cancelado_em is null and excluido_em is null and pago_em >= current_date - 60 and pago_em < current_date - 30), 0)::text receita_ant,
           coalesce((select sum(valor_pago) from app.lancamentos where natureza = 'despesa' and cancelado_em is null and excluido_em is null and pago_em >= current_date - 30), 0)::text despesa_mes,
           coalesce((select sum(valor_pago) from app.lancamentos where natureza = 'despesa' and cancelado_em is null and excluido_em is null and pago_em >= current_date - 60 and pago_em < current_date - 30), 0)::text despesa_ant,
           coalesce((select sum(pontos) from app.tarefas where concluida_em >= now() - interval '30 days' and pontos is not null), 0)::int pontos_mes,
           coalesce((select sum(pontos) from app.tarefas where concluida_em >= now() - interval '60 days' and concluida_em < now() - interval '30 days' and pontos is not null), 0)::int pontos_ant,
           coalesce((select sum(valor) from app.lancamentos where natureza = 'receita' and cancelado_em is null and excluido_em is null and pago_em is null and vencimento < current_date), 0)::text inadimplencia_atual,
           -- A inadimplência de 30 dias atrás é o que estava em aberto NAQUELE dia, e não o que
           -- continua em aberto hoje entre os títulos antigos. Quem venceu antes do corte e foi pago
           -- depois dele estava inadimplente na época: tirá-lo da conta faz o valor anterior
           -- aparecer menor do que era, e a variação mostrada ao sócio inverte de sinal — ele vê a
           -- inadimplência "crescendo" justamente no mês em que a equipe recebeu atrasado. Por isso
           -- a reconstrução olha a situação na data de corte, inclusive o cancelamento e a exclusão.
           coalesce((select sum(valor) from app.lancamentos
                      where natureza = 'receita'
                        and (cancelado_em is null or cancelado_em >= current_date - 30)
                        and (excluido_em is null or excluido_em >= current_date - 30)
                        and (pago_em is null or pago_em >= current_date - 30)
                        and vencimento < current_date - 30), 0)::text inadimplencia_ant,
           (select count(*)::int from app.lancamentos where natureza = 'receita' and cancelado_em is null and excluido_em is null and pago_em is null and vencimento < current_date) titulos_vencidos`)).rows[0]!;

      const carteiraAnterior = Math.max(0, r.carteira_ativa - r.entradas_mes + r.encerrados_mes);
      return {
        numeros: montarPainelSocio({
          carteiraAtiva: r.carteira_ativa,
          carteiraAnterior,
          entradasMes: r.entradas_mes,
          encerradosMes: r.encerrados_mes,
          prazosCumpridosMes: r.prazos_cumpridos_mes,
          prazosNoPrazoMes: r.prazos_no_prazo_mes,
          prazosCumpridosAnt: r.prazos_cumpridos_ant,
          prazosNoPrazoAnt: r.prazos_no_prazo_ant,
          receitaMes: Number(r.receita_mes),
          receitaAnt: Number(r.receita_ant),
          despesaMes: Number(r.despesa_mes),
          despesaAnt: Number(r.despesa_ant),
          pontosMes: r.pontos_mes,
          pontosAnt: r.pontos_ant,
          inadimplenciaAtual: Number(r.inadimplencia_atual),
          inadimplenciaAnterior: Number(r.inadimplencia_ant),
          titulosVencidos: r.titulos_vencidos,
        }),
      };
    });
  }

  // --- 442: Carteira do adversário recorrente ------------------------------------------------

  @Get('adversarios')
  async adversarios(@Contexto() ctx: ContextoRequisicao, @Query('minimo') minimoQ?: string) {
    const minimo = Math.min(50, Math.max(2, Number(minimoQ) || AMOSTRA_MINIMA));
    return this.gestao(ctx, async (c) => {
      const linhas = (await c.query<{
        nome: string; processo_id: string; numero_cnj: string; area: string | null; classe: string | null;
        resultado: string | null; polo: string;
      }>(
        `select pp.nome, pr.id processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj,
                pr.area::text area, pr.classe, pr.resultado,
                coalesce((select p2.polo::text from app.processo_partes p2
                           where p2.processo_id = pr.id and p2.eh_cliente order by p2.polo limit 1), 'ativo') polo
           from app.processo_partes pp
           join app.processos pr on pr.id = pp.processo_id
          where pr.excluido_em is null and pr.vinculo = 'carteira' and not pp.eh_cliente
            and pp.polo in ('ativo', 'passivo')`)).rows;

      const confrontos: Confronto[] = linhas.map((l) => ({
        nome: l.nome,
        processoId: l.processo_id,
        numeroCnj: l.numero_cnj,
        area: l.area,
        classe: l.classe,
        desfecho: desfechoDeProcesso(l.resultado, l.polo) as Desfecho,
      }));
      return montarCarteiraAdversarios(confrontos, minimo);
    });
  }

  // --- 444: Previsão de entrada de trabalho --------------------------------------------------

  @Get('previsao-entrada')
  async previsaoEntrada(@Contexto() ctx: ContextoRequisicao, @Query('semanas') semanasQ?: string) {
    const semanas = Math.min(52, Math.max(SEMANAS_MINIMAS, Number(semanasQ) || 12));
    return this.gestao(ctx, async (c) => {
      // Só semanas inteiras já passadas, e nenhuma anterior à existência do escritório: semana de
      // antes da instalação entra como zero e puxa a mediana para baixo, fazendo a equipe parecer
      // folgada justamente no escritório que acabou de começar a usar o sistema.
      const linhas = (await c.query<{ inicio: string; intimacoes: number; prazos: number }>(
        `with limite as (
           select date_trunc('week', (select min(criado_em) from app.escritorios))::date desde
         ),
         semanas as (
           select generate_series(
             date_trunc('week', current_date) - make_interval(weeks => $1::int),
             date_trunc('week', current_date) - interval '1 week',
             interval '1 week')::date inicio
         )
         select s.inicio::text inicio,
                (select count(*)::int from app.intimacoes i
                  where i.criado_em >= s.inicio and i.criado_em < s.inicio + 7) intimacoes,
                (select count(*)::int from app.prazos pz
                  where pz.criado_em >= s.inicio and pz.criado_em < s.inicio + 7) prazos
           from semanas s, limite l
          where s.inicio >= l.desde
          order by s.inicio`,
        [semanas])).rows;

      const equipe = (await c.query<{ n: number }>(
        `select count(*)::int n from app.usuarios where ativo and not somente_leitura`)).rows[0]!.n;

      return preverEntradaSemanal(
        linhas.map((l) => ({ inicio: l.inicio, intimacoes: l.intimacoes, prazos: l.prazos })),
        equipe,
      );
    });
  }

  // --- 445: Simulação de crescimento da carteira ---------------------------------------------

  @Get('simulacao')
  async simulacao(@Contexto() ctx: ContextoRequisicao, @Query('crescimento') crescimentoQ?: string) {
    const crescimento = Number(crescimentoQ ?? '30');
    return this.gestaoFinanceira(ctx, async (c) => {
      const b = (await c.query<{
        processos: number; prazos_12_semanas: number; pontos_mes: number; receita_mes: string; despesa_mes: string; equipe: number;
      }>(
        `select
           (select count(*)::int from app.processos
             where excluido_em is null and vinculo = 'carteira' and status <> 'arquivado') processos,
           (select count(*)::int from app.prazos where criado_em >= now() - interval '84 days') prazos_12_semanas,
           coalesce((select sum(pontos) from app.tarefas
                      where concluida_em >= now() - interval '30 days' and pontos is not null), 0)::int pontos_mes,
           coalesce((select sum(valor_pago) from app.lancamentos
                      where natureza = 'receita' and cancelado_em is null and excluido_em is null
                        and pago_em >= current_date - 30), 0)::text receita_mes,
           coalesce((select sum(valor_pago) from app.lancamentos
                      where natureza = 'despesa' and cancelado_em is null and excluido_em is null
                        and pago_em >= current_date - 30), 0)::text despesa_mes,
           (select count(*)::int from app.usuarios where ativo and not somente_leitura) equipe`)).rows[0]!;

      return simularCrescimento({
        processosAtivos: b.processos,
        prazosPorSemana: Math.round((b.prazos_12_semanas / 12) * 10) / 10,
        pontosPorMes: b.pontos_mes,
        receitaMes: Number(b.receita_mes),
        despesaMes: Number(b.despesa_mes),
        equipeAtiva: b.equipe,
      }, Number.isFinite(crescimento) ? crescimento : 30);
    });
  }

  // --- 448: Relatório anual para a reunião de sócios -----------------------------------------

  @Get('relatorio-anual')
  async relatorioAnual(@Contexto() ctx: ContextoRequisicao, @Query('ano') anoQ?: string) {
    const hoje = new Date();
    const ano = Math.min(hoje.getUTCFullYear(), Math.max(2000, Number(anoQ) || hoje.getUTCFullYear()));
    return this.gestaoFinanceira(ctx, async (c) => {
      const meses = (await c.query<{ mes: number; entradas: number; encerrados: number; receita: string; despesa: string }>(
        `with m as (
           select generate_series(make_date($1::int, 1, 1), make_date($1::int, 12, 1), interval '1 month')::date inicio
         )
         select extract(month from m.inicio)::int mes,
                (select count(*)::int from app.processos pr
                  where pr.excluido_em is null and pr.vinculo = 'carteira'
                    and pr.criado_em >= m.inicio and pr.criado_em < m.inicio + interval '1 month') entradas,
                (select count(*)::int from app.processos pr
                  where pr.excluido_em is null and pr.vinculo = 'carteira'
                    and pr.encerrado_em >= m.inicio and pr.encerrado_em < (m.inicio + interval '1 month')::date) encerrados,
                coalesce((select sum(l.valor_pago) from app.lancamentos l
                           where l.natureza = 'receita' and l.cancelado_em is null and l.excluido_em is null
                             and l.pago_em >= m.inicio and l.pago_em < (m.inicio + interval '1 month')::date), 0)::text receita,
                coalesce((select sum(l.valor_pago) from app.lancamentos l
                           where l.natureza = 'despesa' and l.cancelado_em is null and l.excluido_em is null
                             and l.pago_em >= m.inicio and l.pago_em < (m.inicio + interval '1 month')::date), 0)::text despesa
           from m order by 1`,
        [ano])).rows;

      // Corte do período: 31 de dezembro do ano pedido, ou hoje, se o ano ainda está em curso.
      const r = (await c.query<{
        corte: string; meses_fechados: number; carteira_fim: number;
        prazos_cumpridos: number; prazos_no_prazo: number; intimacoes: number; pontos: number; inadimplencia: string;
      }>(
        `with corte as (select least(current_date, make_date($1::int, 12, 31)) d)
         select (select d from corte)::text corte,
                (select case when $1::int < extract(year from current_date)::int then 12
                             when $1::int > extract(year from current_date)::int then 0
                             else extract(month from current_date)::int - 1 end) meses_fechados,
                (select count(*)::int from app.processos pr, corte
                  where pr.excluido_em is null and pr.vinculo = 'carteira'
                    and pr.criado_em::date <= corte.d
                    and (pr.encerrado_em is null or pr.encerrado_em > corte.d)) carteira_fim,
                (select count(*)::int from app.prazos pz, corte
                  where pz.status = 'cumprido' and pz.baixado_em is not null
                    and extract(year from pz.baixado_em)::int = $1::int and pz.baixado_em::date <= corte.d) prazos_cumpridos,
                (select count(*)::int from app.prazos pz, corte
                  where pz.status = 'cumprido' and pz.baixado_em is not null
                    and extract(year from pz.baixado_em)::int = $1::int and pz.baixado_em::date <= corte.d
                    and pz.baixado_em::date <= pz.data_vencimento) prazos_no_prazo,
                (select count(*)::int from app.intimacoes i
                  where i.triada_em is not null and extract(year from i.triada_em)::int = $1::int) intimacoes,
                coalesce((select sum(t.pontos)::int from app.tarefas t
                           where t.concluida_em is not null and t.pontos is not null
                             and extract(year from t.concluida_em)::int = $1::int), 0) pontos,
                -- Inadimplência na data de corte, reconstruída: quem venceu antes do corte e só foi
                -- pago depois estava em aberto naquele dia. Olhar só o que continua aberto hoje faz
                -- o ano fechado parecer melhor do que foi.
                coalesce((select sum(l.valor) from app.lancamentos l, corte
                           where l.natureza = 'receita'
                             and (l.cancelado_em is null or l.cancelado_em::date > corte.d)
                             and (l.excluido_em is null or l.excluido_em::date > corte.d)
                             and (l.pago_em is null or l.pago_em > corte.d)
                             and l.vencimento <= corte.d), 0)::text inadimplencia`,
        [ano])).rows[0]!;

      const porArea = (await c.query<{ area: string; processos: number }>(
        `select coalesce(nullif(trim(pr.area::text), ''), 'Sem área') area, count(*)::int processos
           from app.processos pr
          where pr.excluido_em is null and pr.vinculo = 'carteira' and pr.area is not null
          group by 1 order by 2 desc`)).rows;

      const porResultado = (await c.query<{ resultado: string; processos: number }>(
        `select pr.resultado, count(*)::int processos
           from app.processos pr
          where pr.excluido_em is null and pr.vinculo = 'carteira' and pr.resultado is not null
            and extract(year from pr.encerrado_em)::int = $1::int
          group by 1 order by 2 desc`,
        [ano])).rows;

      return montarRelatorioAnual({
        ano,
        meses: meses.map((m) => ({
          mes: m.mes, entradas: m.entradas, encerrados: m.encerrados,
          receita: Number(m.receita), despesa: Number(m.despesa),
        })),
        carteiraNoFim: r.carteira_fim,
        prazosCumpridos: r.prazos_cumpridos,
        prazosNoPrazo: r.prazos_no_prazo,
        intimacoesTriadas: r.intimacoes,
        pontos: r.pontos,
        // O texto da ata e a tabela leem "Cível", e não "civel": o rótulo do jurídico é o mesmo
        // que o resto do sistema mostra.
        porArea: porArea.map((a) => ({ area: AREAS[a.area] ?? a.area, processos: a.processos })),
        porResultado: porResultado.map((r2) => ({ resultado: RESULTADOS[r2.resultado] ?? r2.resultado, processos: r2.processos })),
        inadimplenciaNoFim: Number(r.inadimplencia),
        mesesFechados: Math.max(0, Math.min(12, r.meses_fechados)),
      });
    });
  }
}
