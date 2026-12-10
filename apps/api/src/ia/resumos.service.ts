import { Injectable, Logger } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { IaService } from './ia.service.js';
import { avisoTriagem, triarAndamentos } from './triagem.js';

// Resumos que se mantêm sozinhos (backlog 328 e 329) e a medida do acerto da própria IA (339 e
// 340). Tudo roda na rotina do vigia, com teto de trabalho por volta para o custo ser previsível.

@Injectable()
export class ResumosService {
  private readonly log = new Logger('ResumosIA');

  constructor(private readonly banco: BancoService, private readonly ia: IaService) {}

  async rodar(): Promise<number> {
    let n = 0;
    n += await this.resumirProcessos();
    n += await this.resumirSemanas();
    n += await this.avisarQuedaDeAcerto();
    return n;
  }

  /**
   * 328: o resumo do processo é refeito quando entra andamento novo depois do último resumo. Só
   * nos escritórios que ligaram, só nos processos ativos e com teto por volta.
   */
  private async resumirProcessos(): Promise<number> {
    const pend = await this.banco.comoSistema(async (c) => (await c.query<{ escritorio_id: string; id: string; numero: string }>(
      `select pr.escritorio_id, pr.id, app.cnj_formatar(pr.numero_cnj) numero
         from app.processos pr
         join app.config_ia ci on ci.escritorio_id = pr.escritorio_id and ci.ativo and ci.resumo_automatico
        where pr.status = 'ativo' and pr.resumo_ia is not null
          and exists (select 1 from app.andamentos a where a.processo_id = pr.id
                        and a.data_hora > coalesce(pr.resumo_ia_ate, pr.resumo_ia_em, to_timestamp(0)))
        order by pr.resumo_ia_em nulls first limit 3`)).rows);
    let n = 0;
    for (const p of pend) {
      try {
        const dados = await this.banco.comoSistema(async (c) => {
          const andamentos = (await c.query<{ quando: string; descricao: string; complemento: string | null; id: string }>(
            `select a.id, to_char(a.data_hora, 'DD/MM/YYYY') quando, a.descricao, a.complemento from app.andamentos a
              where a.processo_id = $1 order by a.data_hora desc limit 60`, [p.id])).rows;
          const ate = (await c.query<{ ate: string }>(
            'select max(data_hora)::text ate from app.andamentos where processo_id = $1', [p.id])).rows[0]!.ate;
          return { andamentos, ate };
        });
        // Mesma triagem sem custo do resumo pedido na tela: expediente de cartório não vai para a IA.
        const triagem = triarAndamentos(dados.andamentos);
        const resumo = await this.ia.perguntar(p.escritorio_id,
          'Você ajuda advogados brasileiros a se situarem num processo. Com base apenas nos andamentos enviados, escreva em português, '
          + 'em até 8 linhas curtas: em que pé o processo está, os últimos acontecimentos com as datas e o que parece ser o próximo passo. '
          + 'Não invente fatos, prazos ou valores que não estejam no texto. Sem markdown.',
          [`Processo ${p.numero}`, ...triagem.mantidos.map((a) => `${a.quando} — ${a.descricao}${a.complemento ? ` (${a.complemento})` : ''}`),
            ...avisoTriagem(triagem)].join('\n'),
          'medium', 1200, { recurso: 'resumo_processo' });
        await this.banco.comoSistema((c) => c.query(
          `update app.processos set resumo_ia = $2, resumo_ia_em = now(), resumo_ia_ate = $3,
                  resumo_ia_fontes = $4 where id = $1`,
          [p.id, resumo, dados.ate, JSON.stringify({ andamentos: triagem.mantidos.slice(0, 10).map((a) => a.id) })]));
        n++;
      } catch (erro) {
        this.log.warn(`Resumo do processo ${p.numero} falhou: ${(erro as Error).message}`);
        // Marca até onde leu para não tentar o mesmo processo a cada volta do vigia.
        await this.banco.comoSistema((c) => c.query(
          `update app.processos set resumo_ia_ate = (select max(data_hora) from app.andamentos where processo_id = $1) where id = $1`, [p.id]));
        break;
      }
    }
    return n;
  }

