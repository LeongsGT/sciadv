import { Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { EmailService } from '../notificacoes/email.service.js';

// Rotinas do financeiro da terceira rodada (backlog 251 e 254): aviso das contas a pagar que vencem
// e relatório do mês para os sócios por e-mail.

const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const nomeMes = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;

export interface RelatorioMensal {
  mes: string; recebido: number; pago: number; resultado: number; recebidoAnterior: number;
  inadimplencia: { valor: number; quantidade: number; clientes: number };
  previsao: { receber: number; pagar: number };
  maiores: { cliente: string; valor: number }[];
}

/** Os números do relatório de um mês (primeiro dia), na conexão já aberta no escritório (filtra pelo escritório da sessão também como sistema). */
export async function montarRelatorioMensal(c: pg.PoolClient, mes: string): Promise<RelatorioMensal> {
  const r = (await c.query<{
    recebido: number; pago: number; recebido_ant: number; inad_valor: number; inad_qtd: number; inad_clientes: number; receber: number; pagar: number;
  }>(
    `with m as (select $1::date ini, ($1::date + interval '1 month')::date fim)
     select coalesce(sum(l.valor_pago) filter (where l.natureza = 'receita' and l.categoria <> 'repasse' and l.pago_em >= m.ini and l.pago_em < m.fim), 0)::float8 recebido,
            coalesce(sum(l.valor_pago) filter (where l.natureza = 'despesa' and l.pago_em >= m.ini and l.pago_em < m.fim), 0)::float8 pago,
            coalesce(sum(l.valor_pago) filter (where l.natureza = 'receita' and l.categoria <> 'repasse' and l.pago_em >= m.ini - interval '1 month' and l.pago_em < m.ini), 0)::float8 recebido_ant,
            coalesce(sum(l.valor) filter (where l.natureza = 'receita' and l.pago_em is null and l.vencimento < m.fim), 0)::float8 inad_valor,
            (count(*) filter (where l.natureza = 'receita' and l.pago_em is null and l.vencimento < m.fim))::int inad_qtd,
            (count(distinct l.pessoa_id) filter (where l.natureza = 'receita' and l.pago_em is null and l.vencimento < m.fim))::int inad_clientes,
            coalesce(sum(l.valor) filter (where l.natureza = 'receita' and l.pago_em is null and l.vencimento >= m.fim and l.vencimento < m.fim + interval '1 month'), 0)::float8 receber,
            coalesce(sum(l.valor) filter (where l.natureza = 'despesa' and l.pago_em is null and l.vencimento < m.fim + interval '1 month'), 0)::float8 pagar
       from app.lancamentos l, m where l.cancelado_em is null and l.escritorio_id = app.tenant_atual()`, [mes])).rows[0]!;
  const maiores = (await c.query<{ cliente: string; valor: number }>(
    `select coalesce(pe.nome, 'Sem cliente') cliente, sum(l.valor_pago)::float8 valor from app.lancamentos l left join app.pessoas pe on pe.id = l.pessoa_id
      where l.escritorio_id = app.tenant_atual() and l.natureza = 'receita' and l.categoria <> 'repasse' and l.cancelado_em is null and l.pago_em >= $1::date and l.pago_em < ($1::date + interval '1 month')
      group by 1 order by 2 desc limit 5`, [mes])).rows;
  return {
    mes, recebido: r.recebido, pago: r.pago, resultado: Math.round((r.recebido - r.pago) * 100) / 100, recebidoAnterior: r.recebido_ant,
    inadimplencia: { valor: r.inad_valor, quantidade: r.inad_qtd, clientes: r.inad_clientes }, previsao: { receber: r.receber, pagar: r.pagar }, maiores,
  };
}

export function textoRelatorioMensal(r: RelatorioMensal, escritorio: string): string {
  const variacao = r.recebidoAnterior > 0 ? Math.round(((r.recebido - r.recebidoAnterior) / r.recebidoAnterior) * 100) : null;
  return [
    `${escritorio}: financeiro de ${nomeMes(r.mes)}.`, '',
    `Recebido: ${brl(r.recebido)}${variacao !== null ? ` (${variacao >= 0 ? '+' : ''}${variacao}% sobre o mês anterior)` : ''}.`,
    `Pago: ${brl(r.pago)}.`,
    `Resultado do mês: ${brl(r.resultado)}.`, '',
    r.inadimplencia.quantidade
      ? `Inadimplência: ${brl(r.inadimplencia.valor)} em ${r.inadimplencia.quantidade} cobrança(s) vencida(s) de ${r.inadimplencia.clientes} cliente(s).`
      : 'Inadimplência: nenhuma cobrança vencida em aberto.',
    `Previsão para o mês seguinte: ${brl(r.previsao.receber)} a receber e ${brl(r.previsao.pagar)} a pagar (com as vencidas).`,
    ...(r.maiores.length ? ['', 'Quem mais pagou no mês:', ...r.maiores.map((m) => `- ${m.cliente}: ${brl(m.valor)}`)] : []),
    '', 'Detalhes no SciAdv, em Financeiro.',
  ].join('\n');
}

@Injectable()
export class FinanceiroGestaoService {
  private readonly log = new Logger('Financeiro');
  constructor(private readonly banco: BancoService, private readonly email: EmailService) {}

  /** 251: alerta, a quem cuida do financeiro, das contas a pagar que vencem em 3 dias e hoje (uma vez cada). */
  /**
   * Inadimplência: avisa a gestão do que o combinado com o cliente já permite fazer (backlog 415).
   *
   * Só avisa. Suspender atendimento ou protestar é ato, e ato tem gente por trás: a rotina não
   * corta serviço de ninguém às três da manhã — ela põe na mesa do sócio com o que foi combinado.
   */
  async avisarInadimplencia(): Promise<number> {
    return this.banco.comoSistema(async (c) => {
      const linhas = (await c.query<{
        escritorio_id: string; pessoa_id: string; nome: string; dias: number; valor: string;
        politica_id: string; dias_atraso: number; o_que: string;
      }>(
        `select l.escritorio_id, pe.id pessoa_id, pe.nome, max(current_date - l.vencimento)::int dias,
                sum(l.valor)::text valor, pol.id politica_id, pol.dias_atraso, pol.o_que_acontece o_que
           from app.lancamentos l
           join app.pessoas pe on pe.id = l.pessoa_id
           join app.politicas_inadimplencia pol
             on pol.escritorio_id = l.escritorio_id and pol.ativa
            and (pol.pessoa_id is null or pol.pessoa_id = pe.id)
          where l.natureza = 'receita' and l.pago_em is null and l.cancelado_em is null
            and l.vencimento < current_date
            and not exists (select 1 from app.inadimplencia_aplicada ia
                             where ia.pessoa_id = pe.id and ia.politica_id = pol.id and ia.desfeita_em is null)
          group by l.escritorio_id, pe.id, pe.nome, pol.id, pol.dias_atraso, pol.o_que_acontece
         having max(current_date - l.vencimento) >= pol.dias_atraso
          limit 200`)).rows;

      // Um aviso por cliente, no passo mais grave que o atraso já alcançou.
      const porCliente = new Map<string, typeof linhas[number]>();
      for (const l of linhas) {
        const atual = porCliente.get(`${l.escritorio_id}:${l.pessoa_id}`);
        if (!atual || l.dias_atraso > atual.dias_atraso) porCliente.set(`${l.escritorio_id}:${l.pessoa_id}`, l);
      }

      let n = 0;
      for (const l of porCliente.values()) {
        const valor = Number(l.valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        const r = await c.query(
          `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
           select $1, u.id, 'medio', 'inadimplencia',
                  $2 || ' está ' || $3 || ' dia(s) em atraso',
                  'Atraso de ' || $4 || '. O combinado a partir de ' || $5 || ' dia(s) é: ' || $6 ||
                    '. Aplicar é decisão sua, em Financeiro → Inadimplência.',
                  'inadimplencia:' || $7 || ':' || $8
             from app.usuarios u
            where u.escritorio_id = $1 and u.ativo and u.papel in ('socio_admin', 'coordenador')
           on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
          [l.escritorio_id, l.nome, l.dias, valor, l.dias_atraso, l.o_que.replace(/_/g, ' '), l.pessoa_id, l.politica_id]);
        n += r.rowCount ?? 0;
      }
      return n;
    });
  }

  async avisarContasPagar(): Promise<number> {
    return this.banco.comoSistema(async (c) => {
      const contas = (await c.query<{ id: string; escritorio_id: string; descricao: string; valor: string; vencimento: string; tipo: '3dias' | 'hoje'; aprovacao: string | null }>(
        `select l.id, l.escritorio_id, l.descricao, l.valor, l.vencimento::text vencimento, l.aprovacao,
                case when l.vencimento = (now() at time zone e.fuso_horario)::date then 'hoje' else '3dias' end tipo
           from app.lancamentos l join app.escritorios e on e.id = l.escritorio_id
          where l.natureza = 'despesa' and l.pago_em is null and l.cancelado_em is null
            and l.vencimento in ((now() at time zone e.fuso_horario)::date, (now() at time zone e.fuso_horario)::date + 3)
            and not exists (select 1 from app.avisos_contas_pagar a where a.lancamento_id = l.id
                              and a.tipo = case when l.vencimento = (now() at time zone e.fuso_horario)::date then 'hoje' else '3dias' end)`)).rows;
      let n = 0;
      for (const l of contas) {
        const quem = (await c.query<{ id: string }>(
          `select u.id from app.usuarios u where u.escritorio_id = $1 and u.ativo and (u.papel = 'socio_admin' or coalesce(
             (select pp.permitido from app.permissoes_papel pp where pp.escritorio_id = $1 and pp.papel = u.papel and pp.permissao = 'financeiro'),
             app.permissao_padrao(u.papel, 'financeiro')))`, [l.escritorio_id])).rows;
        const valor = brl(Number(l.valor));
        for (const u of quem) {
          await c.query(
            `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
             values ($1, $2, $3, 'conta_pagar', $4, $5, $6) on conflict do nothing`,
            [l.escritorio_id, u.id, l.tipo === 'hoje' ? 'alto' : 'medio',
              `${l.tipo === 'hoje' ? 'Vence hoje' : 'Vence em 3 dias'}: ${l.descricao}`.slice(0, 200),
              `${valor}${l.aprovacao === 'pendente' ? ' · ainda espera a aprovação do sócio' : ''}`, `conta_pagar:${l.id}:${l.tipo}`]);
        }
        await c.query('insert into app.avisos_contas_pagar (escritorio_id, lancamento_id, tipo) values ($1, $2, $3) on conflict do nothing', [l.escritorio_id, l.id, l.tipo]);
        n++;
      }
      return n;
    });
  }

  /**
   * 254: no começo do mês (a partir das 8h), o relatório do mês anterior por e-mail aos sócios. Na
   * primeira vez de cada escritório só marca o mês, para o primeiro relatório sair completo.
   */
  async relatorioMensal(): Promise<number> {
    const escritorios = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; nome: string; mes: string; hora: number; primeira: boolean }>(
      `select e.id, e.nome, (date_trunc('month', now() at time zone e.fuso_horario) - interval '1 month')::date::text mes,
              extract(hour from now() at time zone e.fuso_horario)::int hora,
              not exists (select 1 from app.relatorios_financeiros r where r.escritorio_id = e.id) primeira
         from app.escritorios e
        where e.relatorio_financeiro_mensal
          and not exists (select 1 from app.relatorios_financeiros r where r.escritorio_id = e.id
                            and r.mes = (date_trunc('month', now() at time zone e.fuso_horario) - interval '1 month')::date)`)).rows);
    let enviados = 0;
    for (const e of escritorios) {
      if (e.hora < 8) continue;
      if (e.primeira) {
        await this.banco.comoSistema((c) => c.query('insert into app.relatorios_financeiros (escritorio_id, mes, destinatarios) values ($1, $2, 0) on conflict do nothing', [e.id, e.mes]));
        continue;
      }
      try {
        enviados += await this.enviarRelatorio(e.id, e.mes);
      } catch (erro) {
        this.log.warn(`Relatório mensal de ${e.id}: ${(erro as Error).message}`);
      }
    }
    return enviados;
  }

  /** Monta e envia o relatório de um mês aos sócios do escritório; registra o envio. */
  async enviarRelatorio(escritorioId: string, mes: string): Promise<number> {
    const { r, nome, socios } = await this.banco.comoSistema(async (c) => {
      await c.query(`select set_config('app.tenant_id', $1, true)`, [escritorioId]);
      return {
        r: await montarRelatorioMensal(c, mes),
        nome: (await c.query<{ nome: string }>('select nome from app.escritorios where id = $1', [escritorioId])).rows[0]!.nome,
        socios: (await c.query<{ email: string }>(`select email from app.usuarios where escritorio_id = $1 and ativo and papel = 'socio_admin'`, [escritorioId])).rows,
      };
    });
    const texto = textoRelatorioMensal(r, nome);
    const html = `<p>${texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').split('\n\n').join('</p><p>').replace(/\n/g, '<br>')}</p>`;
    let n = 0;
    for (const s of socios) {
      try {
        await this.email.enviar(escritorioId, s.email, `Financeiro de ${nomeMes(mes)}`, texto, html);
        n++;
      } catch (erro) {
        this.log.warn(`Relatório mensal para ${s.email}: ${(erro as Error).message}`);
      }
    }
    await this.banco.comoSistema((c) => c.query(
      `insert into app.relatorios_financeiros (escritorio_id, mes, destinatarios) values ($1, $2, $3)
       on conflict (escritorio_id, mes) do update set enviado_em = now(), destinatarios = excluded.destinatarios`, [escritorioId, mes, n]));
    return n;
  }
}
