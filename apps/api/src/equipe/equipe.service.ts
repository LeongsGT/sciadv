import { Injectable, Logger } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { situacao } from './pontos.js';

// O que a gestão da equipe faz sozinha (backlog 342, 352, 357 e 358): devolve a tarefa que ninguém
// aceitou, avisa quem está muito longe da meta, quem passou da jornada e quem estourou a carteira.
// Cada aviso sai uma vez por semana (chave com a semana), para não virar barulho.

@Injectable()
export class EquipeService {
  private readonly log = new Logger('Equipe');

  constructor(private readonly banco: BancoService) {}

  async rodar(): Promise<number> {
    let n = 0;
    n += await this.devolverNaoAceitas();
    n += await this.avisarMetas();
    n += await this.avisarJornada();
    n += await this.avisarCarteira();
    return n;
  }

  /** 358: delegou e ninguém aceitou no prazo combinado? A tarefa volta para quem delegou. */
  private async devolverNaoAceitas(): Promise<number> {
    return this.banco.comoSistema(async (c) => {
      const pendentes = (await c.query<{ id: string; escritorio_id: string; titulo: string; delegada_por: string; responsavel: string; processo_id: string | null }>(
        `select t.id, t.escritorio_id, t.titulo, t.delegada_por, u.nome responsavel, t.processo_id
           from app.tarefas t
           join app.config_equipe cfg on cfg.escritorio_id = t.escritorio_id and cfg.exigir_aceite
           left join app.usuarios u on u.id = t.responsavel_id
          where t.delegada_em is not null and t.aceita_em is null and t.delegada_por is not null
            and t.status not in ('concluida', 'cancelada')
            and t.delegada_em < now() - make_interval(hours => cfg.aceite_horas)
          limit 50`)).rows;
      for (const t of pendentes) {
        await c.query(
          `update app.tarefas set responsavel_id = $2, devolvida_em = now(), delegada_em = null where id = $1`, [t.id, t.delegada_por]);
        await c.query(
          `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, tarefa_id, chave_dedup)
           values ($1, $2, 'alto', 'tarefa_devolvida', $3, $4, $5, $6, $7)
           on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
          [t.escritorio_id, t.delegada_por, `Voltou para você: ${t.titulo}`,
            `${t.responsavel ?? 'A pessoa'} não deu o "recebi" no prazo combinado. A tarefa voltou para você redistribuir.`,
            t.processo_id, t.id, `delegacao_sem_aceite:${t.id}`]);
      }
      return pendentes.length;
    });
  }

  /** 342: quem está muito abaixo (ou muito acima) do esperado até aqui no mês. */
  private async avisarMetas(): Promise<number> {
    return this.banco.comoSistema(async (c) => {
      const linhas = (await c.query<{ escritorio_id: string; usuario_id: string; nome: string; pontos: number; meta: number; dia: number; dias: number; coordenacao: string[] }>(
        `select u.escritorio_id, u.id usuario_id, u.nome,
                (select coalesce(sum(t.pontos), 0)::int from app.tarefas t
                  where t.responsavel_id = u.id and t.concluida_em >= date_trunc('month', now())) pontos,
                m.pontos meta,
                extract(day from now() at time zone e.fuso_horario)::int dia,
                extract(day from (date_trunc('month', now()) + interval '1 month' - interval '1 day'))::int dias,
                array(select x.id::text from app.usuarios x where x.escritorio_id = u.escritorio_id and x.ativo
                        and x.papel in ('socio_admin', 'coordenador')) coordenacao
           from app.usuarios u
           join app.escritorios e on e.id = u.escritorio_id
           join app.metas_pontos m on m.usuario_id = u.id and m.mes = date_trunc('month', now())::date
          where u.ativo and not coalesce(u.externo, false)
            -- No começo do mês não dá para dizer nada: só a partir do dia 10.
            and extract(day from now() at time zone e.fuso_horario) >= 10`)).rows;
      let n = 0;
      for (const l of linhas) {
        const s = situacao(l.pontos, l.meta, l.dia, l.dias);
        if (s.situacao !== 'muito_abaixo' && s.situacao !== 'muito_acima') continue;
        const semana = `${new Date().getFullYear()}-${Math.ceil(new Date().getDate() / 7)}-${new Date().getMonth()}`;
        const abaixo = s.situacao === 'muito_abaixo';
        for (const quem of [l.usuario_id, ...(abaixo ? l.coordenacao : [])]) {
          const r = await c.query(
            `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
             values ($1, $2, 'medio', 'meta_pontos', $3, $4, $5)
             on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
            [l.escritorio_id, quem,
              abaixo ? `${l.nome}: ${l.pontos} pontos de ${s.esperado} esperados até hoje` : `${l.nome} está bem acima do esperado no mês`,
              abaixo
                ? 'Pode ser carga mal distribuída, trabalho que não virou tarefa ou meta irreal. Vale conversar antes do fim do mês.'
                : `São ${l.pontos} pontos contra ${s.esperado} esperados. Vale olhar se a carga está justa e se o peso das tarefas faz sentido.`,
              `meta:${l.usuario_id}:${semana}`]);
          n += r.rowCount ?? 0;
        }
      }
      return n;
    });
  }

  /** 352: estagiário (ou quem tem jornada cadastrada) passando das horas da semana. */
  private async avisarJornada(): Promise<number> {
    return this.banco.comoSistema(async (c) => {
      const r = await c.query<{ escritorio_id: string; usuario_id: string; nome: string; horas: string; contratada: string; coordenacao: string[] }>(
        `select u.escritorio_id, u.id usuario_id, u.nome,
                round(sum(a.minutos) / 60.0, 1)::text horas,
                coalesce(u.horas_semana, cfg.horas_semana)::text contratada,
                array(select x.id::text from app.usuarios x where x.escritorio_id = u.escritorio_id and x.ativo
                        and x.papel in ('socio_admin', 'coordenador')) coordenacao
           from app.apontamentos a
           join app.usuarios u on u.id = a.usuario_id
           left join app.config_equipe cfg on cfg.escritorio_id = u.escritorio_id
          where a.minutos is not null and a.data >= date_trunc('week', now())::date
          group by u.id, u.escritorio_id, u.nome, u.horas_semana, cfg.horas_semana
         having sum(a.minutos) / 60.0 > coalesce(u.horas_semana, cfg.horas_semana, 44)`);
      let n = 0;
      for (const l of r.rows) {
        const semana = new Date().toISOString().slice(0, 10);
        for (const quem of [l.usuario_id, ...l.coordenacao]) {
          const feito = await c.query(
            `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
             values ($1, $2, 'alto', 'jornada', $3, $4, $5)
             on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
            [l.escritorio_id, quem, `${l.nome} passou da jornada da semana`,
              `${l.horas} horas apontadas nesta semana, contra ${l.contratada} contratadas. Confira as horas e a carga.`,
              `jornada:${l.usuario_id}:${semana.slice(0, 7)}:${Math.ceil(new Date().getDate() / 7)}`]);
          n += feito.rowCount ?? 0;
        }
      }
      return n;
    });
  }

  /** 357: carteira acima do teto que o escritório definiu. */
  private async avisarCarteira(): Promise<number> {
    return this.banco.comoSistema(async (c) => {
      const r = await c.query<{ escritorio_id: string; usuario_id: string; nome: string; processos: number; teto: number; coordenacao: string[] }>(
        `select u.escritorio_id, u.id usuario_id, u.nome, count(*)::int processos,
                coalesce(u.max_processos, cfg.max_processos) teto,
                array(select x.id::text from app.usuarios x where x.escritorio_id = u.escritorio_id and x.ativo
                        and x.papel in ('socio_admin', 'coordenador')) coordenacao
           from app.processos p
           join app.usuarios u on u.id = p.responsavel_id and u.ativo
           left join app.config_equipe cfg on cfg.escritorio_id = u.escritorio_id
          where p.status = 'ativo'
          group by u.id, u.escritorio_id, u.nome, u.max_processos, cfg.max_processos
         having coalesce(u.max_processos, cfg.max_processos) is not null
            and count(*) > coalesce(u.max_processos, cfg.max_processos)`);
      let n = 0;
      for (const l of r.rows) {
        const mes = new Date().toISOString().slice(0, 7);
        for (const quem of l.coordenacao) {
          const feito = await c.query(
            `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
             values ($1, $2, 'medio', 'carteira', $3, $4, $5)
             on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
            [l.escritorio_id, quem, `${l.nome} está com ${l.processos} processos (teto: ${l.teto})`,
              'Vale redistribuir antes que a carga vire prazo perdido.', `carteira:${l.usuario_id}:${mes}`]);
          n += feito.rowCount ?? 0;
        }
      }
      return n;
    });
  }
}
