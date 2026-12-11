import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import type { ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { EmailService } from '../notificacoes/email.service.js';
import { dicionarioCsv } from './dicionario-bi.js';
import { deveEnviar, htmlSimples, inicioDaSemana, paraCsv, type ResumoSemanal, textoResumoSemanal } from './indicadores.js';
import { planilhaCarteira, relatorioCarteira } from './relatorios.controller.js';

// Envios e exportações agendados dos relatórios (backlog 266 a 269). Cada relatório é montado com a
// pessoa que o configurou (as permissões e o sigilo dela valem), nunca como sistema.

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Conjuntos de dados para BI (backlog 268), filtrados pelo escritório (também como sistema). */
export const CONJUNTOS_BI: Record<string, string> = {
  processos: `select pr.id, app.cnj_formatar(pr.numero_cnj) numero, pr.classe, pr.assunto, pr.area::text area, pr.fase, pr.status::text situacao,
                     pr.orgao_julgador vara, t.sigla tribunal, pr.valor_causa, pr.risco, pr.valor_provisionado, pr.chance_exito, pr.resultado,
                     pr.encerrado_em, u.nome responsavel, pr.criado_em, pr.ultima_movimentacao_em
                from app.processos pr left join ref.tribunais t on t.id = pr.tribunal_id left join app.usuarios u on u.id = pr.responsavel_id
               where pr.escritorio_id = $1 and pr.vinculo = 'carteira' order by pr.criado_em`,
  prazos: `select pz.id, pz.processo_id, pz.descricao, pz.data_vencimento vencimento, pz.status::text situacao, u.nome responsavel, pz.baixado_em, pz.criado_em
             from app.prazos pz left join app.usuarios u on u.id = pz.responsavel_id where pz.escritorio_id = $1 order by pz.data_vencimento`,
  tarefas: `select t.id, t.processo_id, t.titulo, t.status::text situacao, t.prioridade, u.nome responsavel, t.data_interna, t.concluida_em, t.criado_em
              from app.tarefas t left join app.usuarios u on u.id = t.responsavel_id where t.escritorio_id = $1 order by t.criado_em`,
  intimacoes: `select i.id, i.processo_id, app.cnj_formatar(i.numero_cnj) numero, i.orgao, i.tipo_comunicacao, i.data_disponibilizacao, i.status::text situacao, i.acao::text acao, i.triada_em
                 from app.intimacoes i where i.escritorio_id = $1 order by i.data_disponibilizacao`,
  lancamentos: `select l.id, l.natureza::text natureza, l.categoria, l.descricao, l.valor, l.vencimento, l.pago_em, l.valor_pago, l.forma_pagamento,
                       pe.nome cliente, l.processo_id, l.cancelado_em, l.criado_em
                  from app.lancamentos l left join app.pessoas pe on pe.id = l.pessoa_id where l.escritorio_id = $1 order by l.vencimento`,
};

export async function conjuntoBi(c: pg.PoolClient, nome: string, escritorioId: string): Promise<string> {
  return paraCsv((await c.query(CONJUNTOS_BI[nome]!, [escritorioId])).rows);
}

@Injectable()
export class IndicadoresService {
  private readonly log = new Logger('Relatorios');
  private biFeitoEm = '';
  constructor(private readonly banco: BancoService, private readonly email: EmailService) {}

  private async hojeDe(escritorioId: string) {
    return this.banco.comoSistema(async (c) => (await c.query<{ hoje: string; hora: number }>(
      `select (now() at time zone fuso_horario)::date::text hoje, extract(hour from now() at time zone fuso_horario)::int hora from app.escritorios where id = $1`, [escritorioId])).rows[0]!);
  }

  // --- 266: relatório periódico ao cliente empresa ----------------------------------------------

  async enviarRelatorioCliente(escritorioId: string, pessoaId: string): Promise<boolean> {
    const cfg = await this.banco.comoSistema(async (c) => (await c.query<{ email: string; com_riscos: boolean; criado_por: string }>(
      'select email, com_riscos, criado_por from app.relatorios_cliente where pessoa_id = $1 and escritorio_id = $2', [pessoaId, escritorioId])).rows[0]);
    if (!cfg) return false;
    const ctx: ContextoRequisicao = { escritorioId, usuarioId: cfg.criado_por };
    const r = await relatorioCarteira(this.banco, ctx, { clienteId: pessoaId });
    if (!cfg.com_riscos) {
      for (const l of r.linhas) { l.risco = null; l.valor_provisionado = null; l.chance_exito = null; }
      r.resumo.porRisco = [];
      r.resumo.maioresProvisoes = [];
      r.resumo.provisaoTotal = 0;
    }
    const { arquivo, nome } = planilhaCarteira(r);
    const s = r.resumo;
    const texto = [
      `${r.cliente?.nome ?? 'Cliente'}: relatório da carteira de processos com ${r.escritorio}.`, '',
      `Processos em andamento: ${s.emAndamento}. Encerrados: ${s.encerrados}.`,
      `Valor das causas: ${brl(s.valorCausas)}.`,
      ...(cfg.com_riscos ? [`Provisão total: ${brl(s.provisaoTotal)}.`, ...s.porRisco.map((x) => `- Risco ${x.risco === 'provavel' ? 'provável' : x.risco === 'possivel' ? 'possível' : x.risco === 'remoto' ? 'remoto' : 'não avaliado'}: ${x.processos} processo(s), ${brl(x.provisao)}`)] : []),
      '', 'A planilha anexa traz cada processo, o último andamento e o próximo passo.',
    ].join('\n');
    await this.email.enviar(escritorioId, cfg.email, `Relatório de processos: ${r.cliente?.nome ?? ''}`.trim(), texto, htmlSimples(texto), [{ nome, conteudo: arquivo, tipo: XLSX }]);
    await this.banco.comoSistema((c) => c.query(
      `update app.relatorios_cliente set ultimo_envio = (now() at time zone (select fuso_horario from app.escritorios where id = $2))::date where pessoa_id = $1`, [pessoaId, escritorioId]));
    return true;
  }

  async relatoriosClientes(): Promise<number> {
    const lista = await this.banco.comoSistema(async (c) => (await c.query<{ pessoa_id: string; escritorio_id: string; frequencia: string; ultimo_envio: string | null; hoje: string; hora: number }>(
      `select r.pessoa_id, r.escritorio_id, r.frequencia, r.ultimo_envio::text ultimo_envio, (now() at time zone e.fuso_horario)::date::text hoje,
              extract(hour from now() at time zone e.fuso_horario)::int hora
         from app.relatorios_cliente r join app.escritorios e on e.id = r.escritorio_id where r.ativo`)).rows);
    let n = 0;
    for (const r of lista) {
      if (r.hora < 8 || !deveEnviar(r.frequencia, r.ultimo_envio, r.hoje)) continue;
      // Primeira vez: começa a contar do período atual (o primeiro envio sai no próximo).
      if (!r.ultimo_envio) {
        await this.banco.comoSistema((c) => c.query('update app.relatorios_cliente set ultimo_envio = $2 where pessoa_id = $1', [r.pessoa_id, r.hoje]));
        continue;
      }
      try {
        if (await this.enviarRelatorioCliente(r.escritorio_id, r.pessoa_id)) n++;
      } catch (erro) {
        this.log.warn(`Relatório do cliente ${r.pessoa_id}: ${(erro as Error).message}`);
      }
    }
    return n;
  }

  // --- 267: resumo semanal ----------------------------------------------------------------------

  async montarResumoSemanal(ctx: ContextoRequisicao, hoje: string): Promise<ResumoSemanal> {
    const semana = inicioDaSemana(hoje);
    return this.banco.comEscritorio(ctx, async (c) => {
      const nome = (await c.query<{ nome: string }>('select nome from app.usuarios where id = app.usuario_atual()')).rows[0]!.nome;
      const prazos = (await c.query<{ descricao: string; vencimento: string; processo: string | null }>(
        `select pz.descricao, pz.data_vencimento::text vencimento, app.cnj_formatar(pr.numero_cnj) processo
           from app.prazos pz left join app.processos pr on pr.id = pz.processo_id
          where pz.responsavel_id = app.usuario_atual() and pz.status = 'aberto' and pz.data_vencimento between $1::date and $1::date + 6
          order by pz.data_vencimento`, [semana])).rows;
      const n = (await c.query<{ intimacoes: number; novos: number; tarefas: number }>(
        `select (select count(*)::int from app.intimacoes i join app.processos pr on pr.id = i.processo_id
                  where pr.responsavel_id = app.usuario_atual() and i.data_disponibilizacao between $1::date - 7 and $1::date - 1) intimacoes,
                (select count(*)::int from app.processos pr where pr.responsavel_id = app.usuario_atual() and pr.criado_em >= $1::date - 7 and pr.criado_em < $1::date) novos,
                (select count(*)::int from app.tarefas t where t.responsavel_id = app.usuario_atual() and t.status not in ('concluida', 'cancelada')
                    and t.data_interna is not null and t.data_interna < $1::date) tarefas`, [semana])).rows[0]!;
      const parados = (await c.query<{ numero: string; dias: number; fase: string | null }>(
        `select app.cnj_formatar(pr.numero_cnj) numero, pr.fase, (current_date - coalesce(pr.ultima_movimentacao_em, pr.criado_em)::date)::int dias
           from app.processos pr where pr.responsavel_id = app.usuario_atual() and pr.status = 'ativo' and pr.vinculo = 'carteira'
            and coalesce(pr.ultima_movimentacao_em, pr.criado_em) < now() - interval '60 days' order by dias desc limit 30`)).rows;
      return { nome: nome.split(' ')[0]!, semana, prazos, intimacoes: n.intimacoes, novosProcessos: n.novos, parados, tarefasAtrasadas: n.tarefas };
    });
  }

  async enviarResumoSemanal(escritorioId: string, usuarioId: string, email: string, hoje: string): Promise<boolean> {
    const r = textoResumoSemanal(await this.montarResumoSemanal({ escritorioId, usuarioId }, hoje));
    if (!r.vazio) await this.email.enviar(escritorioId, email, r.assunto, r.texto, htmlSimples(r.texto));
    return !r.vazio;
  }

  /** Segunda-feira a partir das 7h: o resumo de cada pessoa ativa que não desligou. Na primeira semana do escritório, só marca. */
  async resumosSemanais(): Promise<number> {
    const pessoas = await this.banco.comoSistema(async (c) => (await c.query<{ usuario_id: string; escritorio_id: string; email: string; hoje: string; primeira: boolean }>(
      `select u.id usuario_id, u.escritorio_id, u.email, (now() at time zone e.fuso_horario)::date::text hoje,
              not exists (select 1 from app.resumos_semanais r where r.escritorio_id = u.escritorio_id) primeira
         from app.usuarios u join app.escritorios e on e.id = u.escritorio_id
         left join app.preferencias_usuario pu on pu.usuario_id = u.id
         join app.config_email ce on ce.escritorio_id = u.escritorio_id and ce.ativo
        where u.ativo and coalesce(pu.email_semanal, true)
          and extract(hour from now() at time zone e.fuso_horario) >= 7
          and not exists (select 1 from app.resumos_semanais r where r.usuario_id = u.id
                            and r.semana = date_trunc('week', (now() at time zone e.fuso_horario))::date)
        limit 50`)).rows);
    let n = 0;
    for (const p of pessoas) {
      let enviado = false;
      if (!p.primeira) {
        try {
          enviado = await this.enviarResumoSemanal(p.escritorio_id, p.usuario_id, p.email, p.hoje);
        } catch (erro) {
          this.log.warn(`Resumo semanal de ${p.email}: ${(erro as Error).message}`);
          continue;
        }
      }
      await this.banco.comoSistema((c) => c.query(
        'insert into app.resumos_semanais (usuario_id, escritorio_id, semana, enviado) values ($1, $2, $3, $4) on conflict do nothing',
        [p.usuario_id, p.escritorio_id, inicioDaSemana(p.hoje), enviado]));
      if (enviado) n++;
    }
    return n;
  }

  // --- 269: relatórios salvos -------------------------------------------------------------------

  async enviarRelatorioSalvo(escritorioId: string, id: string): Promise<number> {
    const r = await this.banco.comoSistema(async (c) => (await c.query<{ nome: string; tipo: string; filtros: Record<string, string>; destinatarios: string[]; criado_por: string }>(
      'select nome, tipo, filtros, destinatarios, criado_por from app.relatorios_salvos where id = $1 and escritorio_id = $2', [id, escritorioId])).rows[0]);
    if (!r) return 0;
    const carteira = await relatorioCarteira(this.banco, { escritorioId, usuarioId: r.criado_por }, r.filtros);
    const { arquivo, nome } = planilhaCarteira(carteira);
    const emails = await this.banco.comoSistema(async (c) => (await c.query<{ email: string }>(
      'select email from app.usuarios where escritorio_id = $1 and ativo and id = any($2::uuid[])', [escritorioId, [r.criado_por, ...r.destinatarios]])).rows.map((x) => x.email));
    const texto = `Relatório "${r.nome}": ${carteira.resumo.total} processo(s), ${carteira.resumo.emAndamento} em andamento. A planilha vai anexa.`;
    let n = 0;
    for (const e of emails) {
      try {
        await this.email.enviar(escritorioId, e, `Relatório: ${r.nome}`, texto, htmlSimples(texto), [{ nome, conteudo: arquivo, tipo: XLSX }]);
        n++;
      } catch (erro) {
        this.log.warn(`Relatório salvo ${id} para ${e}: ${(erro as Error).message}`);
      }
    }
    await this.banco.comoSistema((c) => c.query(
      `update app.relatorios_salvos set ultimo_envio = (now() at time zone (select fuso_horario from app.escritorios where id = $2))::date where id = $1`, [id, escritorioId]));
    return n;
  }

  async relatoriosSalvos(): Promise<number> {
    const lista = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; escritorio_id: string; frequencia: string; ultimo_envio: string | null; hoje: string; hora: number }>(
      `select r.id, r.escritorio_id, r.frequencia, r.ultimo_envio::text ultimo_envio, (now() at time zone e.fuso_horario)::date::text hoje,
              extract(hour from now() at time zone e.fuso_horario)::int hora
         from app.relatorios_salvos r join app.escritorios e on e.id = r.escritorio_id where r.frequencia <> 'nenhuma'`)).rows);
    let n = 0;
    for (const r of lista) {
      if (r.hora < 7 || !deveEnviar(r.frequencia, r.ultimo_envio, r.hoje)) continue;
      if (!r.ultimo_envio) {
        await this.banco.comoSistema((c) => c.query('update app.relatorios_salvos set ultimo_envio = $2 where id = $1', [r.id, r.hoje]));
        continue;
      }
      try { n += await this.enviarRelatorioSalvo(r.escritorio_id, r.id); } catch (erro) { this.log.warn(`Relatório salvo ${r.id}: ${(erro as Error).message}`); }
    }
    return n;
  }

  // --- 268: arquivos para BI --------------------------------------------------------------------

  /** Com SCIADV_BI_DIR, uma vez por dia grava os CSVs de cada escritório (troca o arquivo inteiro, sem deixar pela metade). */
  async exportarBi(forcar = false): Promise<number> {
    const pasta = process.env.SCIADV_BI_DIR;
    if (!pasta) return 0;
    const dia = new Date().toISOString().slice(0, 10);
    if (!forcar && this.biFeitoEm === dia) return 0;
    const escritorios = await this.banco.comoSistema(async (c) => (await c.query<{ id: string }>('select id from app.escritorios')).rows);
    let n = 0;
    for (const e of escritorios) {
      const destino = join(pasta, e.id);
      mkdirSync(destino, { recursive: true });
      for (const nome of Object.keys(CONJUNTOS_BI)) {
        const csv = await this.banco.comoSistema((c) => conjuntoBi(c, nome, e.id));
        writeFileSync(join(destino, `${nome}.csv.tmp`), csv);
        renameSync(join(destino, `${nome}.csv.tmp`), join(destino, `${nome}.csv`));
        n++;
      }
      // 447: o dicionário vai na mesma pasta dos CSVs. Quem recebe a pasta por rede não tem como
      // pedir o dicionário a uma rota de API, e sem ele cada coluna é adivinhada.
      writeFileSync(join(destino, 'dicionario.csv.tmp'), dicionarioCsv());
      renameSync(join(destino, 'dicionario.csv.tmp'), join(destino, 'dicionario.csv'));
    }
    this.biFeitoEm = dia;
    return n;
  }

  hojeDoEscritorio(escritorioId: string) {
    return this.hojeDe(escritorioId);
  }
}
