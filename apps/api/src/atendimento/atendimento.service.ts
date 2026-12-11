import { createHash, randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { IaService } from '../ia/ia.service.js';
import { RelacionamentoService } from '../clientes/relacionamento.service.js';
import {
  type Candidato, type HorarioAtendimento, dentroDoHorario, escolherAtendente, proximaRetomada, scoreDoCaso, textoForaHorario,
} from './atendimento.js';

export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
export const novoToken = () => randomBytes(32).toString('base64url');

export interface ConfigAtendimento {
  dias_semana: number[]; hora_inicio: string; hora_fim: string; fora_horario_texto: string | null; fora_horario_ativo: boolean;
  meta_resposta_min: number; triagem_ia: boolean; distribuicao: 'manual' | 'rodizio' | 'area'; retomada_dias: number[]; avaliacao_ativa: boolean;
}

// Nos testes (SCIADV_ATENDIMENTO_TESTE=sim) a espera encolhe: a meta de resposta conta em
// segundos em vez de minutos e a avaliação sai logo depois de resolver, em vez de 2 horas depois.
// Em produção a variável não existe e os prazos são os de verdade.
const TESTE = () => process.env.SCIADV_ATENDIMENTO_TESTE === 'sim';
const UNIDADE_META = () => (TESTE() ? 'secs' : 'mins');
const ESPERA_AVALIACAO = () => (TESTE() ? '2 seconds' : '2 hours');

const PADRAO: ConfigAtendimento = {
  dias_semana: [1, 2, 3, 4, 5], hora_inicio: '09:00', hora_fim: '18:00', fora_horario_texto: null, fora_horario_ativo: false,
  meta_resposta_min: 60, triagem_ia: false, distribuicao: 'manual', retomada_dias: [2, 7, 30], avaliacao_ativa: false,
};

export const horarioDe = (cfg: ConfigAtendimento): HorarioAtendimento => ({
  diasSemana: cfg.dias_semana, horaInicio: cfg.hora_inicio.slice(0, 5), horaFim: cfg.hora_fim.slice(0, 5),
});

/** A configuração do escritório, com os padrões quando ninguém mexeu ainda. */
export async function configAtendimento(c: pg.PoolClient, escritorioId: string): Promise<ConfigAtendimento> {
  const r = (await c.query<ConfigAtendimento>(
    `select dias_semana, hora_inicio::text hora_inicio, hora_fim::text hora_fim, fora_horario_texto, fora_horario_ativo,
            meta_resposta_min, triagem_ia, distribuicao, retomada_dias, avaliacao_ativa
       from app.config_atendimento where escritorio_id = $1`, [escritorioId])).rows[0];
  return r ?? PADRAO;
}

/** Quem pode receber lead agora: quem está no rodízio, não está fora e com quantas conversas abertas. */
export async function candidatos(c: pg.PoolClient, escritorioId: string): Promise<Candidato[]> {
  return (await c.query<Candidato>(
    `select u.id, u.nome, u.areas::text[] areas,
            exists (select 1 from app.ausencias a where a.usuario_id = u.id and a.cancelada_em is null
                      and current_date between a.inicio and a.fim) ausente,
            (select count(*)::int from app.conversas cv where cv.atendente_id = u.id and cv.estado <> 'resolvida') abertos
       from app.usuarios u
      where u.escritorio_id = $1 and u.ativo and u.recebe_leads and not coalesce(u.externo, false)
      order by u.nome`, [escritorioId])).rows;
}

/**
 * Atendimento e captação (backlog 301 a 320): o que roda sozinho na caixa de atendimento. A
 * triagem, a resposta fora do horário, o aviso de demora, a retomada do lead parado, a proposta
 * que vence e o pedido de avaliação ficam todos aqui, numa rotina só, para a ordem ser previsível.
 */
@Injectable()
export class AtendimentoService {
  private readonly log = new Logger('Atendimento');

  constructor(private readonly banco: BancoService, private readonly ia: IaService, private readonly rel: RelacionamentoService) {}

  /** A rotina do vigia: devolve quantas coisas fez, para o histórico das rotinas. */
  async atenderPendentes(): Promise<number> {
    let n = 0;
    n += await this.responderForaHorario();
    n += await this.triarPendentes();
    n += await this.distribuirPendentes();
    n += await this.avisarDemora();
    n += await this.retomarLeads();
    n += await this.vencerPropostas();
    n += await this.pedirAvaliacoes();
    return n;
  }

  // --- 306: resposta fora do horário ------------------------------------------------------------

  /**
   * Quem escreveu fora do horário recebe, uma vez por conversa, o aviso de quando o escritório
   * responde. Só com a opção ligada e só se ninguém do escritório já tiver respondido.
   */
  private async responderForaHorario(): Promise<number> {
    const pend = await this.banco.comoSistema(async (c) => (await c.query<{
      escritorio_id: string; conversa_id: string; pessoa_id: string; escritorio: string; fuso: string; entrada: string;
    }>(
      `select cv.escritorio_id, cv.id conversa_id, cv.pessoa_id, e.nome escritorio, e.fuso_horario fuso, cv.ultima_entrada_em::text entrada
         from app.conversas cv
         join app.escritorios e on e.id = cv.escritorio_id
         join app.config_atendimento cfg on cfg.escritorio_id = cv.escritorio_id and cfg.fora_horario_ativo
        where cv.canal = 'whatsapp' and cv.primeira_resposta_em is null and cv.ultima_saida_em is null
          and cv.ultima_entrada_em > now() - interval '12 hours'
        limit 50`)).rows);
    let n = 0;
    for (const p of pend) {
      const cfg = await this.banco.comoSistema((c) => configAtendimento(c, p.escritorio_id));
      if (dentroDoHorario(horarioDe(cfg), new Date(p.entrada), p.fuso)) continue;
      const endereco = await this.rel.enderecoPublico(p.escritorio_id);
      const link = await this.banco.comoSistema(async (c) => (await c.query<{ s: string | null }>(
        `select pagina_publica->>'slug' s from app.escritorios where id = $1`, [p.escritorio_id])).rows[0]?.s);
      const texto = textoForaHorario(horarioDe(cfg), new Date(p.entrada), p.fuso, {
        escritorio: p.escritorio, proprio: cfg.fora_horario_texto, linkAgenda: link ? `${endereco}/e/${link}` : null,
      });
      const r = await this.rel.enviar(p.escritorio_id, {
        pessoaId: p.pessoa_id, autorId: null, titulo: 'Atendimento', texto, canais: ['whatsapp'], conversaId: p.conversa_id,
      });
      if (r.some((x) => x.canal === 'whatsapp' && x.ok)) n++;
      else {
        // Não dá para enviar (sem WhatsApp configurado): marca para não tentar a cada rodada.
        await this.banco.comoSistema((c) => c.query(
          `update app.conversas set ultima_saida_em = now() where id = $1`, [p.conversa_id]));
      }
    }
    return n;
  }

  // --- 304: triagem do lead pela IA -------------------------------------------------------------

  /**
   * A primeira mensagem de um lead vira área, urgência, comarca e "é caso do escritório?", para
   * ninguém gastar um advogado lendo o que não é da casa. A resposta da IA é sugestão: fica na
   * conversa, com a marca de que foi a IA, e quem atende confirma ou troca.
   */
  async triarPendentes(): Promise<number> {
    const pend = await this.banco.comoSistema(async (c) => (await c.query<{
      escritorio_id: string; id: string; pessoa: string; texto: string;
    }>(
      `select cv.escritorio_id, cv.id, pe.nome pessoa,
              string_agg(m.texto, E'\n' order by m.criado_em) filter (where m.direcao = 'entrada') texto
         from app.conversas cv
         join app.pessoas pe on pe.id = cv.pessoa_id
         join app.config_atendimento cfg on cfg.escritorio_id = cv.escritorio_id and cfg.triagem_ia
         join app.config_ia ia on ia.escritorio_id = cv.escritorio_id and ia.ativo
         join app.mensagens_cliente m on m.conversa_id = cv.id
        where cv.triagem is null and not pe.eh_cliente and cv.criado_em > now() - interval '7 days'
        group by 1, 2, 3 having count(*) filter (where m.direcao = 'entrada') > 0
        limit 10`)).rows);
    let n = 0;
    for (const p of pend) {
      let triagem: Record<string, unknown>;
      try {
        const resposta = await this.ia.perguntar(p.escritorio_id,
          ['Você é o atendimento de um escritório de advocacia brasileiro. Leia a mensagem de quem procurou o escritório e devolva só um JSON,',
            'sem texto em volta, com as chaves: area (civel, trabalhista, previdenciario, tributario, criminal, familia, consumidor, administrativo, empresarial ou outra),',
            'urgencia (alta, media ou baixa), comarca (a cidade citada, ou null), juridico (true se é uma questão jurídica, false se é propaganda, engano ou conversa fiada)',
            'e resumo (uma frase de até 200 caracteres com o que a pessoa quer).',
            'Não invente nada que não esteja na mensagem. Em dúvida, use null.'].join(' '),
          `Mensagem de ${p.pessoa}:\n\n${p.texto.slice(0, 4000)}`, 'low', 400, { recurso: 'triagem_atendimento' });
        const bruto = JSON.parse(resposta.replace(/^[^{]*/, '').replace(/[^}]*$/, '') || '{}') as Record<string, unknown>;
        triagem = {
          area: typeof bruto.area === 'string' ? bruto.area : null,
          urgencia: ['alta', 'media', 'baixa'].includes(String(bruto.urgencia)) ? bruto.urgencia : null,
          comarca: typeof bruto.comarca === 'string' ? bruto.comarca.slice(0, 120) : null,
          juridico: bruto.juridico === false ? false : true,
          resumo: typeof bruto.resumo === 'string' ? bruto.resumo.slice(0, 300) : null,
          por: 'ia',
          em: new Date().toISOString(),
        };
      } catch (e) {
        this.log.warn(`Triagem da conversa ${p.id} falhou: ${(e as Error).message}`);
        triagem = { por: 'ia', em: new Date().toISOString(), erro: (e as Error).message.slice(0, 300) };
      }
      const gravou = await this.banco.comoSistema(async (c) => {
        // `and triagem is null` na gravação, e não só na escolha.
        //
        // Entre escolher a conversa e gravar o resultado existe a chamada à IA, que leva segundos.
        // Nesse intervalo alguém da equipe pode abrir a conversa e conferir a triagem — e a
        // gravação sem condição apagava isso, trocando o que a pessoa decidiu por "por: ia". Quem
        // conferiu não era avisado e não tinha como saber. A IA só preenche o que ninguém preencheu.
        const r = await c.query('update app.conversas set triagem = $2 where id = $1 and triagem is null', [p.id, triagem]);
        if (!r.rowCount) return false;
        // A área sugerida entra na oportunidade quando ela ainda não tem área.
        if (typeof triagem.area === 'string') {
          await c.query(
            `update app.oportunidades set area = $2::app.area_direito
              where id = (select oportunidade_id from app.conversas where id = $1) and area is null
                and $2 in (select unnest(enum_range(null::app.area_direito))::text)`, [p.id, triagem.area]);
        }
        return true;
      });
      if (!gravou) {
        this.log.log(`Triagem da conversa ${p.id} descartada: alguém da equipe conferiu primeiro.`);
        continue;
      }
      n++;
    }
    return n;
  }

  // --- 310: distribuição dos leads --------------------------------------------------------------

  /** Conversa de lead sem atendente ganha um, pelo rodízio, quando o escritório pediu isso. */
  private async distribuirPendentes(): Promise<number> {
    return this.banco.comoSistema(async (c) => {
      const pend = (await c.query<{ escritorio_id: string; id: string; area: string | null; distribuicao: string }>(
        `select cv.escritorio_id, cv.id, coalesce(o.area::text, cv.triagem->>'area') area, cfg.distribuicao
           from app.conversas cv
           join app.config_atendimento cfg on cfg.escritorio_id = cv.escritorio_id and cfg.distribuicao <> 'manual'
           left join app.oportunidades o on o.id = cv.oportunidade_id
          where cv.atendente_id is null and cv.estado <> 'resolvida' limit 50`)).rows;
      let n = 0;
      for (const p of pend) {
        const area = p.distribuicao === 'area' ? p.area : null;
        const chave = area ?? '-';
        const lista = await candidatos(c, p.escritorio_id);
        const ultimo = (await c.query<{ ultimo_id: string | null }>(
          'select ultimo_id from app.distribuicao_leads where escritorio_id = $1 and area = $2', [p.escritorio_id, chave])).rows[0]?.ultimo_id ?? null;
        const escolhido = escolherAtendente(lista, { area, ultimoId: ultimo });
        if (!escolhido) continue;
        await c.query('update app.conversas set atendente_id = $2 where id = $1', [p.id, escolhido.id]);
        await c.query(
          `insert into app.distribuicao_leads (escritorio_id, area, ultimo_id) values ($1, $2, $3)
           on conflict (escritorio_id, area) do update set ultimo_id = $3, atualizado_em = now()`, [p.escritorio_id, chave, escolhido.id]);
        await this.rel.alertar(c, p.escritorio_id, [escolhido.id], {
          tipo: 'lead_distribuido', titulo: 'Novo atendimento para você',
          corpo: 'Uma conversa nova foi distribuída para você na caixa de atendimento.', chave: `lead:${p.id}`,
        });
        n++;
      }
      return n;
    });
  }

  // --- 307: aviso de demora na primeira resposta ------------------------------------------------

  /** Passou da meta sem resposta: avisa o atendente e, sem atendente, a coordenação e os sócios. */
  private async avisarDemora(): Promise<number> {
    return this.banco.comoSistema(async (c) => {
      const pend = (await c.query<{ escritorio_id: string; id: string; pessoa: string; minutos: number; atendente_id: string | null; meta: number }>(
        `select cv.escritorio_id, cv.id, pe.nome pessoa, (extract(epoch from now() - cv.primeira_em) / 60)::int minutos,
                cv.atendente_id, cfg.meta_resposta_min meta
           from app.conversas cv
           join app.pessoas pe on pe.id = cv.pessoa_id
           join app.config_atendimento cfg on cfg.escritorio_id = cv.escritorio_id
          where cv.primeira_resposta_em is null and cv.primeira_em is not null and not cv.resposta_atrasada
            and cv.primeira_em < now() - make_interval(${UNIDADE_META()} => cfg.meta_resposta_min)
          limit 50`)).rows;
      let n = 0;
      for (const p of pend) {
        const quem = p.atendente_id
          ? [p.atendente_id]
          : (await c.query<{ id: string }>(
            `select id from app.usuarios where escritorio_id = $1 and ativo and papel in ('socio_admin', 'coordenador')`, [p.escritorio_id])).rows.map((x) => x.id);
        await this.rel.alertar(c, p.escritorio_id, quem, {
          tipo: 'atendimento_demora', nivel: 'alto',
          titulo: `Sem resposta há ${p.minutos} min: ${p.pessoa}`,
          corpo: `A meta do escritório é responder em ${p.meta} minutos.`, chave: `demora:${p.id}`,
        });
        await c.query('update app.conversas set resposta_atrasada = true where id = $1', [p.id]);
        n++;
      }
      return n;
    });
  }

  // --- 314: retomada do lead parado -------------------------------------------------------------

  /** Lead que parou de responder volta para a fila de quem cuida dele, nos degraus da régua. */
  async retomarLeads(): Promise<number> {
    return this.banco.comoSistema(async (c) => {
      // Primeiro agenda a retomada de quem ainda não tem data. Vale para o lead que veio do
      // WhatsApp e para o que alguém cadastrou à mão: o que conta é a última mexida nele.
      await c.query(
        `update app.oportunidades o
            set proxima_retomada = (greatest(o.atualizado_em, o.criado_em,
                  coalesce((select max(cv.ultima_entrada_em) from app.conversas cv where cv.oportunidade_id = o.id), o.criado_em))
                + make_interval(days => cfg.retomada_dias[1]))::date
           from app.config_atendimento cfg
          where cfg.escritorio_id = o.escritorio_id and cfg.retomada_dias[1] is not null
            and o.etapa in ('lead', 'proposta') and o.proxima_retomada is null and o.retomadas = 0`);
      const pend = (await c.query<{ escritorio_id: string; id: string; titulo: string; pessoa: string; responsavel_id: string | null; retomadas: number; regua: number[]; ultimo: string }>(
        `select o.escritorio_id, o.id, o.titulo, pe.nome pessoa, o.responsavel_id, o.retomadas, cfg.retomada_dias regua,
                greatest(o.atualizado_em, o.criado_em)::text ultimo
           from app.oportunidades o
           join app.pessoas pe on pe.id = o.pessoa_id
           join app.config_atendimento cfg on cfg.escritorio_id = o.escritorio_id
          where o.etapa in ('lead', 'proposta') and o.proxima_retomada <= current_date limit 50`)).rows;
      let n = 0;
      for (const p of pend) {
        const quem = p.responsavel_id
          ? [p.responsavel_id]
          : (await c.query<{ id: string }>(`select id from app.usuarios where escritorio_id = $1 and ativo and papel = 'socio_admin'`, [p.escritorio_id])).rows.map((x) => x.id);
        const retomadas = p.retomadas + 1;
        const proxima = proximaRetomada(p.regua, retomadas, new Date().toISOString());
        await c.query('update app.oportunidades set retomadas = $2, proxima_retomada = $3 where id = $1', [p.id, retomadas, proxima]);
        await this.rel.alertar(c, p.escritorio_id, quem, {
          tipo: 'lead_retomar', titulo: `Retomar: ${p.pessoa}`,
          corpo: `${p.titulo} — ${retomadas}ª tentativa.${proxima ? '' : ' Última da régua: depois desta, decida se encerra.'}`,
          chave: `retomar:${p.id}:${retomadas}`,
        });
        n++;
      }
      return n;
    });
  }

  // --- 313: proposta que venceu ------------------------------------------------------------------

  private async vencerPropostas(): Promise<number> {
    return this.banco.comoSistema(async (c) => {
      const r = await c.query<{ id: string; escritorio_id: string; titulo: string; criado_por: string }>(
        `update app.propostas p set estado = 'vencida'
          where p.estado = 'enviada' and p.validade < current_date
          returning p.id, p.escritorio_id, (select titulo from app.oportunidades o where o.id = p.oportunidade_id) titulo, p.criado_por`);
      for (const p of r.rows) {
        await this.rel.alertar(c, p.escritorio_id, [p.criado_por], {
          tipo: 'proposta_vencida', titulo: `Proposta vencida: ${p.titulo}`,
          corpo: 'A validade passou sem resposta. Vale ligar antes de dar o lead por perdido.', chave: `proposta:${p.id}:vencida`,
        });
      }
      return r.rowCount ?? 0;
    });
  }

  // --- 315: avaliação do primeiro atendimento ----------------------------------------------------

  /** Conversa resolvida há mais de 2 horas pede a nota, uma vez só, por WhatsApp. */
  private async pedirAvaliacoes(): Promise<number> {
    const pend = await this.banco.comoSistema(async (c) => (await c.query<{
      escritorio_id: string; id: string; pessoa_id: string; atendente_id: string | null;
    }>(
      `select cv.escritorio_id, cv.id, cv.pessoa_id, cv.atendente_id
         from app.conversas cv
         join app.config_atendimento cfg on cfg.escritorio_id = cv.escritorio_id and cfg.avaliacao_ativa
        where cv.estado = 'resolvida' and cv.resolvida_em between now() - interval '2 days' and now() - interval '${ESPERA_AVALIACAO()}'
          and not exists (select 1 from app.avaliacoes_atendimento a where a.conversa_id = cv.id)
        limit 20`)).rows);
    let n = 0;
    for (const p of pend) {
      const token = novoToken();
      const endereco = await this.rel.enderecoPublico(p.escritorio_id);
      await this.banco.comoSistema((c) => c.query(
        `insert into app.avaliacoes_atendimento (escritorio_id, conversa_id, pessoa_id, atendente_id, token_hash)
         values ($1, $2, $3, $4, $5) on conflict do nothing`, [p.escritorio_id, p.id, p.pessoa_id, p.atendente_id, hashToken(token)]));
      await this.rel.enviar(p.escritorio_id, {
        pessoaId: p.pessoa_id, autorId: null, titulo: 'Como foi o atendimento?', conversaId: p.id,
        // /nota é a nota do atendimento; /avaliar é a pesquisa de satisfação do caso (item 185).
        texto: `Como foi o nosso atendimento? É uma pergunta rápida, de 1 a 5: ${endereco}/nota/${token}`,
        canais: ['whatsapp'],
      }).catch(() => undefined);
      n++;
    }
    return n;
  }

  // --- 312: score do caso -------------------------------------------------------------------------

  /** Calcula e guarda o score do lead a partir do histórico da área no próprio escritório. */
  async calcularScore(c: pg.PoolClient, escritorioId: string, oportunidadeId: string): Promise<{ nota: number; confianca: string; pontos: unknown[] } | null> {
    const o = (await c.query<{ area: string | null; valor: string | null }>(
      'select area::text, valor_estimado::text valor from app.oportunidades where id = $1 and escritorio_id = $2', [oportunidadeId, escritorioId])).rows[0];
    if (!o) return null;
    const h = (await c.query<{ casos: number; exitos: number; honorario: string | null; meses: string | null }>(
      `select count(*)::int casos,
              count(*) filter (where p.resultado in ('procedente', 'parcialmente_procedente', 'acordo'))::int exitos,
              nullif(avg((select coalesce(sum(l.valor_pago), 0) from app.lancamentos l
                           where l.processo_id = p.id and l.natureza = 'receita' and l.pago_em is not null)), 0) honorario,
              avg(p.encerrado_em - p.criado_em::date) / 30.44 meses
         from app.processos p
        where p.escritorio_id = $1 and p.encerrado_em is not null and ($2::text is null or p.area::text = $2)`,
      [escritorioId, o.area])).rows[0]!;
    const score = scoreDoCaso({
      casos: h.casos, exitos: h.exitos,
      honorarioMedio: h.honorario ? Number(h.honorario) : null,
      mesesMedios: h.meses ? Number(h.meses) : null,
    }, { valorEstimado: o.valor ? Number(o.valor) : null });
    await c.query('update app.oportunidades set score = $2, score_detalhe = $3 where id = $1',
      [oportunidadeId, score.nota, { confianca: score.confianca, pontos: score.pontos, em: new Date().toISOString() }]);
    return score;
  }
}
