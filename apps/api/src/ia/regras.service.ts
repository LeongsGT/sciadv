import { Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import type { ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { type Acao, casa, type Condicao, type Gatilho, regraEmPalavras } from './regras.js';

// Regras do escritório (backlog 326 e 327): o motor que lê os fatos recentes, confere as condições
// e faz as ações. Uma regra nunca roda duas vezes no mesmo fato (unique em regras_execucoes), e a
// mesma consulta de fatos serve para o teste contra o passado, antes de ligar a regra.

interface Fato extends Record<string, unknown> {
  alvo_id: string;
  processo_id?: string | null;
  responsavel_id?: string | null;
}

/** Os fatos de cada gatilho, dos últimos N dias. Só leitura: o teste usa exatamente isto. */
const FATOS: Record<Gatilho, { alvo: string; sql: string }> = {
  intimacao_nova: {
    alvo: 'intimacao',
    sql: `select i.id::text alvo_id, i.processo_id, pr.responsavel_id, i.classificacao, i.tipo_comunicacao tipo,
                 left(i.teor, 2000) teor, pr.area::text area
            from app.intimacoes i left join app.processos pr on pr.id = i.processo_id
           where i.escritorio_id = $1 and i.criado_em > now() - make_interval(days => $2::int)`,
  },
  prazo_criado: {
    alvo: 'prazo',
    sql: `select p.id::text alvo_id, p.processo_id, p.responsavel_id, coalesce(t.nome, p.tipo_codigo) tipo,
                 p.fatal, pr.area::text area, (p.limite_em::date - p.criado_em::date) dias
            from app.prazos p join app.processos pr on pr.id = p.processo_id
            left join app.tipos_prazo t on t.codigo = p.tipo_codigo
           where p.escritorio_id = $1 and p.criado_em > now() - make_interval(days => $2::int)`,
  },
  prazo_vencendo: {
    alvo: 'prazo',
    sql: `select p.id::text alvo_id, p.processo_id, p.responsavel_id, coalesce(t.nome, p.tipo_codigo) tipo,
                 p.fatal, pr.area::text area, (p.limite_em::date - current_date) dias
            from app.prazos p join app.processos pr on pr.id = p.processo_id
            left join app.tipos_prazo t on t.codigo = p.tipo_codigo
           where p.escritorio_id = $1 and p.status = 'aberto'
             and p.limite_em::date between current_date and current_date + 15
             and $2::int > 0`,
  },
  fase_mudou: {
    alvo: 'fase',
    sql: `select f.id::text alvo_id, f.processo_id, pr.responsavel_id, f.fase, pr.area::text area,
                 (select f2.fase from app.processo_fases f2 where f2.processo_id = f.processo_id and f2.inicio < f.inicio
                   order by f2.inicio desc limit 1) fase_anterior
            from app.processo_fases f join app.processos pr on pr.id = f.processo_id
           where f.escritorio_id = $1 and f.inicio > now() - make_interval(days => $2::int)`,
  },
  tarefa_concluida: {
    alvo: 'tarefa',
    sql: `select t.id::text alvo_id, t.processo_id, t.responsavel_id, t.titulo, pr.area::text area,
                 array_to_string(pr.tags, ',') etiqueta
            from app.tarefas t left join app.processos pr on pr.id = t.processo_id
           where t.escritorio_id = $1 and t.concluida_em > now() - make_interval(days => $2::int)`,
  },
  processo_encerrado: {
    alvo: 'processo',
    sql: `select pr.id::text alvo_id, pr.id processo_id, pr.responsavel_id, pr.resultado, pr.area::text area
            from app.processos pr
           where pr.escritorio_id = $1 and pr.encerrado_em > current_date - $2::int`,
  },
  cliente_novo: {
    alvo: 'cliente',
    sql: `select pe.id::text alvo_id, null::uuid processo_id, pe.criado_por responsavel_id, pe.nome, pe.tipo::text tipo
            from app.pessoas pe
           where pe.escritorio_id = $1 and pe.eh_cliente and pe.criado_em > now() - make_interval(days => $2::int)`,
  },
  mensagem_recebida: {
    alvo: 'conversa',
    sql: `select cv.id::text alvo_id, cv.processo_id, cv.atendente_id responsavel_id, cv.canal, pe.eh_cliente,
                 (select m.texto from app.mensagens_cliente m where m.conversa_id = cv.id and m.direcao = 'entrada'
                   order by m.criado_em desc limit 1) texto
            from app.conversas cv join app.pessoas pe on pe.id = cv.pessoa_id
           where cv.escritorio_id = $1 and cv.ultima_entrada_em > now() - make_interval(days => $2::int)`,
  },
};

@Injectable()
export class RegrasService {
  private readonly log = new Logger('Regras');

  constructor(private readonly banco: BancoService) {}

  /** Rotina do vigia: aplica as regras ligadas aos fatos dos últimos 7 dias. */
  async aplicarPendentes(): Promise<number> {
    const regras = await this.banco.comoSistema(async (c) => (await c.query<{
      id: string; escritorio_id: string; nome: string; gatilho: Gatilho; condicoes: Condicao[]; acoes: Acao[]; criado_por: string;
    }>(
      `select r.id, r.escritorio_id, r.nome, r.gatilho, r.condicoes, r.acoes, r.criado_por
         from app.regras r where r.ativa order by r.criado_em limit 100`)).rows);
    let n = 0;
    for (const r of regras) {
      try {
        n += await this.aplicar(r, 7);
      } catch (erro) {
        this.log.warn(`Regra "${r.nome}" falhou: ${(erro as Error).message}`);
      }
    }
    return n;
  }

  private async aplicar(r: { id: string; escritorio_id: string; nome: string; gatilho: Gatilho; condicoes: Condicao[]; acoes: Acao[]; criado_por: string }, dias: number): Promise<number> {
    const def = FATOS[r.gatilho];
    // O fato que a regra já tratou não volta: `regras_execucoes` tem unique (regra, alvo).
    const fatos = await this.banco.comoSistema(async (c) => (await c.query<Fato>(
      `select f.* from (${def.sql}) f
        where not exists (select 1 from app.regras_execucoes e where e.regra_id = $3 and e.alvo_id = f.alvo_id)
        limit 200`,
      [r.escritorio_id, dias, r.id])).rows.filter((f) => casa(r.condicoes, f)));
    let n = 0;
    for (const f of fatos.slice(0, 20)) {
      const feito: unknown[] = [];
      let erro: string | null = null;
      try {
        await this.banco.comoSistema(async (c) => {
          for (const a of r.acoes) feito.push(await this.fazer(c, r, f, a));
        });
      } catch (e) {
        erro = (e as Error).message.slice(0, 300);
      }
      await this.banco.comoSistema((c) => c.query(
        `insert into app.regras_execucoes (escritorio_id, regra_id, alvo_tipo, alvo_id, feito, erro)
         values ($1, $2, $3, $4, $5, $6) on conflict (regra_id, alvo_id) do nothing`,
        [r.escritorio_id, r.id, def.alvo, f.alvo_id, JSON.stringify(feito), erro]));
      n++;
    }
    return n;
  }

  /** Uma ação. Devolve o que foi criado, para o registro. */
  private async fazer(c: pg.PoolClient, r: { id: string; escritorio_id: string; nome: string; criado_por: string }, f: Fato, a: Acao): Promise<unknown> {
    const responsavel = (f.responsavel_id as string | null) ?? r.criado_por;
    if (a.tipo === 'criar_tarefa') {
      const id = (await c.query<{ id: string }>(
        `insert into app.tarefas (escritorio_id, processo_id, titulo, descricao, responsavel_id, data_interna, criado_por)
         values ($1, $2, $3, $4, $5, case when $6::int is null then null else now() + make_interval(days => $6::int) end, $7)
         returning id`,
        [r.escritorio_id, f.processo_id ?? null, a.titulo.slice(0, 200),
          `${a.descricao ?? ''}\n\nCriada pela regra "${r.nome}".`.trim(),
          a.responsavel === 'quem_criou' ? r.criado_por : responsavel, a.dias ?? null, r.criado_por])).rows[0]!.id;
      return { tarefa: id };
    }
    if (a.tipo === 'avisar') {
      const quem = a.quem === 'responsavel'
        ? [responsavel]
        : (await c.query<{ id: string }>(
          `select id from app.usuarios where escritorio_id = $1 and ativo and papel = any($2::app.papel[])`,
          [r.escritorio_id, a.quem === 'socios' ? ['socio_admin'] : ['coordenador', 'socio_admin']])).rows.map((x) => x.id);
      for (const u of quem.filter(Boolean)) {
        await c.query(
          `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, chave_dedup)
           values ($1, $2, 'medio', 'regra', $3, $4, $5, $6) on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
          [r.escritorio_id, u, a.titulo.slice(0, 200), `${a.corpo ?? ''}\n\nRegra do escritório: "${r.nome}".`.trim().slice(0, 1000),
            f.processo_id ?? null, `regra:${r.id}:${f.alvo_id}`]);
      }
      return { avisados: quem.length };
    }
    if (a.tipo === 'etiquetar') {
      if (!f.processo_id) return { etiqueta: null };
      await c.query(
        `update app.processos set tags = (select array_agg(distinct t) from unnest(tags || $2::text[]) t)
          where id = $1 and escritorio_id = $3 and cardinality(tags) < 10`,
        [f.processo_id, [a.etiqueta.slice(0, 40)], r.escritorio_id]);
      return { etiqueta: a.etiqueta };
    }
    if (a.tipo === 'mudar_responsavel') {
      if (!f.processo_id) return { responsavel: null };
      await c.query('update app.processos set responsavel_id = $2 where id = $1 and escritorio_id = $3',
        [f.processo_id, a.usuarioId, r.escritorio_id]);
      return { responsavel: a.usuarioId };
    }
    return null;
  }

  /**
   * Teste da regra contra o passado (backlog 327), sem fazer nada: quantos fatos dos últimos N dias
   * teriam casado e alguns exemplos, para a pessoa ver antes de ligar.
   */
  async testar(ctx: ContextoRequisicao, r: { gatilho: Gatilho; condicoes: Condicao[]; acoes: Acao[] }, dias = 30): Promise<{
    achados: number; exemplos: { alvo: string; resumo: string }[]; frase: string;
  }> {
    const def = FATOS[r.gatilho];
    const fatos = await this.banco.comEscritorio(ctx, async (c) => (await c.query<Fato>(
      `${def.sql} limit 500`, [ctx.escritorioId, dias])).rows);
    const casaram = fatos.filter((f) => casa(r.condicoes, f));
    const campos = Object.keys(fatos[0] ?? {}).filter((k) => !k.endsWith('_id') && k !== 'teor' && k !== 'texto');
    return {
      achados: casaram.length,
      exemplos: casaram.slice(0, 5).map((f) => ({
        alvo: String(f.alvo_id),
        resumo: campos.map((k) => `${k}: ${String(f[k] ?? '—').slice(0, 60)}`).join(' · '),
      })),
      frase: regraEmPalavras(r.gatilho, r.condicoes, r.acoes),
    };
  }
}
