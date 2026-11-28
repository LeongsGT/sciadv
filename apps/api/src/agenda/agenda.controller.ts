import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { data, texto, umDe, uuid } from '../validacao.js';

const TIPOS = ['audiencia', 'reuniao', 'pericia', 'diligencia', 'sustentacao_oral', 'outro'] as const;
const MODALIDADES = ['presencial', 'virtual', 'hibrida'] as const;
const HORA = /^\d{2}:\d{2}$/;

@Controller('agenda')
@UseGuards(ContextoGuard)
export class AgendaController {
  constructor(private readonly banco: BancoService) {}

  /**
   * Compromissos de um período (padrão: hoje + 13 dias) e os prazos fatais em aberto nele.
   * escopo=minha (onde participo ou criei) ou todos.
   */
  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('de') de?: string, @Query('ate') ate?: string, @Query('escopo') escopo?: string) {
    const inicio = data(de, 'a data inicial', { obrigatorio: false });
    const fim = data(ate, 'a data final', { obrigatorio: false });
    const minha = escopo === 'minha';
    return this.banco.comEscritorio(ctx, async (c) => {
      const periodo = await c.query<{ de: string; ate: string }>(
        `select coalesce($1::date, (now() at time zone e.fuso_horario)::date) de,
                coalesce($2::date, coalesce($1::date, (now() at time zone e.fuso_horario)::date) + 13) ate
           from app.escritorios e where e.id = app.tenant_atual()`, [inicio, fim]);
      const { de: d, ate: a } = periodo.rows[0]!;
      const eventos = await c.query(
        `select ev.id, ev.tipo, ev.titulo, ev.inicio, ev.fim, ev.modalidade, ev.endereco, ev.link_sala, ev.observacoes,
                ev.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj,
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
        `select p.id, p.descricao, p.data_vencimento, p.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, u.nome responsavel
           from app.prazos p join app.processos pr on pr.id = p.processo_id join app.usuarios u on u.id = p.responsavel_id
          where p.status = 'aberto' and p.data_vencimento between $1::date and $2::date
            and (not $3 or p.responsavel_id = app.usuario_atual())
          order by p.data_vencimento`,
        [d, a, minha]);
      return { de: d, ate: a, eventos: eventos.rows, prazos: prazos.rows };
    });
  }

  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o tipo', TIPOS)!;
    const titulo = texto(b.titulo, 'o título', { max: 300 })!;
    const dia = data(b.data, 'a data')!;
    const hi = typeof b.horaInicio === 'string' && HORA.test(b.horaInicio) ? b.horaInicio : null;
    const hf = typeof b.horaFim === 'string' && HORA.test(b.horaFim) ? b.horaFim : null;
    if (!hi) throw new BadRequestException('Informe o horário de início.');
    if (hf && hf <= hi) throw new BadRequestException('O horário de término precisa ser depois do início.');
    const modalidade = umDe(b.modalidade, 'a modalidade', MODALIDADES, { obrigatorio: false });
    const link = texto(b.linkSala, 'o link da sala', { obrigatorio: false, max: 500 });
    if (link && !/^https:\/\//.test(link)) throw new BadRequestException('O link da sala precisa começar com https://');
    const endereco = texto(b.endereco, 'o endereço', { obrigatorio: false, max: 500 });
    const observacoes = texto(b.observacoes, 'as observações', { obrigatorio: false, max: 2000 });
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    const participantes = (Array.isArray(b.participantes) ? b.participantes : [])
      .filter((x): x is string => typeof x === 'string').map((x) => uuid(x, 'o participante')!);

    return this.banco.comEscritorio(ctx, async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `insert into app.eventos (processo_id, tipo, titulo, inicio, fim, modalidade, endereco, link_sala, observacoes, criado_por)
         select $1, $2, $3, ($4::date + $5::time) at time zone e.fuso_horario,
                ($4::date + coalesce($6::time, $5::time + interval '1 hour')) at time zone e.fuso_horario,
                $7, $8, $9, $10, app.usuario_atual()
           from app.escritorios e where e.id = app.tenant_atual()
         returning id`,
        [processoId, tipo, titulo, dia, hi, hf, modalidade, endereco, link, observacoes]);
      const id = rows[0]!.id;
      const todos = participantes.length ? [...new Set(participantes)] : [ctx.usuarioId];
      for (const u of todos) {
        await c.query('insert into app.evento_participantes (evento_id, usuario_id) values ($1, $2)', [id, u]);
      }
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
