import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { data, texto, umDe, uuid } from '../validacao.js';

const TIPOS = ['audiencia', 'reuniao', 'pericia', 'diligencia', 'sustentacao_oral', 'outro'] as const;
const MODALIDADES = ['presencial', 'virtual', 'hibrida'] as const;
const HORA = /^\d{2}:\d{2}$/;
const MAX_DIAS = 400;

interface Compromisso {
  tipo: string; titulo: string; dia: string; hi: string; hf: string | null; modalidade: string | null;
  link: string | null; endereco: string | null; observacoes: string | null; processoId: string | null; participantes: string[];
}

/** Valida o corpo de criação/edição. Término antes do início = atravessa a meia-noite não é permitido aqui. */
function lerCompromisso(b: Record<string, unknown>): Compromisso {
  const hi = typeof b.horaInicio === 'string' && HORA.test(b.horaInicio) ? b.horaInicio : null;
  const hf = typeof b.horaFim === 'string' && HORA.test(b.horaFim) ? b.horaFim : null;
  if (!hi) throw new BadRequestException('Informe o horário de início.');
  if (hf && hf <= hi) throw new BadRequestException('O horário de término precisa ser depois do início.');
  const link = texto(b.linkSala, 'o link da sala', { obrigatorio: false, max: 500 });
  if (link && !/^https:\/\//.test(link)) throw new BadRequestException('O link da sala precisa começar com https://');
  return {
    tipo: umDe(b.tipo, 'o tipo', TIPOS)!,
    titulo: texto(b.titulo, 'o título', { max: 300 })!,
    dia: data(b.data, 'a data')!,
    hi, hf, link,
    modalidade: umDe(b.modalidade, 'a modalidade', MODALIDADES, { obrigatorio: false }),
    endereco: texto(b.endereco, 'o endereço', { obrigatorio: false, max: 500 }),
    observacoes: texto(b.observacoes, 'as observações', { obrigatorio: false, max: 2000 }),
    processoId: uuid(b.processoId, 'o processo', { obrigatorio: false }),
    participantes: [...new Set((Array.isArray(b.participantes) ? b.participantes : [])
      .filter((x): x is string => typeof x === 'string' && x !== '').map((x) => uuid(x, 'o participante')!))],
  };
}

async function gravarParticipantes(c: pg.PoolClient, eventoId: string, participantes: string[]) {
  await c.query('delete from app.evento_participantes where evento_id = $1', [eventoId]);
  for (const u of participantes) {
    await c.query('insert into app.evento_participantes (evento_id, usuario_id) values ($1, $2)', [eventoId, u]);
  }
}

@Controller('agenda')
@UseGuards(ContextoGuard)
export class AgendaController {
  constructor(private readonly banco: BancoService) {}

  /**
   * Compromissos, prazos fatais em aberto e tarefas com data de um período (padrão: hoje + 13 dias).
   * Datas e horas já vêm no fuso do escritório (data, hora_inicio, hora_fim), prontas para o calendário.
   * escopo=minha: onde participo ou que criei; prazos e tarefas sob minha responsabilidade.
   */
  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('de') de?: string, @Query('ate') ate?: string, @Query('escopo') escopo?: string) {
    const inicio = data(de, 'a data inicial', { obrigatorio: false });
    const fim = data(ate, 'a data final', { obrigatorio: false });
    if (inicio && fim && (fim < inicio || (Date.parse(fim) - Date.parse(inicio)) / 86_400_000 > MAX_DIAS)) {
      throw new BadRequestException(`Período inválido (máximo de ${MAX_DIAS} dias).`);
    }
    const minha = escopo === 'minha';
    return this.banco.comEscritorio(ctx, async (c) => {
      const periodo = await c.query<{ de: string; ate: string }>(
        `select coalesce($1::date, (now() at time zone e.fuso_horario)::date)::text de,
                coalesce($2::date, coalesce($1::date, (now() at time zone e.fuso_horario)::date) + 13)::text ate
           from app.escritorios e where e.id = app.tenant_atual()`, [inicio, fim]);
      const { de: d, ate: a } = periodo.rows[0]!;
      const eventos = await c.query(
        `select ev.id, ev.tipo, ev.titulo, ev.inicio, ev.fim, ev.modalidade, ev.endereco, ev.link_sala, ev.observacoes,
                ev.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, ev.criado_por,
                (ev.inicio at time zone e.fuso_horario)::date::text data,
                to_char(ev.inicio at time zone e.fuso_horario, 'HH24:MI') hora_inicio,
                to_char(ev.fim at time zone e.fuso_horario, 'HH24:MI') hora_fim,
                (select json_agg(json_build_object('id', u.id, 'nome', u.nome) order by u.nome)
                   from app.evento_participantes ep join app.usuarios u on u.id = ep.usuario_id
                  where ep.evento_id = ev.id) participantes
           from app.eventos ev
           join app.escritorios e on e.id = ev.escritorio_id
           left join app.processos pr on pr.id = ev.processo_id
          where ev.cancelado_em is null
            and (ev.inicio at time zone e.fuso_horario)::date between $1::date and $2::date
            and (not $3 or ev.criado_por = app.usuario_atual()
                 or exists (select 1 from app.evento_participantes ep where ep.evento_id = ev.id and ep.usuario_id = app.usuario_atual()))
          order by ev.inicio`,
        [d, a, minha]);
      const prazos = await c.query(
        `select p.id, p.descricao, p.data_vencimento::text data_vencimento, p.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj,
                u.nome responsavel
           from app.prazos p join app.processos pr on pr.id = p.processo_id join app.usuarios u on u.id = p.responsavel_id
          where p.status = 'aberto' and p.data_vencimento between $1::date and $2::date
            and (not $3 or p.responsavel_id = app.usuario_atual())
          order by p.data_vencimento`,
        [d, a, minha]);
      const tarefas = await c.query(
        `select t.id, t.titulo, t.status, (t.data_interna at time zone e.fuso_horario)::date::text data, t.processo_id,
                app.cnj_formatar(pr.numero_cnj) numero_cnj, u.nome responsavel
           from app.tarefas t
           join app.escritorios e on e.id = t.escritorio_id
           left join app.processos pr on pr.id = t.processo_id
           left join app.usuarios u on u.id = t.responsavel_id
          where t.status not in ('concluida', 'cancelada') and t.data_interna is not null
            and (t.data_interna at time zone e.fuso_horario)::date between $1::date and $2::date
            and (not $3 or t.responsavel_id = app.usuario_atual())
          order by t.data_interna`,
        [d, a, minha]);
      return { de: d, ate: a, eventos: eventos.rows, prazos: prazos.rows, tarefas: tarefas.rows };
    });
  }

  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const v = lerCompromisso(b);
    return this.banco.comEscritorio(ctx, async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `insert into app.eventos (processo_id, tipo, titulo, inicio, fim, modalidade, endereco, link_sala, observacoes, criado_por)
         select $1, $2, $3, ($4::date + $5::time) at time zone e.fuso_horario,
                ($4::date + $5::time + coalesce($6::time - $5::time, interval '1 hour')) at time zone e.fuso_horario,
                $7, $8, $9, $10, app.usuario_atual()
           from app.escritorios e where e.id = app.tenant_atual()
         returning id`,
        [v.processoId, v.tipo, v.titulo, v.dia, v.hi, v.hf, v.modalidade, v.endereco, v.link, v.observacoes]);
      const id = rows[0]!.id;
      await gravarParticipantes(c, id, v.participantes.length ? v.participantes : [ctx.usuarioId]);
      return { id };
    });
  }

  /** Edição completa do compromisso (mesmos campos da criação), inclusive participantes. */
  @Patch(':id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const v = lerCompromisso(b);
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(
        `update app.eventos ev
            set processo_id = $2, tipo = $3, titulo = $4,
                inicio = ($5::date + $6::time) at time zone e.fuso_horario,
                fim = ($5::date + $6::time + coalesce($7::time - $6::time, interval '1 hour')) at time zone e.fuso_horario,
                modalidade = $8, endereco = $9, link_sala = $10, observacoes = $11
           from app.escritorios e
          where ev.id = $1 and e.id = ev.escritorio_id and ev.cancelado_em is null
          returning ev.id`,
        [id, v.processoId, v.tipo, v.titulo, v.dia, v.hi, v.hf, v.modalidade, v.endereco, v.link, v.observacoes]);
      if (!r.rows[0]) throw new NotFoundException('Compromisso não encontrado ou cancelado.');
      await gravarParticipantes(c, id, v.participantes.length ? v.participantes : [ctx.usuarioId]);
      return { id };
    });
  }

  @Post(':id/cancelar')
  async cancelar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('update app.eventos set cancelado_em = now() where id = $1 and cancelado_em is null returning id', [id]);
      if (!r.rows[0]) throw new NotFoundException('Compromisso não encontrado ou já cancelado.');
      return { id };
    });
  }
}
