import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { data, texto, umDe, uuid } from '../validacao.js';

const TIPOS = ['audiencia', 'reuniao', 'pericia', 'diligencia', 'sustentacao_oral', 'outro'] as const;
const MODALIDADES = ['presencial', 'virtual', 'hibrida'] as const;
const RECORRENCIAS = ['diaria', 'semanal', 'quinzenal', 'mensal'] as const;
const HORA = /^\d{2}:\d{2}$/;
const MAX_DIAS = 400;
const MAX_OCORRENCIAS = 200;

interface Compromisso {
  tipo: string; titulo: string; dia: string; hi: string; hf: string | null; modalidade: string | null; salaId: string | null;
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
    salaId: uuid(b.salaId, 'a sala', { obrigatorio: false }),
    endereco: texto(b.endereco, 'o endereço', { obrigatorio: false, max: 500 }),
    observacoes: texto(b.observacoes, 'as observações', { obrigatorio: false, max: 2000 }),
    processoId: uuid(b.processoId, 'o processo', { obrigatorio: false }),
    participantes: [...new Set((Array.isArray(b.participantes) ? b.participantes : [])
      .filter((x): x is string => typeof x === 'string' && x !== '').map((x) => uuid(x, 'o participante')!))],
  };
}

/** Datas da série (backlog 72). Mensal mantém o dia do mês; no mês que não tem o dia (31), usa o último. */
export function datasDaSerie(inicio: string, recorrencia: (typeof RECORRENCIAS)[number], ate: string): string[] {
  const [a, m, d] = inicio.split('-').map(Number) as [number, number, number];
  const datas: string[] = [];
  for (let n = 0; n < MAX_OCORRENCIAS + 1; n++) {
    let dt: Date;
    if (recorrencia === 'mensal') {
      const ultimo = new Date(Date.UTC(a, m - 1 + n + 1, 0)).getUTCDate();
      dt = new Date(Date.UTC(a, m - 1 + n, Math.min(d, ultimo)));
    } else {
      const passo = recorrencia === 'diaria' ? 1 : recorrencia === 'semanal' ? 7 : 14;
      dt = new Date(Date.UTC(a, m - 1, d + n * passo));
    }
    const s = dt.toISOString().slice(0, 10);
    if (s > ate) break;
    datas.push(s);
  }
  if (datas.length > MAX_OCORRENCIAS) throw new BadRequestException(`A série passa de ${MAX_OCORRENCIAS} ocorrências. Escolha uma data final mais próxima.`);
  return datas;
}

async function gravarParticipantes(c: pg.PoolClient, eventoId: string, participantes: string[]) {
  await c.query('delete from app.evento_participantes where evento_id = $1', [eventoId]);
  for (const u of participantes) {
    await c.query('insert into app.evento_participantes (evento_id, usuario_id) values ($1, $2)', [eventoId, u]);
  }
}

/** Sala reservada duas vezes no mesmo horário (backlog 74): recusa e diz com quem choca. */
async function conferirSala(c: pg.PoolClient, ids: string[]) {
  const r = await c.query<{ sala: string; outro: string; quando: string }>(
    `select s.nome sala, b.titulo outro, to_char(b.inicio at time zone e.fuso_horario, 'DD/MM "às" HH24:MI') quando
       from app.eventos a
       join app.eventos b on b.sala_id = a.sala_id and b.id <> a.id and b.cancelado_em is null and a.inicio < b.fim and b.inicio < a.fim
       join app.salas s on s.id = a.sala_id
       join app.escritorios e on e.id = a.escritorio_id
      where a.id = any($1::uuid[]) and a.cancelado_em is null and a.sala_id is not null
      order by b.inicio limit 1`, [ids]);
  const x = r.rows[0];
  if (x) throw new BadRequestException(`A sala "${x.sala}" já está reservada em ${x.quando} (${x.outro}). Escolha outro horário ou outra sala.`);
}

