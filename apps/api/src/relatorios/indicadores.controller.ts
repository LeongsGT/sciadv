import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { texto, umDe, uuid } from '../validacao.js';
import { classificarContingencias, type ProcessoContingencia } from './indicadores.js';
import { IndicadoresService } from './indicadores.service.js';

// Indicadores e relatórios, terceira rodada (backlog 261 a 270).

const DATA = /^\d{4}-\d{2}-\d{2}$/;
// Sentença no andamento: códigos de julgamento da TPU do CNJ ou o texto do movimento.
const SENTENCA = `(a.codigo_tpu in (193, 219, 220, 221, 466)
  or app.sem_acento(lower(a.descricao)) ~ '(sentenca|julgad[oa]s? (parcialmente )?(im)?procedente|julgo (parcialmente )?(im)?procedente|^procedencia|^improcedencia|homologad[oa] a? ?(transacao|acordo))')`;

@Controller()
@UseGuards(ContextoGuard)
export class IndicadoresController {
  constructor(private readonly banco: BancoService, private readonly servico: IndicadoresService) {}

  private gestao<T>(ctx: ContextoRequisicao, fn: (c: pg.PoolClient) => Promise<T>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'relatorios', 'Você não tem permissão para ver os relatórios da gestão.');
      return fn(c);
    });
  }

  private async periodo(c: pg.PoolClient, q: Record<string, string | undefined>) {
    const hoje = (await c.query<{ h: string }>('select (now() at time zone fuso_horario)::date::text h from app.escritorios where id = app.tenant_atual()')).rows[0]!.h;
    const de = q.de && DATA.test(q.de) ? q.de : `${Number(hoje.slice(0, 4)) - 1}${hoje.slice(4)}`;
    const ate = q.ate && DATA.test(q.ate) ? q.ate : hoje;
    if (de > ate) throw new BadRequestException('O início do período precisa ser antes do fim.');
    return { de, ate, hoje };
  }

  // --- 261: painel por área -------------------------------------------------------------------

  @Get('relatorios/areas')
  async areas(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    return this.gestao(ctx, async (c) => {
      const p = await this.periodo(c, q);
      const areas = (await c.query(
        `with base as (
           select pr.*, coalesce(pr.area::text, 'sem_area') a, (pr.criado_em at time zone e.fuso_horario)::date entrada,
                  coalesce((select pp.polo::text from app.processo_partes pp where pp.processo_id = pr.id and pp.eh_cliente order by pp.polo limit 1), 'ativo') polo
             from app.processos pr join app.escritorios e on e.id = pr.escritorio_id
              where pr.vinculo = 'carteira' and pr.excluido_em is null),
         cls as (
           select *, case when resultado = 'parcialmente_procedente' then 'parcial'
                          when resultado = 'procedente' then case when polo = 'passivo' then 'desfavoravel' else 'favoravel' end
                          when resultado = 'improcedente' then case when polo = 'passivo' then 'favoravel' else 'desfavoravel' end
                          else null end classe_resultado
             from base)
         select a area,
                count(*) filter (where status <> 'arquivado')::int carteira,
                count(*) filter (where entrada between $1::date and $2::date)::int entradas,
                count(*) filter (where encerrado_em between $1::date and $2::date)::int encerrados,
                round(avg(encerrado_em - entrada) filter (where encerrado_em between $1::date and $2::date))::int tempo_medio_dias,
                count(*) filter (where encerrado_em between $1::date and $2::date and classe_resultado = 'favoravel')::int favoraveis,
                count(*) filter (where encerrado_em between $1::date and $2::date and classe_resultado = 'parcial')::int parciais,
                count(*) filter (where encerrado_em between $1::date and $2::date and classe_resultado = 'desfavoravel')::int desfavoraveis,
                coalesce(sum(valor_causa) filter (where status <> 'arquivado'), 0)::float8 valor_causa
           from cls group by a order by carteira desc, a`, [p.de, p.ate])).rows as { favoraveis: number; parciais: number; desfavoraveis: number }[];
      return {
        ...p,
        areas: areas.map((a) => {
          const julgados = a.favoraveis + a.parciais + a.desfavoraveis;
          return { ...a, exito: julgados ? Math.round(((a.favoraveis + a.parciais / 2) / julgados) * 100) : null };
        }),
      };
    });
  }

  // --- 262: tempo por fase e processos parados -----------------------------------------------

  @Get('relatorios/fases')
  async fases(@Contexto() ctx: ContextoRequisicao, @Query('dias') diasQ?: string) {
    const dias = Math.min(720, Math.max(15, Number(diasQ) || 60));
    return this.gestao(ctx, async (c) => {
      const fases = (await c.query(
        `select (array_agg(f.fase order by f.inicio desc))[1] fase, count(*)::int passagens, count(*) filter (where f.fim is null)::int agora,
                round(avg(extract(epoch from coalesce(f.fim, now()) - f.inicio) / 86400))::int media_dias,
                round(percentile_cont(0.5) within group (order by extract(epoch from coalesce(f.fim, now()) - f.inicio) / 86400))::int mediana_dias
           from app.processo_fases f join app.processos pr on pr.id = f.processo_id and pr.excluido_em is null
          where pr.vinculo = 'carteira' and pr.excluido_em is null group by lower(f.fase) order by agora desc, passagens desc limit 40`)).rows;
      const parados = (await c.query(
        `select pr.id, app.cnj_formatar(pr.numero_cnj) numero, pr.fase, pr.area::text area, u.nome responsavel,
                (current_date - coalesce(pr.ultima_movimentacao_em, pr.criado_em)::date)::int dias
           from app.processos pr left join app.usuarios u on u.id = pr.responsavel_id
          where pr.vinculo = 'carteira' and pr.excluido_em is null and pr.status = 'ativo' and coalesce(pr.ultima_movimentacao_em, pr.criado_em) < now() - make_interval(days => $1)
          order by dias desc limit 100`, [dias])).rows as { fase: string | null }[];
      const porFase = new Map<string, number>();
      for (const x of parados) porFase.set(x.fase ?? 'Sem fase', (porFase.get(x.fase ?? 'Sem fase') ?? 0) + 1);
      return { dias, fases, parados, paradosPorFase: [...porFase.entries()].map(([fase, n]) => ({ fase, processos: n })).sort((a, b) => b.processos - a.processos) };
    });
  }

  // --- 265: jurimetria (tempo até a sentença) ------------------------------------------------

  @Get('relatorios/jurimetria')
  async jurimetria(@Contexto() ctx: ContextoRequisicao) {
    return this.gestao(ctx, async (c) => {
      const varas = (await c.query(
        `with s as (
           select coalesce(nullif(trim(pr.orgao_julgador), ''), 'Não informada') vara, t.sigla tribunal,
                  (select min(a.data_hora) from app.andamentos a where a.processo_id = pr.id) inicio,
                  (select min(a.data_hora) from app.andamentos a where a.processo_id = pr.id and ${SENTENCA}) sentenca
             from app.processos pr left join ref.tribunais t on t.id = pr.tribunal_id
               where pr.excluido_em is null)
         select vara, tribunal, count(*)::int processos, count(sentenca)::int com_sentenca,
                round(avg(extract(epoch from sentenca - inicio) / 86400) filter (where sentenca is not null))::int media_dias,
                round(percentile_cont(0.5) within group (order by extract(epoch from sentenca - inicio) / 86400) filter (where sentenca is not null))::int mediana_dias,
                round(min(extract(epoch from sentenca - inicio) / 86400) filter (where sentenca is not null))::int menor_dias,
                round(max(extract(epoch from sentenca - inicio) / 86400) filter (where sentenca is not null))::int maior_dias
           from s where inicio is not null group by vara, tribunal
          order by count(sentenca) desc, processos desc limit 60`)).rows;
      return { varas, observacao: 'Do primeiro andamento (distribuição) até a primeira sentença, pelos andamentos do DataJud dos processos do próprio escritório. Poucos processos por vara dão um número pouco confiável.' };
    });
  }

  // --- 264: contingências --------------------------------------------------------------------

  @Get('relatorios/contingencias')
  async contingencias(@Contexto() ctx: ContextoRequisicao, @Query('clienteId') clienteId?: string) {
    const id = uuid(clienteId, 'o cliente')!;
    return this.gestao(ctx, async (c) => {
      const cliente = (await c.query<{ nome: string; documento: string | null; tipo: string }>('select nome, documento, tipo from app.pessoas where id = $1', [id])).rows[0];
      if (!cliente) throw new NotFoundException('Cliente não encontrado.');
      const hoje = (await c.query<{ h: string }>('select (now() at time zone fuso_horario)::date::text h from app.escritorios where id = app.tenant_atual()')).rows[0]!.h;
      const ps = (await c.query<ProcessoContingencia>(
        `select app.cnj_formatar(pr.numero_cnj) numero_cnj, pp.polo::text polo, pr.risco, pr.valor_causa::float8 valor_causa, pr.valor_provisionado::float8 valor_provisionado,
                pr.classe, pr.orgao_julgador vara,
                (select string_agg(x.nome, '; ') from app.processo_partes x where x.processo_id = pr.id and not x.eh_cliente and x.polo <> 'terceiro') parte_contraria
           from app.processos pr join app.processo_partes pp on pp.processo_id = pr.id and pp.eh_cliente and pp.pessoa_id = $1
          where pr.status <> 'arquivado' and pr.vinculo = 'carteira' and pr.excluido_em is null
          order by pr.valor_provisionado desc nulls last, pr.valor_causa desc nulls last`, [id])).rows;
      return { cliente, hoje, ...classificarContingencias(ps) };
    });
  }

  // --- 266: relatório periódico ao cliente ---------------------------------------------------

  @Get('clientes/:id/relatorio-periodico')
  async relatorioCliente(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.gestao(ctx, async (c) => (await c.query(
      `select r.frequencia, r.email, r.com_riscos, r.ativo, r.ultimo_envio::text ultimo_envio, u.nome configurado_por
         from app.relatorios_cliente r join app.usuarios u on u.id = r.criado_por where r.pessoa_id = $1`, [id])).rows[0] ?? null);
  }

  @Put('clientes/:id/relatorio-periodico')
  async definirRelatorioCliente(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const frequencia = umDe(b.frequencia, 'a frequência', ['mensal', 'trimestral'] as const)!;
    const email = texto(b.email, 'o e-mail do cliente', { max: 200 })!;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BadRequestException('E-mail inválido.');
    const comRiscos = b.comRiscos === true || b.comRiscos === 'true' || b.comRiscos === 'on';
    const ativo = b.ativo === undefined ? true : b.ativo === true || b.ativo === 'true' || b.ativo === 'on';
    return this.gestao(ctx, async (c) => {
      if (!(await c.query('select 1 from app.pessoas where id = $1', [id])).rowCount) throw new NotFoundException('Cliente não encontrado.');
      await c.query(
        `insert into app.relatorios_cliente (pessoa_id, frequencia, email, com_riscos, ativo) values ($1, $2, $3, $4, $5)
         on conflict (pessoa_id) do update set frequencia = excluded.frequencia, email = excluded.email, com_riscos = excluded.com_riscos,
           ativo = excluded.ativo, criado_por = app.usuario_atual(), atualizado_em = now()`, [id, frequencia, email.toLowerCase(), comRiscos, ativo]);
      return { frequencia, email: email.toLowerCase(), comRiscos, ativo };
    });
  }

  @Post('clientes/:id/relatorio-periodico/enviar')
  @HttpCode(200)
  async enviarRelatorioCliente(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    await this.gestao(ctx, async (c) => {
      if (!(await c.query('select 1 from app.relatorios_cliente where pessoa_id = $1', [id])).rowCount) throw new BadRequestException('Configure o relatório do cliente primeiro.');
    });
    try {
      return { enviado: await this.servico.enviarRelatorioCliente(ctx.escritorioId, id) };
    } catch (erro) {
      throw new BadRequestException((erro as Error).message);
    }
  }

  // --- 267: resumo semanal --------------------------------------------------------------------

  @Get('relatorios/resumo-semanal')
  async resumoSemanal(@Contexto() ctx: ContextoRequisicao) {
    const { hoje } = await this.servico.hojeDoEscritorio(ctx.escritorioId);
    return this.servico.montarResumoSemanal(ctx, hoje);
  }

  @Post('relatorios/resumo-semanal/enviar')
  @HttpCode(200)
  async enviarResumoSemanal(@Contexto() ctx: ContextoRequisicao) {
    const { hoje } = await this.servico.hojeDoEscritorio(ctx.escritorioId);
    const email = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ email: string }>('select email from app.usuarios where id = app.usuario_atual()')).rows[0]!.email);
    try {
      return { enviado: await this.servico.enviarResumoSemanal(ctx.escritorioId, ctx.usuarioId, email, hoje) };
    } catch (erro) {
      throw new BadRequestException((erro as Error).message);
    }
  }

  // --- 269: relatórios salvos -----------------------------------------------------------------

  @Get('relatorios/salvos')
  async salvos(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select r.id, r.nome, r.tipo, r.filtros, r.frequencia, r.destinatarios, r.ultimo_envio::text ultimo_envio, u.nome criado_por, r.criado_por = app.usuario_atual() meu
         from app.relatorios_salvos r join app.usuarios u on u.id = r.criado_por order by r.nome`)).rows);
  }

  @Post('relatorios/salvos')
  async salvar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome do relatório', { max: 100 })!;
    if (nome.length < 3) throw new BadRequestException('Dê um nome de pelo menos 3 letras.');
    const tipo = umDe(b.tipo ?? 'processos', 'o tipo', ['processos'] as const)!;
    const frequencia = umDe(b.frequencia ?? 'nenhuma', 'a frequência', ['nenhuma', 'semanal', 'mensal'] as const)!;
    const f = (b.filtros && typeof b.filtros === 'object' ? b.filtros : {}) as Record<string, unknown>;
    const filtros = {
      ...(uuid(f.clienteId, 'o cliente', { obrigatorio: false }) ? { clienteId: f.clienteId } : {}),
      ...(uuid(f.responsavelId, 'o responsável', { obrigatorio: false }) ? { responsavelId: f.responsavelId } : {}),
      ...(typeof f.status === 'string' && ['ativo', 'suspenso', 'arquivado', 'em_andamento'].includes(f.status) ? { status: f.status } : {}),
    };
    const destinatarios = (Array.isArray(b.destinatarios) ? b.destinatarios : typeof b.destinatarios === 'string' ? [b.destinatarios] : [])
      .map((x) => uuid(x, 'a pessoa')!).filter(Boolean);
    return this.banco.comEscritorio(ctx, async (c) => {
      if (destinatarios.length && (await c.query<{ n: number }>('select count(*)::int n from app.usuarios where id = any($1::uuid[]) and ativo', [destinatarios])).rows[0]!.n !== destinatarios.length) {
        throw new BadRequestException('Alguma pessoa escolhida não está ativa no escritório.');
      }
      return (await c.query('insert into app.relatorios_salvos (nome, tipo, filtros, frequencia, destinatarios) values ($1, $2, $3, $4, $5) returning id',
        [nome, tipo, JSON.stringify(filtros), frequencia, destinatarios])).rows[0];
    });
  }

  @Delete('relatorios/salvos/:id')
  async apagarSalvo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('delete from app.relatorios_salvos where id = $1 and criado_por = app.usuario_atual()', [id]);
      if (!r.rowCount) throw new NotFoundException('Relatório não encontrado (só quem criou apaga).');
      return { id };
    });
  }

  @Post('relatorios/salvos/:id/enviar')
  @HttpCode(200)
  async enviarSalvo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    await this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.relatorios_salvos where id = $1 and criado_por = app.usuario_atual()', [id])).rowCount) throw new NotFoundException('Relatório não encontrado.');
    });
    return { enviados: await this.servico.enviarRelatorioSalvo(ctx.escritorioId, id) };
  }
}
