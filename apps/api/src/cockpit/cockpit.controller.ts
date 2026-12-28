import { Controller, Get, UseGuards } from '@nestjs/common';
import { calcularPrazo } from '@sciadv/prazos';
import { BancoService } from '../banco/banco.service.js';
import { emSequencia } from '../sequencia.js';
import { CalendarioService } from '../calendario/calendario.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';

/**
 * Cockpit "Meu dia" (PRD RF-X.1): alertas críticos, prazos fatais dos próximos 5 dias úteis,
 * audiências de hoje, tarefas aguardando minha revisão e intimações pendentes.
 * Sócio e coordenador veem os prazos do escritório inteiro; os demais, só os seus.
 */
@Controller('cockpit')
@UseGuards(ContextoGuard)
export class CockpitController {
  constructor(
    private readonly banco: BancoService,
    private readonly calendario: CalendarioService,
  ) {}

  @Get()
  async meuDia(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const base = await c.query<{ nome: string; papel: string; escritorio: string; hoje: string }>(
        `select u.nome, u.papel, e.nome escritorio, (now() at time zone e.fuso_horario)::date hoje
           from app.usuarios u join app.escritorios e on e.id = u.escritorio_id
          where u.id = app.usuario_atual()`,
      );
      const eu = base.rows[0];
      if (!eu) return { erro: 'Usuário não encontrado neste escritório' };
      const gestor = eu.papel === 'socio_admin' || eu.papel === 'coordenador';

      // Limite = 5º dia útil a partir de hoje (inclusive), pelo calendário nacional.
      const eventos = await this.calendario.eventos(c, eu.hoje, null, null);
      const ontem = new Date(Date.parse(`${eu.hoje}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
      const limite = calcularPrazo({ dataPublicacao: ontem, quantidade: 5, unidade: 'dias_uteis', eventos }).vencimento;

      const [alertas, prazos, audiencias, revisao, intimacoes, minhasTarefas, agenda] = await emSequencia([
        () => c.query(
          `select id, tipo, titulo, corpo, criado_em
             from app.alertas
            where destinatario_id = app.usuario_atual() and nivel = 'critico' and ciente_em is null
            order by criado_em desc limit 10`,
        ),
        () => c.query(
          `select p.id, p.processo_id, p.descricao, p.data_vencimento, p.status,
                  app.cnj_formatar(pr.numero_cnj) numero_cnj, pr.classe,
                  u.nome responsavel, p.responsavel_id = app.usuario_atual() meu,
                  (select json_agg(json_build_object('tipo', m.tipo, 'limite_em', m.limite_em, 'concluido', m.concluido_em is not null)
                                   order by m.limite_em)
                     from app.prazo_marcos m where m.prazo_id = p.id) marcos
             from app.prazos p
             join app.processos pr on pr.id = p.processo_id
             join app.usuarios u on u.id = p.responsavel_id
            where p.status = 'aberto' and p.data_vencimento <= $1::date
              and ($2 or p.responsavel_id = app.usuario_atual())
            order by p.data_vencimento, p.criado_em`,
          [limite, gestor],
        ),
        () => c.query(
          `select ev.id, ev.titulo, ev.inicio, ev.fim, ev.modalidade, ev.link_sala, ev.endereco,
                  app.cnj_formatar(pr.numero_cnj) numero_cnj
             from app.eventos ev
             join app.escritorios e on e.id = ev.escritorio_id
             left join app.processos pr on pr.id = ev.processo_id
            where ev.tipo = 'audiencia' and ev.cancelado_em is null
              and (ev.inicio at time zone e.fuso_horario)::date = $1::date
              and ($2 or exists (select 1 from app.evento_participantes ep
                                  where ep.evento_id = ev.id and ep.usuario_id = app.usuario_atual()))
            order by ev.inicio`,
          [eu.hoje, gestor],
        ),
        () => c.query(
          `select t.id, t.processo_id, t.titulo, t.data_interna, u.nome responsavel, app.cnj_formatar(pr.numero_cnj) numero_cnj
             from app.tarefas t
             left join app.usuarios u on u.id = t.responsavel_id
             left join app.processos pr on pr.id = t.processo_id
            where t.revisor_id = app.usuario_atual() and t.status = 'em_revisao'
            order by t.data_interna nulls last`,
        ),
        () => c.query<{ pendentes: string; verificar: string }>(
          `select count(*) filter (where status = 'pendente') pendentes,
                  count(*) filter (where status = 'verificar') verificar
             from app.intimacoes where status in ('pendente', 'verificar')`,
        ),
        // As tarefas da própria pessoa: atrasadas, de hoje e dos próximos 7 dias, e as sem data.
        // Para quem trabalha cumprindo o que foi delegado (estagiário, associado), é o que importa
        // na tela inicial — antes ela não aparecia em lugar nenhum do Meu dia.
        () => c.query(
          `select t.id, t.processo_id, t.titulo, t.status, t.prioridade, t.data_interna,
                  app.cnj_formatar(pr.numero_cnj) numero_cnj,
                  (select string_agg(pp.nome, ', ') from app.processo_partes pp
                    where pp.processo_id = pr.id and pp.eh_cliente) clientes
             from app.tarefas t
             left join app.processos pr on pr.id = t.processo_id
            where t.responsavel_id = app.usuario_atual()
              and t.status not in ('concluida', 'cancelada')
              and (t.data_interna is null or (t.data_interna at time zone (select fuso_horario from app.escritorios where id = t.escritorio_id))::date <= $1::date + 7)
            order by t.data_interna nulls last, t.prioridade, t.criado_em
            limit 30`,
          [eu.hoje],
        ),
        // Todos os compromissos de hoje (reunião, diligência, perícia...), não só audiência.
        () => c.query(
          `select ev.id, ev.tipo, ev.titulo, ev.inicio, ev.fim, ev.modalidade, ev.link_sala, ev.endereco,
                  app.cnj_formatar(pr.numero_cnj) numero_cnj
             from app.eventos ev
             join app.escritorios e on e.id = ev.escritorio_id
             left join app.processos pr on pr.id = ev.processo_id
            where ev.cancelado_em is null
              and (ev.inicio at time zone e.fuso_horario)::date = $1::date
              and ($2 or ev.criado_por = app.usuario_atual()
                   or exists (select 1 from app.evento_participantes ep
                               where ep.evento_id = ev.id and ep.usuario_id = app.usuario_atual()))
            order by ev.inicio`,
          [eu.hoje, gestor],
        ),
      ]);
      // Aniversariantes do mês entre os clientes (backlog 28), do dia de hoje em diante primeiro.
      const aniversariantes = await c.query(
        `select id, nome, to_char(nascimento, 'DD/MM') dia, extract(day from nascimento)::int d,
                (extract(year from $1::date) - extract(year from nascimento))::int idade, whatsapp, telefone, email
           from app.pessoas
          where eh_cliente and ativo and nascimento is not null and extract(month from nascimento) = extract(month from $1::date)
          order by extract(day from nascimento) < extract(day from $1::date), extract(day from nascimento), nome
          limit 50`, [eu.hoje]);

      return {
        usuario: { nome: eu.nome, papel: eu.papel, escritorio: eu.escritorio },
        aniversariantes: aniversariantes.rows,
        hoje: eu.hoje,
        limitePrazos: limite,
        alertasCriticos: alertas.rows,
        prazos: prazos.rows,
        audienciasHoje: audiencias.rows,
        aguardandoRevisao: revisao.rows,
        minhasTarefas: minhasTarefas.rows,
        agendaHoje: agenda.rows,
        intimacoes: {
          pendentes: Number(intimacoes.rows[0]?.pendentes ?? 0),
          verificar: Number(intimacoes.rows[0]?.verificar ?? 0),
        },
      };
    });
  }
}
