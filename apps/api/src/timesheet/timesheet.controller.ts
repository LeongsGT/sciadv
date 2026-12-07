import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { planilha } from '../relatorios/xlsx.js';
import { conferirApontamento } from '../empresa/diretrizes.js';
import { data, texto, uuid } from '../validacao.js';

const DATA = /^\d{4}-\d{2}-\d{2}$/;

/** "1:30", "1h30", "1h", "0:45" ou "1,5" (horas) → minutos. */
export function lerDuracao(v: unknown): number {
  const t = typeof v === 'string' ? v.trim().toLowerCase().replace(/\s/g, '') : typeof v === 'number' ? String(v) : '';
  let m: RegExpExecArray | null;
  let min = NaN;
  if ((m = /^(\d{1,2})[:h](\d{1,2})?m?$/.exec(t))) min = Number(m[1]) * 60 + Number(m[2] ?? 0);
  else if ((m = /^(\d{1,3})min$/.exec(t))) min = Number(m[1]);
  else if (/^\d{1,2}([.,]\d{1,2})?$/.test(t)) min = Math.round(Number(t.replace(',', '.')) * 60);
  if (!Number.isFinite(min) || min < 1 || min > 1440) throw new BadRequestException('Tempo inválido. Use, por exemplo, 1:30, 45min ou 2 (horas).');
  return min;
}

/** Processo do apontamento: o informado, ou o da tarefa. */
async function processoDe(c: pg.PoolClient, tarefaId: string | null, processoId: string | null) {
  if (!tarefaId) return processoId;
  const t = (await c.query<{ processo_id: string | null }>('select processo_id from app.tarefas where id = $1', [tarefaId])).rows[0];
  if (!t) throw new NotFoundException('Tarefa não encontrada.');
  return t.processo_id ?? processoId;
}

const SELECT = `
  select a.id, a.usuario_id, u.nome usuario, a.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, a.tarefa_id, t.titulo tarefa,
         a.descricao, a.data::text data, a.minutos, a.iniciado_em, a.faturavel, a.usuario_id = app.usuario_atual() meu,
         (select coalesce(pe.nome, pp.nome) from app.processo_partes pp left join app.pessoas pe on pe.id = pp.pessoa_id
           where pp.processo_id = a.processo_id and pp.eh_cliente order by pp.nome limit 1) cliente,
         (select pp.pessoa_id from app.processo_partes pp
           where pp.processo_id = a.processo_id and pp.eh_cliente and pp.pessoa_id is not null order by pp.nome limit 1) cliente_id
    from app.apontamentos a
    join app.usuarios u on u.id = a.usuario_id
    left join app.processos pr on pr.id = a.processo_id
    left join app.tarefas t on t.id = a.tarefa_id`;

interface Apontamento {
  id: string; usuario_id: string; usuario: string; processo_id: string | null; numero_cnj: string | null; tarefa_id: string | null; tarefa: string | null;
  descricao: string | null; data: string; minutos: number | null; iniciado_em: Date | null; faturavel: boolean; meu: boolean;
  cliente: string | null; cliente_id: string | null;
}

/**
 * Timesheet (backlog 65 e 85): cronômetro na tarefa ou no processo e lançamento manual de horas.
 * Cada pessoa vê as próprias horas; quem tem a permissão de relatórios vê as da equipe (RLS).
 */
@Controller('timesheet')
@UseGuards(ContextoGuard)
export class TimesheetController {
  constructor(private readonly banco: BancoService) {}

