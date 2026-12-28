import { Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { EmailService } from '../notificacoes/email.service.js';
import { nomeMes, type SatisfacaoMes, textoSatisfacao } from './satisfacao-texto.js';

/** Quantas vezes o SciAdv tenta o e-mail do resumo antes de desistir (o aviso na tela já chegou). */
const TENTATIVAS_EMAIL = 3;

/**
 * Satisfação do cliente empresa ao sócio responsável (backlog 399): todo começo de mês, a partir
 * das 8h, cada cliente empresa que respondeu pesquisa no mês anterior vira um resumo por e-mail e
 * um alerta para o sócio responsável pelos processos dele (sem sócio responsável, todos os sócios).
 */
@Injectable()
export class SatisfacaoEmpresaService {
  private readonly log = new Logger('SatisfacaoEmpresa');
  constructor(private readonly banco: BancoService, private readonly email: EmailService) {}

  async montar(c: pg.PoolClient, pessoaId: string, mes: string): Promise<SatisfacaoMes> {
    const cliente = (await c.query<{ nome: string }>('select nome from app.pessoas where id = $1 and escritorio_id = app.tenant_atual()', [pessoaId])).rows[0]?.nome ?? 'cliente';
    const r = (await c.query<{ respostas: number; media: number | null; promotores: number; detratores: number }>(
      `select count(*)::int respostas, round(avg(nota), 1)::float media,
              count(*) filter (where nota >= 9)::int promotores, count(*) filter (where nota <= 6)::int detratores
         from app.pesquisas_nps where pessoa_id = $1 and escritorio_id = app.tenant_atual() and respondida_em is not null
          and date_trunc('month', app.dia_local(respondida_em)) = $2::date`, [pessoaId, mes])).rows[0]!;
    const piores = (await c.query<SatisfacaoMes['piores'][number]>(
      `select app.cnj_formatar(pr.numero_cnj) numero, n.nota, n.comentario, u.nome responsavel
         from app.pesquisas_nps n left join app.processos pr on pr.id = n.processo_id left join app.usuarios u on u.id = pr.responsavel_id
        where n.pessoa_id = $1 and n.escritorio_id = app.tenant_atual() and n.nota <= 6 and date_trunc('month', app.dia_local(n.respondida_em)) = $2::date
        order by n.nota, n.respondida_em limit 10`, [pessoaId, mes])).rows;
    return {
      cliente, mes, respostas: r.respostas, media: r.media,
      nps: r.respostas ? Math.round(((r.promotores - r.detratores) / r.respostas) * 100) : null, piores,
    };
  }

  /**
   * Sócios responsáveis pelos processos do cliente; sem nenhum, os sócios do escritório.
   *
   * Roda dentro de comoSistema, que atravessa a RLS: o filtro por app.tenant_atual() é o que
   * impede de achar os sócios de outro escritório da mesma instalação.
   */
  private async socios(c: pg.PoolClient, pessoaId: string) {
    const resp = (await c.query<{ id: string; email: string }>(
      `select distinct u.id, u.email from app.usuarios u
         join app.processos pr on pr.responsavel_id = u.id join app.processo_partes pp on pp.processo_id = pr.id
        where pp.pessoa_id = $1 and pp.eh_cliente and u.ativo and u.papel = 'socio_admin'
          and u.escritorio_id = app.tenant_atual()`, [pessoaId])).rows;
    if (resp.length) return resp;
    return (await c.query<{ id: string; email: string }>(`select id, email from app.usuarios where ativo and papel = 'socio_admin' and escritorio_id = app.tenant_atual()`)).rows;
  }

  /**
   * Envia o resumo de um mês de um cliente e registra para não repetir. Devolve quem recebeu.
   *
   * O registro em satisfacao_envios é uma reserva, e não um aviso depois do fato: quem consegue
   * gravar a linha do mês é quem manda o resumo, então o vigia das 8h e o "enviar agora" podem se
   * cruzar sem o sócio receber duas vezes. Quem já encontra o mês reservado devolve jaEnviado. O
   * reenvio (porque o e-mail se perdeu, por exemplo) é pedido de propósito, com reenviar: true.
   */
  async enviar(escritorioId: string, pessoaId: string, mes: string, opcoes: { reenviar?: boolean } = {}):
  Promise<{ destinatarios: number; emails: number; resumo: SatisfacaoMes; jaEnviado: boolean }> {
    const { resumo, socios, jaEnviado } = await this.banco.comoSistema(async (c) => {
      await c.query(`select set_config('app.tenant_id', $1, true)`, [escritorioId]);
      const resumo = await this.montar(c, pessoaId, mes);

      // Reserva o mês numa só instrução: quem gravou a linha é quem manda.
      //
      // Conferir se já existe e depois gravar são duas coisas, e entre elas cabe outro pedido — o
      // vigia das 8h cruzando com o "enviar agora" fazia os dois não acharem nada e os dois
      // mandarem. É a mesma lição da régua de cobrança: reservar, não conferir.
      //
      // E reservar não é entregar: enviado_em só é gravado depois que o e-mail sai. Uma reserva
      // abandonada (a API caiu no meio) ou que falhou no e-mail volta a estar livre, até o limite de
      // tentativas — sem ele, um escritório sem e-mail configurado ficaria tentando para sempre.
      const reservado = await c.query(
        `insert into app.satisfacao_envios (escritorio_id, pessoa_id, mes, destinatarios, reservado_em)
         values ($1, $2, $3, 0, now())
         on conflict (escritorio_id, pessoa_id, mes) do update set reservado_em = now()
           where app.satisfacao_envios.enviado_em is null
             and app.satisfacao_envios.tentativas < ${TENTATIVAS_EMAIL}
             and (app.satisfacao_envios.reservado_em is null
                  or app.satisfacao_envios.reservado_em < now() - interval '15 minutes')`,
        [escritorioId, pessoaId, mes]);
      // Reenvio pedido de propósito passa por cima da reserva; sem ele, quem não reservou não manda.
      if (!reservado.rowCount && !opcoes.reenviar) {
        return { resumo, socios: [] as { id: string; email: string }[], jaEnviado: true };
      }
      const socios = await this.socios(c, pessoaId);
      const texto = textoSatisfacao(resumo);
      for (const s of socios) {
        await c.query(
          `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
           values ($1, $2, $3, 'satisfacao_cliente', $4, $5, $6) on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
          [escritorioId, s.id, resumo.piores.length ? 'alto' : 'informativo', `Satisfação de ${resumo.cliente} em ${nomeMes(mes)}`.slice(0, 200),
            texto.slice(0, 1000), `satisfacao:${pessoaId}:${mes}`]);
      }
      // A reserva já existe; aqui ela só passa a dizer quantos sócios vão receber. O enviado_em
      // fica para depois do e-mail — e, sem ninguém para receber, não há e-mail a esperar.
      await c.query(
        `update app.satisfacao_envios set destinatarios = $4, enviado_em = case when $4 = 0 then now() else enviado_em end
          where escritorio_id = $1 and pessoa_id = $2 and mes = $3::date`,
        [escritorioId, pessoaId, mes, socios.length]);
      return { resumo, socios, jaEnviado: false };
    });
    if (jaEnviado) return { destinatarios: 0, emails: 0, resumo, jaEnviado: true };
    const texto = textoSatisfacao(resumo);
    const html = `<p>${texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').split('\n\n').join('</p><p>').replace(/\n/g, '<br>')}</p>`;
    let emails = 0;
    let ultimoErro: string | null = null;
    for (const s of socios) {
      try {
        await this.email.enviar(escritorioId, s.email, `Satisfação de ${resumo.cliente} em ${nomeMes(mes)}`, texto, html);
        emails++;
      } catch (erro) {
        ultimoErro = `${s.email}: ${(erro as Error).message}`.slice(0, 500);
        this.log.warn(`Satisfação para ${s.email}: ${(erro as Error).message}`);
      }
    }

    // Só agora o mês conta como enviado. Falhou em todos, e a reserva volta a estar livre para a
    // próxima volta do vigia — até o limite de tentativas, porque um escritório sem e-mail
    // configurado não pode ficar tentando para sempre. O aviso dentro do SciAdv já chegou ao sócio
    // na transação da reserva, então desistir do e-mail não deixa ninguém sem a informação.
    await this.banco.comoSistema(async (c) => {
      await c.query(`select set_config('app.tenant_id', $1, true)`, [escritorioId]);
      if (emails > 0) {
        await c.query(
          `update app.satisfacao_envios set enviado_em = now(), ultimo_erro = null
            where escritorio_id = $1 and pessoa_id = $2 and mes = $3::date`,
          [escritorioId, pessoaId, mes]);
      } else if (socios.length > 0) {
        await c.query(
          `update app.satisfacao_envios set reservado_em = null, tentativas = tentativas + 1, ultimo_erro = $4
            where escritorio_id = $1 and pessoa_id = $2 and mes = $3::date`,
          [escritorioId, pessoaId, mes, ultimoErro]);
      }
    });
    return { destinatarios: socios.length, emails, resumo, jaEnviado: false };
  }

  /** Rotina do vigia: o mês anterior de cada cliente empresa que respondeu pesquisa. */
  async mensal(): Promise<number> {
    const pendentes = await this.banco.comoSistema(async (c) => (await c.query<{ escritorio_id: string; pessoa_id: string; mes: string }>(
      `select distinct e.id escritorio_id, p.id pessoa_id,
              (date_trunc('month', now() at time zone e.fuso_horario) - interval '1 month')::date::text mes
         from app.escritorios e
         join app.pessoas p on p.escritorio_id = e.id and p.tipo = 'juridica' and p.eh_cliente
         join app.pesquisas_nps n on n.pessoa_id = p.id and n.respondida_em is not null
          and date_trunc('month', n.respondida_em at time zone e.fuso_horario) = date_trunc('month', now() at time zone e.fuso_horario) - interval '1 month'
        where extract(hour from now() at time zone e.fuso_horario) >= 8
          and not exists (select 1 from app.satisfacao_envios s where s.escritorio_id = e.id and s.pessoa_id = p.id
                            and s.mes = (date_trunc('month', now() at time zone e.fuso_horario) - interval '1 month')::date
                            -- Linha que existe mas nunca saiu, e ainda tem tentativa, continua
                            -- pendente: era aqui que o resumo se perdia quando o e-mail falhava.
                            and (s.enviado_em is not null or s.tentativas >= ${TENTATIVAS_EMAIL}))`)).rows);
    let n = 0;
    for (const x of pendentes) {
      try {
        await this.enviar(x.escritorio_id, x.pessoa_id, x.mes);
        n++;
      } catch (erro) {
        this.log.warn(`Satisfação de ${x.pessoa_id}: ${(erro as Error).message}`);
      }
    }
    return n;
  }
}
