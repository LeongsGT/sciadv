import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { assuntosTexto, buscarDatajud, complementoTexto, dataDatajud, ehDecisao, type ProcessoDatajud } from './datajud.js';
import { consultarEsaj, ErroEsaj, type ProcessoEsaj, temEsaj } from './esaj.js';

const INTERVALO_AUTOMATICO_H = 12;
const PAUSA_ENTRE_PROCESSOS_MS = Number(process.env.SCIADV_DATAJUD_PAUSA_MS ?? 1500);
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Avisa o responsável das decisões novas do processo. A chave é o dia da decisão mais recente: a mesma
 * decisão vista pela consulta pública e depois pelo DataJud (com outro nome) vira um aviso só.
 */
async function alertarDecisoes(c: pg.PoolClient, p: { escritorioId: string; processoId: string; responsavelId: string | null; cnj: string },
  decisoes: { descricao: string; dataHora: string }[]) {
  if (!decisoes.length || !p.responsavelId) return;
  const dia = decisoes.map((d) => d.dataHora.slice(0, 10)).sort().at(-1)!;
  await c.query(
    `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, chave_dedup)
     select $1, $2, 'alto', 'nova_decisao', $3, $4, $5, $6
      where exists (select 1 from app.usuarios where id = $2 and ativo)
     on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
    [p.escritorioId, p.responsavelId,
      decisoes.length === 1 ? `Decisão no processo ${p.cnj}` : `${decisoes.length} decisões no processo ${p.cnj}`,
      `${decisoes.slice(0, 3).map((d) => d.descricao).join('; ')}. Confira o teor e se há prazo a abrir.`,
      p.processoId, `nova_decisao:${p.processoId}:${dia}`]);
}

export interface ResultadoAndamentos { novos: number; decisoes: number; mensagem: string }

interface Alvo {
  id: string; escritorio_id: string; numero_cnj: string; sigla: string | null; responsavel_id: string | null;
  classe: string | null; assunto: string | null; orgao_julgador: string | null; ultimo_andamento: string | null; cnj_formatado: string;
}

/**
 * Andamentos pelo DataJud (PRD, seção 3, camada 2): busca o processo no índice do tribunal,
 * guarda as movimentações em ingest.movimentacoes (compartilhadas entre escritórios),
 * copia para app.andamentos do escritório, preenche classe, assunto e órgão julgador
 * que estiverem em branco e avisa o responsável quando chega decisão nova.
 * A consulta à internet acontece fora da transação do banco.
 */
@Injectable()
export class AndamentosService {
  private readonly log = new Logger('Andamentos DataJud');
  private emAndamento = new Map<string, Promise<ResultadoAndamentos>>();

  constructor(private readonly banco: BancoService) {}

  /** Consulta o DataJud para o processo. Chamadas simultâneas compartilham a mesma consulta. */
  atualizar(processoId: string): Promise<ResultadoAndamentos> {
    const atual = this.emAndamento.get(processoId);
    if (atual) return atual;
    const consulta = this.consultar(processoId).finally(() => this.emAndamento.delete(processoId));
    this.emAndamento.set(processoId, consulta);
    return consulta;
  }

  /** DataJud e, nos tribunais com eSAJ, a consulta pública (andamentos mais recentes e partes). */
  private async consultar(processoId: string): Promise<ResultadoAndamentos> {
    const dj = await this.consultarDatajud(processoId);
    const pub = await this.consultaPublica(processoId, { preencherPartes: true }).catch((erro) => ({ novos: 0, mensagem: `Consulta pública: ${(erro as Error).message}` }));
    if (!pub) return dj;
    return { novos: dj.novos + pub.novos, decisoes: dj.decisoes, mensagem: `${dj.mensagem} ${pub.mensagem}` };
  }

  private async consultarDatajud(processoId: string): Promise<ResultadoAndamentos> {
    {
      const alvo = await this.banco.comoSistema(async (c) => (await c.query<Alvo>(
        `select pr.id, pr.escritorio_id, pr.numero_cnj, t.sigla, pr.responsavel_id, pr.classe, pr.assunto, pr.orgao_julgador,
                (select max(a.data_hora)::text from app.andamentos a where a.processo_id = pr.id) ultimo_andamento, app.cnj_formatar(pr.numero_cnj) cnj_formatado
           from app.processos pr left join ref.tribunais t on t.id = pr.tribunal_id where pr.id = $1`, [processoId])).rows[0]);
      if (!alvo) return { novos: 0, decisoes: 0, mensagem: 'Processo não encontrado.' };

      const registrar = (mensagem: string) => this.banco.comoSistema((c) => c.query(
        'update app.processos set andamentos_consultados_em = now(), andamentos_resultado = $2 where id = $1', [processoId, mensagem]));

      if (!alvo.sigla) {
        const mensagem = 'Tribunal não identificado pelo número CNJ; não há onde consultar andamentos.';
        await registrar(mensagem);
        return { novos: 0, decisoes: 0, mensagem };
      }

      let instancias: ProcessoDatajud[];
      try {
        instancias = await buscarDatajud(alvo.sigla, alvo.numero_cnj);
      } catch (erro) {
        const mensagem = `Falha ao consultar o DataJud: ${(erro as Error).message}.`;
        await registrar(mensagem);
        return { novos: 0, decisoes: 0, mensagem };
      }

      if (instancias.length === 0) {
        const mensagem = `O DataJud ainda não tem este processo no ${alvo.sigla}. Processos novos ou sigilosos podem demorar a aparecer.`;
        await registrar(mensagem);
        return { novos: 0, decisoes: 0, mensagem };
      }

      const r = await this.banco.comoSistema((c) => this.gravar(c, alvo, instancias));
      const mensagem = r.novos === 0
        ? `Sem andamentos novos no ${alvo.sigla}.`
        : `${r.novos} andamento(s) novo(s) no ${alvo.sigla}${r.decisoes ? `, ${r.decisoes} com decisão` : ''}.`;
      await registrar(mensagem);
      if (r.novos) this.log.log(`${alvo.cnj_formatado}: ${r.novos} novo(s)`);
      return { ...r, mensagem };
    }
  }

  private async gravar(c: pg.PoolClient, alvo: Alvo, instancias: ProcessoDatajud[]) {
    let novos = 0;
    const decisoes: { descricao: string; dataHora: string }[] = [];
    let ultima: string | null = null;

    for (const inst of instancias) {
      for (const m of inst.movimentos ?? []) {
        const dataHora = dataDatajud(m.dataHora);
        const descricao = m.nome?.trim();
        if (!dataHora || !descricao) continue;
        const complemento = complementoTexto(m);
        if (!ultima || Date.parse(dataHora) > Date.parse(ultima)) ultima = dataHora;
        const hash = createHash('sha256').update(`${m.codigo ?? ''}|${dataHora}|${descricao}|${complemento ?? ''}`).digest('hex');
        const fonte = JSON.stringify([{ provedor: 'cnj-datajud', grau: inst.grau ?? null }]);

        const mov = await c.query<{ id: string }>(
          `insert into ingest.movimentacoes (numero_cnj, data_hora, codigo_tpu, descricao, complemento, hash_dedup, fontes)
           values ($1, $2, $3, $4, $5, $6, $7)
           on conflict (numero_cnj, hash_dedup) do update set fontes = ingest.movimentacoes.fontes
           returning id`,
          [alvo.numero_cnj, dataHora, m.codigo ?? null, descricao, complemento, hash, fonte]);
        const decisao = ehDecisao(m);
        const and = await c.query(
          `insert into app.andamentos (escritorio_id, processo_id, movimentacao_id, data_hora, codigo_tpu, descricao, complemento, eh_decisao)
           values ($1, $2, $3, $4, $5, $6, $7, $8)
           on conflict (escritorio_id, movimentacao_id) do nothing returning id`,
          [alvo.escritorio_id, alvo.id, mov.rows[0]!.id, dataHora, m.codigo ?? null, descricao, complemento, decisao]);
        if (and.rowCount) {
          novos++;
          if (decisao) decisoes.push({ descricao, dataHora });
        }
      }
    }

    // Metadados do tribunal só onde o escritório deixou em branco; a origem fica anotada.
    const principal = instancias.find((i) => i.grau === 'G1') ?? instancias[0]!;
    const ajuizamento = dataDatajud(principal.dataAjuizamento)?.slice(0, 10) ?? null;
    const preencher: Record<string, string | null> = {
      classe: alvo.classe ? null : principal.classe?.nome ?? null,
      assunto: alvo.assunto ? null : assuntosTexto(principal),
      orgao_julgador: alvo.orgao_julgador ? null : principal.orgaoJulgador?.nome ?? null,
    };
    const origem = Object.fromEntries(Object.entries(preencher).filter(([, v]) => v).map(([k]) => [k, 'tribunal']));
    await c.query(
      `update app.processos
          set classe = coalesce(classe, $2), assunto = coalesce(assunto, $3), orgao_julgador = coalesce(orgao_julgador, $4),
              origem_campos = origem_campos || $5::jsonb,
              ultima_movimentacao_em = greatest(ultima_movimentacao_em, $6::timestamptz),
              data_ajuizamento = coalesce(data_ajuizamento, $7::date)
        where id = $1`,
      [alvo.id, preencher.classe, preencher.assunto, preencher.orgao_julgador, JSON.stringify(origem), ultima, ajuizamento]);

    // Só avisa a decisão recente em relação ao último andamento que o escritório já tinha. Sem nenhum
    // andamento antes, é a primeira carga e chega o histórico inteiro: nada a avisar. Antes isso
    // dependia de "já consultado", e uma primeira consulta que falhou contava como consultada; na
    // seguinte, o histórico inteiro de decisões virava aviso de decisão nova.
    // A folga de 7 dias cobre a decisão que o DataJud publica com atraso, com data anterior ao último
    // andamento já visto; se a consulta pública já tinha avisado, a chave do dia evita o repetido.
    const corte = alvo.ultimo_andamento ? Date.parse(alvo.ultimo_andamento) - 7 * 86_400_000 : null;
    const recentes = corte === null ? [] : decisoes.filter((d) => Date.parse(d.dataHora) > corte);
    await alertarDecisoes(c, { escritorioId: alvo.escritorio_id, processoId: alvo.id, responsavelId: alvo.responsavel_id, cnj: alvo.cnj_formatado }, recentes);
    return { novos, decisoes: decisoes.length };
  }

  /**
   * Consulta pública do tribunal (eSAJ, backlog 151 e 152). Entram só os andamentos mais novos que o
   * último que já temos (o DataJud usa outros nomes para os mesmos movimentos, e repetir confunde);
   * classe, vara, juiz e valor só onde está em branco; as partes, se o processo ainda não tem parte
   * contrária. Devolve null se o tribunal não usa o eSAJ.
   */
  async consultaPublica(processoId: string, o: { preencherPartes?: boolean } = {}): Promise<{ novos: number; mensagem: string } | null> {
    if (process.env.SCIADV_CONSULTA_PUBLICA === 'desligada') return null;
    const alvo = await this.banco.comoSistema(async (c) => (await c.query<{
      id: string; escritorio_id: string; numero_cnj: string; sigla: string | null; ultimo: string | null;
      responsavel_id: string | null; cnj_formatado: string;
    }>(
      `select pr.id, pr.escritorio_id, pr.numero_cnj, t.sigla, pr.responsavel_id, app.cnj_formatar(pr.numero_cnj) cnj_formatado,
              -- O dia do último andamento no fuso do escritório: em UTC, um ato das 21h virava o dia seguinte
              -- e os outros atos do mesmo dia no eSAJ ficavam de fora.
              (select (max(a.data_hora) at time zone e.fuso_horario)::date::text from app.andamentos a where a.processo_id = pr.id) ultimo
         from app.processos pr join app.escritorios e on e.id = pr.escritorio_id
         left join ref.tribunais t on t.id = pr.tribunal_id where pr.id = $1`, [processoId])).rows[0]);
    if (!alvo || !temEsaj(alvo.sigla)) return null;
    let dados: ProcessoEsaj;
    try {
      dados = await consultarEsaj(alvo.sigla!, alvo.numero_cnj);
    } catch (erro) {
      const mensagem = erro instanceof ErroEsaj ? `Consulta pública do ${alvo.sigla}: ${erro.message}` : `Consulta pública do ${alvo.sigla} falhou.`;
      await this.banco.comoSistema((c) => c.query('update app.processos set consulta_publica_em = now(), consulta_publica_resultado = $2 where id = $1', [processoId, mensagem]));
      return { novos: 0, mensagem };
    }
    const novos = await this.banco.comoSistema((c) => this.gravarPublica(c, alvo, dados, o.preencherPartes ?? false));
    const mensagem = novos ? `Consulta pública do ${alvo.sigla}: ${novos} andamento(s) mais recente(s).` : `Consulta pública do ${alvo.sigla}: em dia.`;
    await this.banco.comoSistema((c) => c.query('update app.processos set consulta_publica_em = now(), consulta_publica_resultado = $2 where id = $1', [processoId, mensagem]));
    return { novos, mensagem };
  }

  private async gravarPublica(c: pg.PoolClient, alvo: { id: string; escritorio_id: string; numero_cnj: string; ultimo: string | null; responsavel_id: string | null; cnj_formatado: string }, d: ProcessoEsaj, partes: boolean) {
    let novos = 0;
    const decisoes: { descricao: string; dataHora: string }[] = [];
    let ultima: string | null = null;
    for (const m of d.movimentos) {
      // Reler o último dia de propósito: `<` e não `<=`.
      //
      // O eSAJ só informa a data, sem hora, e o tribunal publica mais de um ato no mesmo dia. Com
      // `<=`, o segundo ato daquele dia era descartado em toda consulta seguinte — para sempre, e o
      // advogado nunca ficava sabendo dele. Reler o dia não duplica nada: cada movimento tem hash
      // próprio (data + descrição + complemento), e andamento já conhecido entra com `do nothing` e
      // soma zero em `novos`. O custo é algumas gravações sem efeito por consulta.
      if (alvo.ultimo && m.data < alvo.ultimo) continue;
      const dataHora = `${m.data}T12:00:00-03:00`;
      if (!ultima || m.data > ultima) ultima = m.data;
      const hash = createHash('sha256').update(`esaj|${m.data}|${m.descricao}|${m.complemento ?? ''}`).digest('hex');
      const mov = await c.query<{ id: string }>(
        `insert into ingest.movimentacoes (numero_cnj, data_hora, codigo_tpu, descricao, complemento, hash_dedup, fontes)
         values ($1, $2, null, $3, $4, $5, $6)
         on conflict (numero_cnj, hash_dedup) do update set fontes = ingest.movimentacoes.fontes returning id`,
        [alvo.numero_cnj, dataHora, m.descricao, m.complemento, hash, JSON.stringify([{ provedor: 'esaj' }])]);
      const decisao = /senten[çc]a|decis[ãa]o|julg(ad|o)|liminar|tutela/i.test(m.descricao);
      const and = await c.query(
        `insert into app.andamentos (escritorio_id, processo_id, movimentacao_id, data_hora, descricao, complemento, eh_decisao)
         values ($1, $2, $3, $4, $5, $6, $7) on conflict (escritorio_id, movimentacao_id) do nothing`,
        [alvo.escritorio_id, alvo.id, mov.rows[0]!.id, dataHora, m.descricao, m.complemento, decisao]);
      novos += and.rowCount ?? 0;
      // A consulta pública costuma ter a decisão dias antes do DataJud, e não avisava ninguém.
      if (and.rowCount && decisao && alvo.ultimo && m.data > alvo.ultimo) decisoes.push({ descricao: m.descricao, dataHora });
    }
    await alertarDecisoes(c, { escritorioId: alvo.escritorio_id, processoId: alvo.id, responsavelId: alvo.responsavel_id, cnj: alvo.cnj_formatado }, decisoes);
    await c.query(
      `update app.processos set classe = coalesce(classe, $2), assunto = coalesce(assunto, $3), orgao_julgador = coalesce(orgao_julgador, $4),
              juiz = coalesce(juiz, $5), valor_causa = coalesce(valor_causa, $6),
              ultima_movimentacao_em = greatest(ultima_movimentacao_em, $7::timestamptz)
        where id = $1`,
      [alvo.id, d.classe, d.assunto, d.vara, d.juiz, d.valor, ultima ? `${ultima}T12:00:00-03:00` : null]);
    if (partes && d.partes.length) {
      const existentes = (await c.query<{ nome: string; eh_cliente: boolean }>('select nome, eh_cliente from app.processo_partes where processo_id = $1', [alvo.id])).rows;
      const norm = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
      if (!existentes.some((e) => !e.eh_cliente)) {
        const jaTem = new Set(existentes.map((e) => norm(e.nome)));
        for (const pa of d.partes.slice(0, 30)) {
          if (jaTem.has(norm(pa.nome))) continue;
          await c.query(
            `insert into app.processo_partes (escritorio_id, processo_id, nome, polo, eh_cliente, advogados) values ($1, $2, $3, $4, false, $5)`,
            [alvo.escritorio_id, alvo.id, pa.nome.slice(0, 300), pa.polo, JSON.stringify(pa.advogados.map((a) => ({ nome: a })))]);
          jaTem.add(norm(pa.nome));
        }
      }
    }
    return novos;
  }

  /** Prévia para o cadastro pelo número (backlog 152): o que o DataJud e a consulta pública trazem. */
  async previa(numero: string, sigla: string | null) {
    const r: { classe: string | null; assunto: string | null; orgao: string | null; juiz: string | null; valor: number | null; partes: ProcessoEsaj['partes']; fontes: string[]; avisos: string[] } =
      { classe: null, assunto: null, orgao: null, juiz: null, valor: null, partes: [], fontes: [], avisos: [] };
    if (!sigla) return { ...r, avisos: ['Tribunal não identificado pelo número.'] };
    try {
      const inst = await buscarDatajud(sigla, numero);
      const p = inst.find((i) => i.grau === 'G1') ?? inst[0];
      if (p) {
        Object.assign(r, { classe: p.classe?.nome ?? null, assunto: assuntosTexto(p), orgao: p.orgaoJulgador?.nome ?? null });
        r.fontes.push('DataJud (CNJ)');
      } else r.avisos.push('O DataJud ainda não tem este processo.');
    } catch (erro) {
      r.avisos.push(`DataJud: ${(erro as Error).message}`);
    }
    if (temEsaj(sigla) && process.env.SCIADV_CONSULTA_PUBLICA !== 'desligada') {
      try {
        const e = await consultarEsaj(sigla, numero);
        Object.assign(r, { classe: r.classe ?? e.classe, assunto: r.assunto ?? e.assunto, orgao: e.vara ?? r.orgao, juiz: e.juiz, valor: e.valor, partes: e.partes });
        r.fontes.push(`consulta pública do ${sigla}`);
      } catch (erro) {
        r.avisos.push((erro as Error).message);
      }
    }
    return r;
  }

  /** Chamado pelo vigia: processos ativos e monitorados sem consulta há mais de 12 horas. */
  async atualizarPendentes(): Promise<void> {
    if (process.env.SCIADV_ANDAMENTOS_AUTOMATICO === 'desligado') return;
    const processos = await this.banco.comoSistema(async (c) => (await c.query<{ id: string }>(
      `select id from app.processos
        where status = 'ativo' and monitorado
          and (andamentos_consultados_em is null or andamentos_consultados_em < now() - make_interval(hours => $1)
               -- Consulta que falhou (DataJud fora do ar, fila cheia) volta em 1 hora, e não em 12.
               or (andamentos_resultado like 'Falha ao consultar o DataJud%' and andamentos_consultados_em < now() - interval '1 hour'))
        order by andamentos_consultados_em nulls first limit 10`, [INTERVALO_AUTOMATICO_H])).rows);
    const falhas: string[] = [];
    for (const [i, p] of processos.entries()) {
      if (i > 0) await esperar(PAUSA_ENTRE_PROCESSOS_MS);
      // Um processo que quebra a gravação não pode parar a fila: sem o registro da consulta, ele
      // continuava sendo o primeiro da lista e travava o DataJud de todos os escritórios.
      try {
        const r = await this.atualizar(p.id);
        if (r.mensagem.startsWith('Falha ao consultar o DataJud')) falhas.push(r.mensagem);
      } catch (erro) {
        this.log.warn(`Andamentos de ${p.id}: ${(erro as Error).message}`);
        await this.banco.comoSistema((c) => c.query(
          'update app.processos set andamentos_consultados_em = now(), andamentos_resultado = $2 where id = $1',
          [p.id, `Erro ao gravar os andamentos: ${(erro as Error).message}`.slice(0, 300)])).catch(() => undefined);
      }
    }
    // Se o DataJud falhou para todos, a rotina falha: aparece em Servidor e dados como rotina com
    // problema. Antes cada processo guardava a falha e a rotina dizia "ok" — foi assim que a troca
    // de chave do CNJ passou despercebida.
    if (processos.length > 0 && falhas.length === processos.length) {
      throw new Error(`Nenhum dos ${processos.length} processos foi atualizado. ${falhas[0]}`);
    }
  }
}
