import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { assuntosTexto, buscarDatajud, complementoTexto, dataDatajud, ehDecisao, type ProcessoDatajud } from './datajud.js';

const INTERVALO_AUTOMATICO_H = 12;
const PAUSA_ENTRE_PROCESSOS_MS = Number(process.env.SCIADV_DATAJUD_PAUSA_MS ?? 1500);
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ResultadoAndamentos { novos: number; decisoes: number; mensagem: string }

interface Alvo {
  id: string; escritorio_id: string; numero_cnj: string; sigla: string | null; responsavel_id: string | null;
  classe: string | null; assunto: string | null; orgao_julgador: string | null; ja_consultado: boolean; cnj_formatado: string;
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

  private async consultar(processoId: string): Promise<ResultadoAndamentos> {
    {
      const alvo = await this.banco.comoSistema(async (c) => (await c.query<Alvo>(
        `select pr.id, pr.escritorio_id, pr.numero_cnj, t.sigla, pr.responsavel_id, pr.classe, pr.assunto, pr.orgao_julgador,
                pr.andamentos_consultados_em is not null ja_consultado, app.cnj_formatar(pr.numero_cnj) cnj_formatado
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
    const decisoes: string[] = [];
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
          if (decisao) decisoes.push(descricao);
        }
      }
    }

    // Metadados do tribunal só onde o escritório deixou em branco; a origem fica anotada.
    const principal = instancias.find((i) => i.grau === 'G1') ?? instancias[0]!;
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
              ultima_movimentacao_em = greatest(ultima_movimentacao_em, $6::timestamptz)
        where id = $1`,
      [alvo.id, preencher.classe, preencher.assunto, preencher.orgao_julgador, JSON.stringify(origem), ultima]);

    // Na primeira consulta chega o histórico inteiro: só avisa decisões das consultas seguintes.
    if (alvo.ja_consultado && decisoes.length && alvo.responsavel_id) {
      await c.query(
        `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, chave_dedup)
         select $1, $2, 'alto', 'nova_decisao', $3, $4, $5, $6
          where exists (select 1 from app.usuarios where id = $2 and ativo)
         on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
        [alvo.escritorio_id, alvo.responsavel_id,
          decisoes.length === 1 ? `Decisão no processo ${alvo.cnj_formatado}` : `${decisoes.length} decisões no processo ${alvo.cnj_formatado}`,
          `${decisoes.slice(0, 3).join('; ')}. Confira o teor e se há prazo a abrir.`,
          alvo.id, `nova_decisao:${alvo.id}:${Date.now()}`]);
    }
    return { novos, decisoes: decisoes.length };
  }

  /** Chamado pelo vigia: processos ativos e monitorados sem consulta há mais de 12 horas. */
  async atualizarPendentes(): Promise<void> {
    if (process.env.SCIADV_ANDAMENTOS_AUTOMATICO === 'desligado') return;
    const processos = await this.banco.comoSistema(async (c) => (await c.query<{ id: string }>(
      `select id from app.processos
        where status = 'ativo' and monitorado
          and (andamentos_consultados_em is null or andamentos_consultados_em < now() - make_interval(hours => $1))
        order by andamentos_consultados_em nulls first limit 10`, [INTERVALO_AUTOMATICO_H])).rows);
    for (const [i, p] of processos.entries()) {
      if (i > 0) await esperar(PAUSA_ENTRE_PROCESSOS_MS);
      await this.atualizar(p.id);
    }
  }
}