  private async listar(ctx: ContextoRequisicao, q: Record<string, string | undefined>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const hoje = (await c.query<{ hoje: string }>(
        `select (now() at time zone fuso_horario)::date::text hoje from app.escritorios where id = app.tenant_atual()`)).rows[0]!.hoje;
      const de = q.de && DATA.test(q.de) ? q.de : `${hoje.slice(0, 8)}01`;
      const ate = q.ate && DATA.test(q.ate) ? q.ate : hoje;
      const usuarioId = uuid(q.usuarioId, 'a pessoa', { obrigatorio: false });
      const processoId = uuid(q.processoId, 'o processo', { obrigatorio: false });
      const rows = (await c.query<Apontamento>(
        `${SELECT}
          where a.minutos is not null and a.data between $1::date and $2::date
            and ($3::uuid is null or a.usuario_id = $3) and ($4::uuid is null or a.processo_id = $4)
          order by a.data desc, a.criado_em desc`, [de, ate, usuarioId, processoId])).rows;
      const itens = q.clienteId ? rows.filter((r) => r.cliente_id === q.clienteId) : rows;
      const somar = (chave: (r: Apontamento) => string | null, nome: (r: Apontamento) => string, semNome: string) => {
        const m = new Map<string, { nome: string; minutos: number; faturaveis: number }>();
        for (const r of itens) {
          const k = chave(r) ?? '—';
          const atual = m.get(k) ?? { nome: chave(r) ? nome(r) : semNome, minutos: 0, faturaveis: 0 };
          atual.minutos += r.minutos!;
          if (r.faturavel) atual.faturaveis += r.minutos!;
          m.set(k, atual);
        }
        return [...m.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.minutos - a.minutos);
      };
      return {
        de, ate, itens,
        total: itens.reduce((s, r) => s + r.minutos!, 0),
        faturavel: itens.filter((r) => r.faturavel).reduce((s, r) => s + r.minutos!, 0),
        porPessoa: somar((r) => r.usuario_id, (r) => r.usuario, ''),
        porCliente: somar((r) => r.cliente_id ?? r.cliente, (r) => r.cliente ?? 'Sem cliente', 'Sem cliente (interno)'),
        porProcesso: somar((r) => r.processo_id, (r) => r.numero_cnj ?? '', 'Sem processo (interno)'),
      };
    });
  }

  @Get()
  async lista(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    return this.listar(ctx, q);
  }

  /** Cronômetro da pessoa (se houver um rodando). */
  @Get('rodando')
  async rodando(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(`${SELECT} where a.usuario_id = app.usuario_atual() and a.minutos is null`)).rows[0] ?? null);
  }

  /** Liga o cronômetro (para o que estiver rodando, que vira apontamento). */
  @Post('iniciar')
  @HttpCode(200)
  async iniciar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tarefaId = uuid(b.tarefaId, 'a tarefa', { obrigatorio: false });
    const processoInformado = uuid(b.processoId, 'o processo', { obrigatorio: false });
    const descricao = texto(b.descricao, 'a descrição', { obrigatorio: false, max: 500 });
    return this.banco.comEscritorio(ctx, async (c) => {
      const parado = await this.pararNoBanco(c);
      const processoId = await processoDe(c, tarefaId, processoInformado);
      const r = await c.query<{ id: string }>(
        `insert into app.apontamentos (processo_id, tarefa_id, descricao, data, iniciado_em)
         select $1, $2, $3, (now() at time zone e.fuso_horario)::date, now() from app.escritorios e where e.id = app.tenant_atual()
         returning id`, [processoId, tarefaId, descricao]);
      return { id: r.rows[0]!.id, parado };
    });
  }

  private async pararNoBanco(c: pg.PoolClient) {
    const r = await c.query<{ id: string; minutos: number }>(
      `update app.apontamentos set minutos = least(1440, greatest(1, round(extract(epoch from now() - iniciado_em) / 60)::int)), iniciado_em = null
        where usuario_id = app.usuario_atual() and minutos is null returning id, minutos`);
    return r.rows[0] ?? null;
  }

  @Post('parar')
  @HttpCode(200)
  async parar(@Contexto() ctx: ContextoRequisicao) {
    const r = await this.banco.comEscritorio(ctx, (c) => this.pararNoBanco(c));
    if (!r) throw new BadRequestException('Não há cronômetro rodando.');
    return r;
  }

  /**
   * Lançamento manual de horas.
   *
   * Backlog 386: antes de gravar, a hora passa pelas diretrizes de faturamento do cliente. Se o
   * cliente não paga aquele tipo de trabalho, a hora é lançada (o escritório precisa saber onde o
   * tempo foi) mas já entra como não faturável, com o motivo guardado — e quem apontou lê isso na
   * hora, não na hora de faturar.
   */
  @Post()
  async lancar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const dia = data(b.data, 'a data')!;
    const minutos = lerDuracao(b.tempo);
    const tarefaId = uuid(b.tarefaId, 'a tarefa', { obrigatorio: false });
    const processoInformado = uuid(b.processoId, 'o processo', { obrigatorio: false });
    const demandaId = uuid(b.demandaId, 'a demanda', { obrigatorio: false });
    const descricao = texto(b.descricao, 'a descrição', { obrigatorio: false, max: 500 });
    const pedido = b.faturavel !== false && b.faturavel !== 'false';
    return this.banco.comEscritorio(ctx, async (c) => {
      const processoId = await processoDe(c, tarefaId, processoInformado);
      const diretriz = await this.conferirDiretriz(c, processoId, demandaId, tarefaId, minutos);
      const faturavel = pedido && diretriz.faturavel;
      const r = await c.query<{ id: string }>(
        `insert into app.apontamentos (processo_id, tarefa_id, demanda_id, descricao, data, minutos, faturavel, diretriz_id, diretriz_motivo)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
        [processoId, tarefaId, demandaId, descricao, dia, minutos, faturavel, diretriz.diretrizId, diretriz.motivo]);
      return { ...r.rows[0], faturavel, diretriz: diretriz.motivo };
    });
  }

  /** O que a diretriz do cliente diz desta hora. Sem cliente ou sem diretriz, não diz nada. */
  private async conferirDiretriz(c: pg.PoolClient, processoId: string | null, demandaId: string | null, tarefaId: string | null, minutos: number) {
    const pessoa = (await c.query<{ id: string }>(
      `select coalesce(
                (select d.pessoa_id from app.demandas d where d.id = $2),
                (select pp.pessoa_id from app.processo_partes pp where pp.processo_id = $1 and pp.eh_cliente limit 1)) id`,
      [processoId, demandaId])).rows[0]?.id;
    if (!pessoa) return { faturavel: true, diretrizId: null, motivo: null };
    const diretrizes = (await c.query<Parameters<typeof conferirApontamento>[0][number]>(
      `select id, especie, titulo, tipo_tarefa_id "tipoTarefaId", faturavel,
              limite_minutos "limiteMinutos", limite_valor::float "limiteValor", gatilho, texto, proibido
         from app.diretrizes_cliente where pessoa_id = $1 and ativo and especie = 'faturamento'`, [pessoa])).rows;
    if (!diretrizes.length) return { faturavel: true, diretrizId: null, motivo: null };
    const tipo = tarefaId
      ? (await c.query<{ t: string | null }>('select tipo_tarefa_id t from app.tarefas where id = $1', [tarefaId])).rows[0]?.t ?? null
      : null;
    const r = conferirApontamento(diretrizes, tipo, minutos);
    return { faturavel: r.faturavel, diretrizId: r.diretrizId, motivo: r.motivo };
  }

  @Patch(':id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const campos: [string, unknown][] = [];
    if ('tempo' in b) campos.push(['minutos', lerDuracao(b.tempo)]);
    if ('data' in b) campos.push(['data', data(b.data, 'a data')]);
    if ('descricao' in b) campos.push(['descricao', texto(b.descricao, 'a descrição', { obrigatorio: false, max: 500 })]);
    if ('faturavel' in b) campos.push(['faturavel', b.faturavel === true || b.faturavel === 'true' || b.faturavel === 'on']);
    if (!campos.length) throw new BadRequestException('Nada para alterar.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const sets = campos.map(([col], i) => `${col} = $${i + 2}`).join(', ');
      const r = await c.query(
        `update app.apontamentos set ${sets} where id = $1 and usuario_id = app.usuario_atual() and minutos is not null returning id`,
        [id, ...campos.map(([, v]) => v)]);
      if (!r.rows[0]) throw new NotFoundException('Apontamento não encontrado (só dá para alterar os seus).');
      return { id };
    });
  }

  @Delete(':id')
  async excluir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('delete from app.apontamentos where id = $1 and usuario_id = app.usuario_atual() returning id', [id]);
      if (!r.rows[0]) throw new NotFoundException('Apontamento não encontrado (só dá para excluir os seus).');
      return { id };
    });
  }

  /** O timesheet do período em planilha do Excel. */
  @Get('planilha')
  async planilhaXlsx(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>, @Res() res: Response) {
    const r = await this.listar(ctx, q);
    const br = (d: string) => d.split('-').reverse().join('/');
    const arquivo = planilha({
      aba: 'Timesheet',
      titulo: `Timesheet de ${br(r.de)} a ${br(r.ate)} · ${(r.total / 60).toFixed(2).replace('.', ',')} h`,
      colunas: [{ nome: 'Data', largura: 12 }, { nome: 'Pessoa', largura: 22 }, { nome: 'Cliente', largura: 28 }, { nome: 'Processo', largura: 27 },
        { nome: 'Tarefa', largura: 30 }, { nome: 'Descrição', largura: 40 }, { nome: 'Horas', largura: 9 }, { nome: 'Faturável', largura: 10 }],
      linhas: r.itens.map((i) => [{ data: i.data }, i.usuario, i.cliente, i.numero_cnj, i.tarefa, i.descricao,
        Math.round((i.minutos! / 60) * 100) / 100, i.faturavel ? 'sim' : 'não']),
    });
    res.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('content-length', String(arquivo.length));
    res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`timesheet-${r.de}-a-${r.ate}.xlsx`)}`);
    res.end(arquivo);
  }
}
