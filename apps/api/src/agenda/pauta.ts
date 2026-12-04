import { BadRequestException, Body, Controller, Get, Injectable, Logger, Put, Query, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { EmailService } from '../notificacoes/email.service.js';
import { data, uuid } from '../validacao.js';

// Pauta semanal por advogado (backlog 238) e lembrete de audiência e perícia ao cliente e às
// testemunhas (239).

const TIPOS: Record<string, string> = { audiencia: 'Audiência', pericia: 'Perícia', reuniao: 'Reunião', diligencia: 'Diligência', sustentacao_oral: 'Sustentação oral', outro: 'Compromisso' };

@Controller('agenda')
@UseGuards(ContextoGuard)
export class PautaController {
  constructor(private readonly banco: BancoService) {}

  /** Semana (segunda a domingo) de uma pessoa: compromissos, prazos fatais e tarefas com data. */
  @Get('pauta')
  async pauta(@Contexto() ctx: ContextoRequisicao, @Query('inicio') inicio?: string, @Query('pessoaId') pessoaId?: string) {
    const pessoa = uuid(pessoaId, 'a pessoa', { obrigatorio: false }) ?? ctx.usuarioId;
    const dia = data(inicio, 'o início da semana', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const base = (await c.query<{ segunda: string; fuso: string; nome: string | null }>(
        `select (d - ((extract(isodow from d)::int - 1)))::date::text segunda, e.fuso_horario fuso,
                (select nome from app.usuarios where id = $2) nome
           from app.escritorios e, coalesce($1::date, (now() at time zone e.fuso_horario)::date) d
          where e.id = app.tenant_atual()`, [dia, pessoa])).rows[0]!;
      if (!base.nome) throw new BadRequestException('Pessoa não encontrada.');
      const fimSemana = `(${'$1'}::date + 7)`;
      const eventos = (await c.query(
        `select (ev.inicio at time zone $3)::date::text dia, to_char(ev.inicio at time zone $3, 'HH24:MI') hora, to_char(ev.fim at time zone $3, 'HH24:MI') fim,
                ev.tipo::text tipo, ev.titulo, ev.endereco, ev.link_sala, s.nome sala, app.cnj_formatar(pr.numero_cnj) numero_cnj, pe.nome cliente
           from app.eventos ev
           join app.evento_participantes ep on ep.evento_id = ev.id and ep.usuario_id = $2
           left join app.salas s on s.id = ev.sala_id
           left join app.processos pr on pr.id = ev.processo_id
           left join lateral (select p2.nome from app.processo_partes pp join app.pessoas p2 on p2.id = pp.pessoa_id
                               where pp.processo_id = ev.processo_id and pp.eh_cliente limit 1) pe on true
          where ev.cancelado_em is null and (ev.inicio at time zone $3)::date >= $1::date and (ev.inicio at time zone $3)::date < ${fimSemana}
          order by ev.inicio`, [base.segunda, pessoa, base.fuso])).rows;
      const prazos = (await c.query(
        `select p.data_vencimento::text dia, p.hora_vencimento::text hora, p.descricao, app.cnj_formatar(pr.numero_cnj) numero_cnj,
                p.conferido_em is not null conferido
           from app.prazos p join app.processos pr on pr.id = p.processo_id
          where p.status = 'aberto' and p.responsavel_id = $2 and p.data_vencimento >= $1::date and p.data_vencimento < ${fimSemana}
          order by p.data_vencimento, p.hora_vencimento nulls last`, [base.segunda, pessoa])).rows;
      const tarefas = (await c.query(
        `select (t.data_interna at time zone $3)::date::text dia, t.titulo, app.cnj_formatar(pr.numero_cnj) numero_cnj
           from app.tarefas t left join app.processos pr on pr.id = t.processo_id
          where t.responsavel_id = $2 and t.concluida_em is null and t.data_interna is not null
            and (t.data_interna at time zone $3)::date >= $1::date and (t.data_interna at time zone $3)::date < ${fimSemana}
          order by t.data_interna`, [base.segunda, pessoa, base.fuso])).rows;
      const dias = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(`${base.segunda}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + i);
        const iso = d.toISOString().slice(0, 10);
        return {
          dia: iso,
          eventos: eventos.filter((e) => e.dia === iso).map((e) => ({ ...e, tipoRotulo: TIPOS[e.tipo] ?? e.tipo })),
          prazos: prazos.filter((p) => p.dia === iso), tarefas: tarefas.filter((t) => t.dia === iso),
        };
      });
      return { pessoa: { id: pessoa, nome: base.nome }, inicio: base.segunda, dias };
    });
  }

  /** Lembrete ao cliente e às testemunhas: quantos dias antes (vazio desliga). Só a gestão. */
  @Put('lembrete-cliente')
  async configurarLembrete(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const dias = b.dias === null || b.dias === '' || b.dias === undefined ? null : Number(b.dias);
    if (dias !== null && (!Number.isInteger(dias) || dias < 1 || dias > 15)) throw new BadRequestException('Escolha de 1 a 15 dias antes, ou desligue.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]!.p;
      if (!['socio_admin', 'coordenador'].includes(p)) throw new BadRequestException('Somente sócio ou coordenação.');
      await c.query('update app.escritorios set lembrete_cliente_dias = $1 where id = app.tenant_atual()', [dias]);
      return { dias };
    });
  }

  @Get('lembrete-cliente')
  async lembrete(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      dias: (await c.query<{ d: number | null }>('select lembrete_cliente_dias d from app.escritorios where id = app.tenant_atual()')).rows[0]?.d ?? null,
      enviados: (await c.query(
        `select l.enviado_em, l.papel, l.erro, pe.nome pessoa, ev.titulo, ev.inicio
           from app.lembretes_evento l join app.pessoas pe on pe.id = l.pessoa_id join app.eventos ev on ev.id = l.evento_id
          order by l.enviado_em desc limit 30`)).rows,
    }));
  }
}

/** Rotina: e-mail ao cliente e às testemunhas/peritos do processo, N dias antes da audiência ou perícia. */
@Injectable()
export class LembretesAudienciaService {
  private readonly log = new Logger('Lembretes');

  constructor(private readonly banco: BancoService, private readonly email: EmailService) {}

  async enviar(): Promise<number> {
    const fila = await this.banco.comoSistema(async (c) => (await c.query<{
      escritorio_id: string; escritorio: string; evento_id: string; tipo: string; titulo: string; quando: string; endereco: string | null; link_sala: string | null;
      numero: string | null; pessoa_id: string; nome: string; email: string; papel: string;
    }>(
      `select e.id escritorio_id, e.nome escritorio, ev.id evento_id, ev.tipo::text tipo, ev.titulo,
              to_char(ev.inicio at time zone e.fuso_horario, 'DD/MM/YYYY "às" HH24:MI') quando, ev.endereco, ev.link_sala,
              app.cnj_formatar(pr.numero_cnj) numero, x.pessoa_id, pe.nome, pe.email, x.papel
         from app.eventos ev
         join app.escritorios e on e.id = ev.escritorio_id and e.lembrete_cliente_dias is not null
         join app.processos pr on pr.id = ev.processo_id
         join lateral (
           select pp.pessoa_id, 'cliente' papel from app.processo_partes pp where pp.processo_id = ev.processo_id and pp.eh_cliente and pp.pessoa_id is not null
           union
           select pc.pessoa_id, pc.papel from app.processo_contatos pc where pc.processo_id = ev.processo_id and pc.papel in ('testemunha', 'perito')
         ) x on true
         join app.pessoas pe on pe.id = x.pessoa_id and pe.email is not null
        where ev.cancelado_em is null and ev.tipo in ('audiencia', 'pericia')
          and ev.inicio > now() and ev.inicio <= now() + make_interval(days => e.lembrete_cliente_dias)
          and not exists (select 1 from app.lembretes_evento l where l.evento_id = ev.id and l.pessoa_id = x.pessoa_id)
        limit 100`)).rows);
    let n = 0;
    for (const f of fila) {
      const oQue = f.tipo === 'pericia' ? 'a perícia' : 'a audiência';
      const local = [f.endereco, f.link_sala].filter(Boolean).join(' · ');
      const papel = f.papel === 'cliente' ? '' : f.papel === 'testemunha' ? ' Você está indicado(a) como testemunha.' : ' Você está indicado(a) como perito(a).';
      const texto = `Olá, ${f.nome.split(' ')[0]}.\n\nLembramos ${oQue} "${f.titulo}"${f.numero ? ` do processo ${f.numero}` : ''}, marcada para ${f.quando}.`
        + `${local ? `\nLocal: ${local}.` : ''}${papel}\n\nEm caso de dúvida, fale com o escritório.\n\n${f.escritorio}`;
      let erro: string | null = null;
      try {
        await this.email.enviar(f.escritorio_id, f.email, `Lembrete: ${oQue} em ${f.quando}`, texto,
          `<p>${texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').split('\n\n').join('</p><p>').replace(/\n/g, '<br>')}</p>`);
        n++;
      } catch (e) {
        erro = (e as Error).message.slice(0, 300);
        this.log.warn(`Lembrete para ${f.pessoa_id}: ${erro}`);
      }
      await this.banco.comoSistema((c) => c.query(
        `insert into app.lembretes_evento (escritorio_id, evento_id, pessoa_id, papel, erro) values ($1, $2, $3, $4, $5) on conflict do nothing`,
        [f.escritorio_id, f.evento_id, f.pessoa_id, f.papel, erro]));
    }
    return n;
  }
}