const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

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
                ev.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, ev.criado_por, ev.serie_id, ev.recorrencia,
                ev.sala_id, s.nome sala,
                (ev.inicio at time zone e.fuso_horario)::date::text data,
                to_char(ev.inicio at time zone e.fuso_horario, 'HH24:MI') hora_inicio,
                to_char(ev.fim at time zone e.fuso_horario, 'HH24:MI') hora_fim,
                (select json_agg(json_build_object('id', u.id, 'nome', u.nome) order by u.nome)
                   from app.evento_participantes ep join app.usuarios u on u.id = ep.usuario_id
                  where ep.evento_id = ev.id) participantes
           from app.eventos ev
           join app.escritorios e on e.id = ev.escritorio_id
           left join app.processos pr on pr.id = ev.processo_id
           left join app.salas s on s.id = ev.sala_id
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
      // Compromissos da agenda do Google/Outlook da própria pessoa (backlog 71): só ela vê os títulos.
      const externos = await c.query(
        `select b.id, b.titulo, b.local, b.dia_inteiro, b.inicio, b.fim, ag.provedor, ag.nome agenda,
                (b.inicio at time zone e.fuso_horario)::date::text data,
                to_char(b.inicio at time zone e.fuso_horario, 'HH24:MI') hora_inicio,
                to_char(b.fim at time zone e.fuso_horario, 'HH24:MI') hora_fim
           from app.bloqueios_externos b
           join app.agendas_externas ag on ag.id = b.agenda_id
           join app.escritorios e on e.id = b.escritorio_id
          where b.usuario_id = app.usuario_atual()
            and (b.inicio at time zone e.fuso_horario)::date <= $2::date and (b.fim at time zone e.fuso_horario)::date >= $1::date
          order by b.inicio`,
        [d, a]);
      return { de: d, ate: a, eventos: eventos.rows, prazos: prazos.rows, tarefas: tarefas.rows, externos: externos.rows };
    });
  }

  /** Novo compromisso; com recorrência, cria a série inteira até a data final (backlog 72). */
  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const v = lerCompromisso(b);
    const recorrencia = umDe(b.recorrencia, 'a repetição', RECORRENCIAS, { obrigatorio: false });
    let datas = [v.dia];
    if (recorrencia) {
      const ate = data(b.repetirAte, 'a data final da repetição')!;
      if (ate <= v.dia) throw new BadRequestException('A repetição precisa terminar depois do primeiro compromisso.');
      if (Date.parse(ate) - Date.parse(v.dia) > 731 * 86_400_000) throw new BadRequestException('A repetição pode durar no máximo 2 anos.');
      datas = datasDaSerie(v.dia, recorrencia, ate);
    }
    const serie = recorrencia ? randomUUID() : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      const ids: string[] = [];
      for (const dia of datas) {
        const { rows } = await c.query<{ id: string }>(
          `insert into app.eventos (processo_id, tipo, titulo, inicio, fim, modalidade, endereco, link_sala, observacoes, criado_por,
                                    sala_id, serie_id, recorrencia)
           select $1, $2, $3, ($4::date + $5::time) at time zone e.fuso_horario,
                  ($4::date + $5::time + coalesce($6::time - $5::time, interval '1 hour')) at time zone e.fuso_horario,
                  $7, $8, $9, $10, app.usuario_atual(), $11, $12, $13
             from app.escritorios e where e.id = app.tenant_atual()
           returning id`,
          [v.processoId, v.tipo, v.titulo, dia, v.hi, v.hf, v.modalidade, v.endereco, v.link, v.observacoes, v.salaId, serie, recorrencia]);
        ids.push(rows[0]!.id);
        await gravarParticipantes(c, rows[0]!.id, v.participantes.length ? v.participantes : [ctx.usuarioId]);
      }
      await conferirSala(c, ids);
      return { id: ids[0]!, ocorrencias: ids.length };
    });
  }

  /**
   * Edição completa do compromisso, inclusive participantes. Num compromisso que se repete,
   * escopo=seguintes aplica a este e aos próximos da série, deslocando as datas pela mesma diferença.
   */
  @Patch(':id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const v = lerCompromisso(b);
    const seguintes = b.escopo === 'seguintes';
    return this.banco.comEscritorio(ctx, async (c) => {
      const atual = (await c.query<{ serie_id: string | null; inicio: Date; dia: string }>(
        `select ev.serie_id, ev.inicio, (ev.inicio at time zone e.fuso_horario)::date::text dia
           from app.eventos ev join app.escritorios e on e.id = ev.escritorio_id where ev.id = $1 and ev.cancelado_em is null`, [id])).rows[0];
      if (!atual) throw new NotFoundException('Compromisso não encontrado ou cancelado.');
      const delta = Math.round((Date.parse(v.dia) - Date.parse(atual.dia)) / 86_400_000);
      const r = await c.query<{ id: string }>(
        `update app.eventos ev
            set processo_id = $2, tipo = $3, titulo = $4,
                inicio = (((ev.inicio at time zone e.fuso_horario)::date + $5::int) + $6::time) at time zone e.fuso_horario,
                fim = (((ev.inicio at time zone e.fuso_horario)::date + $5::int) + $6::time + coalesce($7::time - $6::time, interval '1 hour')) at time zone e.fuso_horario,
                modalidade = $8, endereco = $9, link_sala = $10, observacoes = $11, sala_id = $12,
                serie_id = case when $15 then ev.serie_id else null end,
                recorrencia = case when $15 then ev.recorrencia else null end
           from app.escritorios e
          where e.id = ev.escritorio_id and ev.cancelado_em is null
            and (ev.id = $1 or ($15 and ev.serie_id = $13 and ev.inicio > $14))
          returning ev.id`,
        [id, v.processoId, v.tipo, v.titulo, delta, v.hi, v.hf, v.modalidade, v.endereco, v.link, v.observacoes, v.salaId,
          atual.serie_id, atual.inicio, seguintes && !!atual.serie_id]);
      const ids = r.rows.map((x) => x.id);
      for (const e of ids) await gravarParticipantes(c, e, v.participantes.length ? v.participantes : [ctx.usuarioId]);
      await conferirSala(c, ids);
      return { id, alterados: ids.length };
    });
  }

  /** Cancela o compromisso; escopo=seguintes cancela também os próximos da série. */
  @Post(':id/cancelar')
  async cancelar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown> = {}) {
    const seguintes = b?.escopo === 'seguintes';
    return this.banco.comEscritorio(ctx, async (c) => {
      const atual = (await c.query<{ serie_id: string | null; inicio: Date }>(
        'select serie_id, inicio from app.eventos where id = $1 and cancelado_em is null', [id])).rows[0];
      if (!atual) throw new NotFoundException('Compromisso não encontrado ou já cancelado.');
      const r = await c.query(
        `update app.eventos set cancelado_em = now()
          where cancelado_em is null and (id = $1 or ($2 and serie_id = $3 and inicio > $4)) returning id`,
        [id, seguintes && !!atual.serie_id, atual.serie_id, atual.inicio]);
      return { id, cancelados: r.rowCount ?? 0 };
    });
  }

  /**
   * Disponibilidade da equipe (backlog 73): horários livres em comum para as pessoas (e a sala)
   * escolhidas, dia a dia, dentro do expediente.
   */
  @Get('disponibilidade')
  async disponibilidade(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    const de = data(q.de, 'a data')!;
    const dias = Math.min(7, Math.max(1, Number(q.dias) || 1));
    const duracao = Math.min(480, Math.max(15, Number(q.duracao) || 60));
    const expIni = q.inicio && HORA.test(q.inicio) ? minutos(q.inicio) : 8 * 60;
    const expFim = q.fim && HORA.test(q.fim) ? minutos(q.fim) : 19 * 60;
    if (expFim - expIni < duracao) throw new BadRequestException('O expediente é menor que a duração da reunião.');
    const pessoas = (q.participantes ?? '').split(',').filter(Boolean).map((x) => uuid(x, 'o participante')!);
    const sala = uuid(q.salaId, 'a sala', { obrigatorio: false });
    if (!pessoas.length && !sala) throw new BadRequestException('Escolha ao menos uma pessoa ou uma sala.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const ocupados = (await c.query<{ dia: string; ini: string; fim: string; titulo: string; quem: string }>(
        `select (ev.inicio at time zone e.fuso_horario)::date::text dia,
                to_char(ev.inicio at time zone e.fuso_horario, 'HH24:MI') ini,
                case when (ev.fim at time zone e.fuso_horario)::date > (ev.inicio at time zone e.fuso_horario)::date then '24:00'
                     else to_char(ev.fim at time zone e.fuso_horario, 'HH24:MI') end fim,
                ev.titulo,
                coalesce((select string_agg(u.nome, ', ' order by u.nome) from app.evento_participantes ep join app.usuarios u on u.id = ep.usuario_id
                           where ep.evento_id = ev.id and ep.usuario_id = any($3::uuid[])), '')
                  || case when ev.sala_id = $4 then ' (sala)' else '' end quem
           from app.eventos ev join app.escritorios e on e.id = ev.escritorio_id
          where ev.cancelado_em is null
            and (ev.inicio at time zone e.fuso_horario)::date between $1::date and $1::date + ($2::int - 1)
            and (ev.sala_id = $4 or exists (select 1 from app.evento_participantes ep where ep.evento_id = ev.id and ep.usuario_id = any($3::uuid[])))
         union all
         -- Horários ocupados na agenda do Google/Outlook de cada pessoa (sem o título, que é dela).
         select (b.inicio at time zone e.fuso_horario)::date::text,
                case when b.dia_inteiro then '00:00' else to_char(b.inicio at time zone e.fuso_horario, 'HH24:MI') end,
                case when b.dia_inteiro or (b.fim at time zone e.fuso_horario)::date > (b.inicio at time zone e.fuso_horario)::date then '24:00'
                     else to_char(b.fim at time zone e.fuso_horario, 'HH24:MI') end,
                case when b.usuario_id = app.usuario_atual() then b.titulo else 'Compromisso na agenda externa' end,
                u.nome
           from app.bloqueios_externos b join app.escritorios e on e.id = b.escritorio_id join app.usuarios u on u.id = b.usuario_id
          where b.usuario_id = any($3::uuid[])
            and (b.inicio at time zone e.fuso_horario)::date between $1::date and $1::date + ($2::int - 1)
          order by 2`, [de, dias, pessoas, sala])).rows;
      const resultado = [];
      for (let i = 0; i < dias; i++) {
        const dia = new Date(Date.parse(`${de}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
        const fimDeSemana = [0, 6].includes(new Date(`${dia}T12:00:00Z`).getUTCDay());
        const doDia = ocupados.filter((o) => o.dia === dia);
        const livres: { inicio: string; fim: string }[] = [];
        let cursor = expIni;
        for (const o of [...doDia].sort((x, y) => minutos(x.ini) - minutos(y.ini))) {
          const oi = minutos(o.ini);
          const of = o.fim === '24:00' ? 24 * 60 : minutos(o.fim);
          if (oi - cursor >= duracao && cursor < expFim) livres.push({ inicio: hhmm(cursor), fim: hhmm(Math.min(oi, expFim)) });
          cursor = Math.max(cursor, of);
        }
        if (expFim - cursor >= duracao) livres.push({ inicio: hhmm(cursor), fim: hhmm(expFim) });
        resultado.push({
          dia, fimDeSemana,
          livres: livres.filter((l) => minutos(l.fim) - minutos(l.inicio) >= duracao),
          ocupados: doDia.map((o) => ({ inicio: o.ini, fim: o.fim, titulo: o.titulo, quem: o.quem })),
        });
      }
      return { duracao, dias: resultado };
    });
  }

  // --- Link de assinatura (iCal) -----------------------------------------------------

  @Get('assinatura')
  async assinatura(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      ({ ativa: ((await c.query('select 1 from app.agenda_feeds where usuario_id = app.usuario_atual()')).rowCount ?? 0) > 0 }));
  }

  /** Gera (ou troca) o link pessoal. O token só aparece agora; o banco guarda o hash. */
  @Post('assinatura')
  async gerarAssinatura(@Contexto() ctx: ContextoRequisicao) {
    const token = randomBytes(24).toString('base64url');
    await this.banco.comEscritorio(ctx, (c) => c.query(
      `insert into app.agenda_feeds (usuario_id, token_hash) values (app.usuario_atual(), $1)
       on conflict (usuario_id) do update set token_hash = excluded.token_hash, criado_em = now()`,
      [createHash('sha256').update(token).digest('hex')]));
    return { token };
  }

  @Delete('assinatura')
  async apagarAssinatura(@Contexto() ctx: ContextoRequisicao) {
    await this.banco.comEscritorio(ctx, (c) => c.query('delete from app.agenda_feeds where usuario_id = app.usuario_atual()'));
    return { ok: true };
  }
}

/** Salas do escritório (backlog 74). Todos reservam; sócio e coordenação cadastram. */
@Controller('salas')
@UseGuards(ContextoGuard)
export class SalasController {
  constructor(private readonly banco: BancoService) {}

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query('select id, nome, capacidade, ativa from app.salas order by ativa desc, nome')).rows);
  }

  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome da sala', { max: 80 })!;
    const cap = b.capacidade === undefined || b.capacidade === '' || b.capacidade === null ? null : Number(b.capacidade);
    if (cap !== null && (!Number.isInteger(cap) || cap < 1 || cap > 500)) throw new BadRequestException('Capacidade inválida.');
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      try {
        return (await c.query<{ id: string }>('insert into app.salas (nome, capacidade) values ($1, $2) returning id', [nome, cap])).rows[0];
      } catch (erro) {
        if ((erro as { code?: string }).code === '23505') throw new BadRequestException('Já existe uma sala com esse nome.');
        throw erro;
      }
    });
  }

  @Patch(':id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      if ('nome' in b) await c.query('update app.salas set nome = $2 where id = $1', [id, texto(b.nome, 'o nome da sala', { max: 80 })]);
      if ('ativa' in b) await c.query('update app.salas set ativa = $2 where id = $1', [id, b.ativa === true || b.ativa === 'true']);
      return { id };
    });
  }
}

// --- iCal: o programa de agenda (Outlook, Apple, Thunderbird) busca sem sessão, pelo token ---------

const escaparIcs = (t: string) => t.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Quebra linhas em 75 octetos, como pede o RFC 5545. */
function dobrar(linha: string): string {
  const bytes = Buffer.from(linha, 'utf8');
  if (bytes.length <= 75) return linha;
  const partes: string[] = [];
  let atual = '';
  for (const ch of linha) {
    if (Buffer.byteLength(atual + ch, 'utf8') > (partes.length ? 74 : 75)) { partes.push(atual); atual = ''; }
    atual += ch;
  }
  partes.push(atual);
  return partes.join('\r\n ');
}

@Controller('ical')
export class IcalController {
  constructor(private readonly banco: BancoService) {}

  @Get(':token')
  async feed(@Param('token') token: string, @Res() res: Response) {
    const alvo = /^[A-Za-z0-9_-]{20,64}(\.ics)?$/.test(token)
      ? (await this.banco.semEscritorio(async (c) => (await c.query<{ usuario_id: string; escritorio_id: string }>(
        'select * from app.feed_por_token($1)', [createHash('sha256').update(token.replace(/\.ics$/, '')).digest('hex')])).rows[0]))
      : undefined;
    if (!alvo) throw new NotFoundException('Link de agenda inválido ou desativado.');
    const ctx = { escritorioId: alvo.escritorio_id, usuarioId: alvo.usuario_id };
    const { nome, eventos, prazos } = await this.banco.comEscritorio(ctx, async (c) => ({
      nome: (await c.query<{ nome: string }>('select nome from app.usuarios where id = app.usuario_atual()')).rows[0]!.nome,
      eventos: (await c.query<{ id: string; titulo: string; inicio: Date; fim: Date; endereco: string | null; link_sala: string | null;
        observacoes: string | null; sala: string | null; numero: string | null; atualizado_em: Date }>(
        `select ev.id, ev.titulo, ev.inicio, ev.fim, ev.endereco, ev.link_sala, ev.observacoes, s.nome sala,
                app.cnj_formatar(pr.numero_cnj) numero, ev.atualizado_em
           from app.eventos ev
           join app.evento_participantes ep on ep.evento_id = ev.id and ep.usuario_id = app.usuario_atual()
           left join app.salas s on s.id = ev.sala_id
           left join app.processos pr on pr.id = ev.processo_id
          where ev.cancelado_em is null and ev.inicio > now() - interval '60 days' and ev.inicio < now() + interval '400 days'
          order by ev.inicio`)).rows,
      prazos: (await c.query<{ id: string; descricao: string; venc: string; numero: string }>(
        `select p.id, p.descricao, to_char(p.data_vencimento, 'YYYYMMDD') venc, app.cnj_formatar(pr.numero_cnj) numero
           from app.prazos p join app.processos pr on pr.id = p.processo_id
          where p.status = 'aberto' and p.responsavel_id = app.usuario_atual() and p.data_vencimento >= current_date - 30`)).rows,
    }));
    const agora = utc(new Date());
    const linhas = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SciAdv//Agenda//PT-BR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      `X-WR-CALNAME:${escaparIcs(`SciAdv · ${nome}`)}`, 'X-WR-TIMEZONE:America/Sao_Paulo', 'REFRESH-INTERVAL;VALUE=DURATION:PT30M', 'X-PUBLISHED-TTL:PT30M'];
    for (const e of eventos) {
      const local = [e.sala ? `Sala ${e.sala}` : null, e.endereco, e.link_sala].filter(Boolean).join(' · ');
      const desc = [e.numero ? `Processo ${e.numero}` : null, e.link_sala, e.observacoes].filter(Boolean).join('\n');
      linhas.push('BEGIN:VEVENT', `UID:${e.id}@sciadv`, `DTSTAMP:${agora}`, `LAST-MODIFIED:${utc(e.atualizado_em)}`,
        `DTSTART:${utc(e.inicio)}`, `DTEND:${utc(e.fim)}`, `SUMMARY:${escaparIcs(e.titulo)}`,
        ...(local ? [`LOCATION:${escaparIcs(local)}`] : []), ...(desc ? [`DESCRIPTION:${escaparIcs(desc)}`] : []),
        ...(e.link_sala ? [`URL:${e.link_sala}`] : []),
        'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escaparIcs(e.titulo)}`, 'TRIGGER:-PT2H', 'END:VALARM', 'END:VEVENT');
    }
    for (const p of prazos) {
      const fimDia = new Date(Date.UTC(Number(p.venc.slice(0, 4)), Number(p.venc.slice(4, 6)) - 1, Number(p.venc.slice(6)) + 1)).toISOString().slice(0, 10).replace(/-/g, '');
      linhas.push('BEGIN:VEVENT', `UID:prazo-${p.id}@sciadv`, `DTSTAMP:${agora}`, `DTSTART;VALUE=DATE:${p.venc}`, `DTEND;VALUE=DATE:${fimDia}`,
        `SUMMARY:${escaparIcs(`Prazo fatal: ${p.descricao}`)}`, `DESCRIPTION:${escaparIcs(`Processo ${p.numero}`)}`, 'TRANSP:TRANSPARENT', 'END:VEVENT');
    }
    linhas.push('END:VCALENDAR');
    const corpo = linhas.map(dobrar).join('\r\n') + '\r\n';
    res.setHeader('content-type', 'text/calendar; charset=utf-8');
    res.setHeader('content-disposition', 'inline; filename="sciadv.ics"');
    res.setHeader('cache-control', 'private, max-age=300');
    res.end(corpo);
  }
}