  /**
   * 329: na segunda de manhã, o resumo da semana que passou de cada pessoa, escrito a partir do que
   * de fato andou (prazos, tarefas, audiências, peças), não do que estava planejado.
   */
  private async resumirSemanas(): Promise<number> {
    const pend = await this.banco.comoSistema(async (c) => (await c.query<{
      escritorio_id: string; usuario_id: string; nome: string; semana: string;
      prazos_baixados: number; prazos_novos: number; tarefas: number; audiencias: number; pecas: number; intimacoes: number; parados: number;
    }>(
      `with semana as (select (date_trunc('week', now()) - interval '7 days') inicio, date_trunc('week', now()) fim)
       select u.escritorio_id, u.id usuario_id, u.nome, (select inicio from semana)::date::text semana,
              (select count(*)::int from app.prazos p, semana s where p.responsavel_id = u.id and p.baixado_em >= s.inicio and p.baixado_em < s.fim) prazos_baixados,
              (select count(*)::int from app.prazos p, semana s where p.responsavel_id = u.id and p.criado_em >= s.inicio and p.criado_em < s.fim) prazos_novos,
              (select count(*)::int from app.tarefas t, semana s where t.responsavel_id = u.id and t.concluida_em >= s.inicio and t.concluida_em < s.fim) tarefas,
              (select count(*)::int from app.eventos e join app.evento_participantes ep on ep.evento_id = e.id, semana s
                where ep.usuario_id = u.id and e.inicio >= s.inicio and e.inicio < s.fim and e.cancelado_em is null) audiencias,
              (select count(*)::int from app.pecas pc, semana s where pc.criado_por = u.id and pc.atualizado_em >= s.inicio and pc.atualizado_em < s.fim) pecas,
              (select count(*)::int from app.intimacoes i join app.processos pr on pr.id = i.processo_id, semana s
                where pr.responsavel_id = u.id and i.criado_em >= s.inicio and i.criado_em < s.fim) intimacoes,
              (select count(*)::int from app.prazos p where p.responsavel_id = u.id and p.status = 'aberto' and p.limite_em::date < current_date) parados
         from app.usuarios u
         join app.config_ia ci on ci.escritorio_id = u.escritorio_id and ci.ativo and ci.resumo_automatico
        where u.ativo and not coalesce(u.externo, false)
          and extract(dow from now() at time zone 'America/Sao_Paulo') = 1
          and not exists (select 1 from app.resumos_semana rs where rs.usuario_id = u.id and rs.semana = (select inicio from semana)::date)
        limit 5`)).rows);
    let n = 0;
    for (const p of pend) {
      const numeros = {
        prazos_baixados: p.prazos_baixados, prazos_novos: p.prazos_novos, tarefas: p.tarefas,
        audiencias: p.audiencias, pecas: p.pecas, intimacoes: p.intimacoes, prazos_atrasados: p.parados,
      };
      // Semana sem nada não vira texto da IA: não vale o custo nem a leitura.
      if (Object.values(numeros).every((v) => !v)) continue;
      try {
        const texto = await this.ia.perguntar(p.escritorio_id,
          'Você escreve, para um advogado brasileiro, o resumo da semana que passou dele mesmo. Use só os números enviados. '
          + 'Até 5 linhas curtas, em português, na segunda pessoa ("você"), sem elogio nem cobrança: o que andou, o que ficou para trás '
          + 'e o que merece atenção agora. Não invente nada que não esteja nos números. Sem markdown.',
          `${p.nome}\n${Object.entries(numeros).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join('\n')}`,
          'low', 400, { recurso: 'resumo_semana', usuarioId: p.usuario_id });
        await this.banco.comoSistema((c) => c.query(
          `insert into app.resumos_semana (escritorio_id, usuario_id, semana, texto, numeros) values ($1, $2, $3, $4, $5)
           on conflict (escritorio_id, usuario_id, semana) do nothing`,
          [p.escritorio_id, p.usuario_id, p.semana, texto, JSON.stringify(numeros)]));
        n++;
      } catch (erro) {
        this.log.warn(`Resumo da semana de ${p.nome} falhou: ${(erro as Error).message}`);
        break;
      }
    }
    return n;
  }

  /**
   * 340: quando um uso da IA começa a errar muito, a coordenação é avisada e a tela sugere
   * desligar aquele uso. O acerto sai das conferências feitas por gente (339).
   */
  private async avisarQuedaDeAcerto(): Promise<number> {
    return this.banco.comoSistema(async (c) => {
      const ruins = (await c.query<{ escritorio_id: string; recurso: string; amostras: number; acerto: number }>(
        `select escritorio_id, recurso, count(*)::int amostras,
                round(100.0 * count(*) filter (where resultado = 'seguida') / count(*))::int acerto
           from app.ia_conferencias
          where em > now() - interval '60 days'
          group by 1, 2 having count(*) >= 10
             and round(100.0 * count(*) filter (where resultado = 'seguida') / count(*)) < 60`)).rows;
      let n = 0;
      for (const r of ruins) {
        const quem = (await c.query<{ id: string }>(
          `select id from app.usuarios where escritorio_id = $1 and ativo and papel in ('socio_admin', 'coordenador')`,
          [r.escritorio_id])).rows.map((x) => x.id);
        for (const u of quem) {
          const feito = await c.query(
            `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
             values ($1, $2, 'alto', 'ia_acerto', $3, $4, $5) on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
            [r.escritorio_id, u, `A IA está errando em "${r.recurso}"`,
              `De ${r.amostras} sugestões conferidas nos últimos 60 dias, só ${r.acerto}% foram aceitas sem correção. `
              + 'Vale rever este uso em Configurações → Assistente de IA, ou desligá-lo até ajustar.',
              `ia_acerto:${r.recurso}:${new Date().toISOString().slice(0, 7)}`]);
          n += feito.rowCount ?? 0;
        }
      }
      return n;
    });
  }
}
