import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { calcularPrazo } from '@sciadv/prazos';
import { BancoService } from '../banco/banco.service.js';
import { CalendarioService } from '../calendario/calendario.service.js';
import { cnjValido, htmlParaTexto } from './texto.js';

// API pública do DJEN (Comunica PJe, CNJ). Limite observado: 20 consultas por minuto.
const URL_DJEN = process.env.SCIADV_DJEN_URL ?? 'https://comunicaapi.pje.jus.br/api/v1/comunicacao';
const POR_PAGINA = 100;
const MAX_PAGINAS = 10;
const PAUSA_MS = Number(process.env.SCIADV_DJEN_PAUSA_MS ?? 3500);
const DIAS_PARA_TRAS = 7;
// A busca começa de onde a última busca bem-sucedida parou, com 2 dias de folga, e nunca olha
// menos que os últimos 7 dias nem mais que 60. Uma OAB ou um nome recém-cadastrado olha 30 dias:
// uma intimação de 10 dias atrás com prazo de 15 dias úteis ainda está correndo.
const DIAS_PRIMEIRA_BUSCA = 30;
const DIAS_NO_MAXIMO = 60;
const INTERVALO_AUTOMATICO_H = 6;
const FALHAS_PARA_AVISAR = 3;
// 429 no meio da paginação: espera e pede a mesma página de novo, até duas vezes.
const TENTATIVAS_429 = 2;
const PAUSA_429_MS = Number(process.env.SCIADV_DJEN_PAUSA_429_MS ?? 20_000);
// Depois de uma falha, a busca volta logo, e não 6 horas depois: 30 min, 1 h, 1 h 30... até as 6 h.
const MINUTOS_ENTRE_TENTATIVAS = 30;

export interface ItemDjen {
  id: number;
  data_disponibilizacao: string;
  siglaTribunal?: string;
  tipoComunicacao?: string;
  nomeOrgao?: string;
  numero_processo?: string;
  texto?: string;
  link?: string;
  hash?: string;
  destinatarioadvogados?: { advogado?: { numero_oab?: string | number; uf_oab?: string; nome?: string }; numero_oab?: string; uf_oab?: string }[];
  destinatarios?: { nome?: string; polo?: string }[];
  /** O Diário marca assim a publicação que o tribunal cancelou depois de publicar. */
  ativo?: boolean;
  data_cancelamento?: string | null;
  motivo_cancelamento?: string | null;
}

/**
 * Publicação cancelada pelo tribunal: não pode virar intimação nem prazo. O Diário manda o campo
 * `ativo` (falso quando cancelada) e a data e o motivo do cancelamento; basta um deles.
 */
export function publicacaoCancelada(item: ItemDjen): boolean {
  return item.ativo === false || !!item.data_cancelamento || !!item.motivo_cancelamento;
}

export interface ResultadoCaptura { recebidas: number; novas: number; mensagem: string }

/** O que está sendo monitorado: uma OAB ou um nome (advogado ou parte/sociedade). */
interface Alvo {
  tipo: 'oab' | 'nome';
  id: string;
  escritorio_id: string;
  usuario_id: string | null;
  rotulo: string;                 // "123456/MG" ou "Fulano de Tal"
  parametros: Record<string, string>;
  de: string;
  ate: string;
}

/**
 * Primeiro dia da busca, em SQL ($2 = dias da janela fixa, $3 = começar da última busca boa).
 * Com $3, vale o mais antigo entre "hoje menos 7" e "dois dias antes da última busca boa" (ou
 * "hoje menos 30" se nunca houve), limitado a 60 dias. Sem $3 (carteira pela OAB), a janela fixa.
 */
const JANELA = (t: string) => `(case when $3::boolean then greatest(
    (now() at time zone e.fuso_horario)::date - ${DIAS_NO_MAXIMO},
    least((now() at time zone e.fuso_horario)::date - $2::int,
          coalesce((${t}.ultima_captura_ok_em at time zone e.fuso_horario)::date - 2, (now() at time zone e.fuso_horario)::date - ${DIAS_PRIMEIRA_BUSCA})))
  else (now() at time zone e.fuso_horario)::date - $2::int end)::text`;

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const br = (d: string) => d.split('-').reverse().join('/');
const somarDia = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * Captura de publicações do DJEN (PRD, seção 3, camada 1), por OAB ou por nome.
 * Guarda o bruto em ingest.capturas_brutas, deduplica em ingest.publicacoes e cria a intimação do
 * escritório. Por OAB, a intimação entra pendente. Por nome, entra pendente só se o processo já
 * é da carteira ou se aparece uma OAB do escritório; senão, "verificar" (possível homônimo).
 */
@Injectable()
export class CapturaService {
  private readonly log = new Logger('Captura DJEN');
  private emAndamento = new Set<string>();

  constructor(
    private readonly banco: BancoService,
    private readonly calendario: CalendarioService,
  ) {}

  /** Consulta paginada ao DJEN. */
  async buscarDjen(parametros: Record<string, string>, de: string, ate: string, maxPaginas = MAX_PAGINAS): Promise<ItemDjen[]> {
    return (await this.buscarDjenPaginas(parametros, de, ate, maxPaginas)).itens;
  }

  /**
   * Consulta paginada ao DJEN, dizendo se ficou faltando página.
   *
   * O DJEN aceita cerca de 20 consultas por minuto. Um 429 no meio da paginação jogava fora as
   * páginas já lidas e a busca inteira só voltava horas depois; agora a página é pedida de novo depois
   * de uma espera, até duas vezes. E quem tem mais publicações do que cabem nas páginas lidas recebe
   * `incompleto`, em vez de perder o resto em silêncio.
   */
  async buscarDjenPaginas(parametros: Record<string, string>, de: string, ate: string, maxPaginas = MAX_PAGINAS):
  Promise<{ itens: ItemDjen[]; incompleto: boolean }> {
    const itens: ItemDjen[] = [];
    for (let pagina = 1; pagina <= maxPaginas; pagina++) {
      if (pagina > 1) await esperar(PAUSA_MS);
      const url = `${URL_DJEN}?${new URLSearchParams({
        ...parametros, dataDisponibilizacaoInicio: de, dataDisponibilizacaoFim: ate,
        itensPorPagina: String(POR_PAGINA), pagina: String(pagina),
      })}`;
      let resp = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
      for (let tentativa = 1; resp.status === 429 && tentativa <= TENTATIVAS_429; tentativa++) {
        await esperar(PAUSA_429_MS * tentativa);
        resp = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
      }
      if (resp.status === 429) throw new Error('O DJEN pediu para aguardar (limite de consultas). Tente de novo em 1 minuto.');
      if (!resp.ok) throw new Error(`O DJEN respondeu ${resp.status}.`);
      const json = (await resp.json()) as { items?: ItemDjen[] };
      const lote = json.items ?? [];
      itens.push(...lote);
      if (lote.length < POR_PAGINA) return { itens, incompleto: false };
    }
    return { itens, incompleto: true };
  }

  /**
   * As publicações do período inteiro. Se não couberem nas páginas, busca dia a dia: um escritório
   * grande com a OAB do sócio passa de mil publicações numa semana, e o que sobrava ficava de fora.
   */
  private async buscarPeriodo(parametros: Record<string, string>, de: string, ate: string): Promise<{ itens: ItemDjen[]; aviso: string | null }> {
    const primeira = await this.buscarDjenPaginas(parametros, de, ate);
    if (!primeira.incompleto || de === ate) {
      return { itens: primeira.itens, aviso: primeira.incompleto ? `Mais de ${POR_PAGINA * MAX_PAGINAS} publicações num só dia: confira o DJEN.` : null };
    }
    const vistos = new Map<number, ItemDjen>();
    let diaCheio: string | null = null;
    for (let dia = de; dia <= ate; dia = somarDia(dia)) {
      await esperar(PAUSA_MS);
      const r = await this.buscarDjenPaginas(parametros, dia, dia);
      for (const i of r.itens) vistos.set(i.id, i);
      if (r.incompleto) diaCheio = dia;
    }
    return { itens: [...vistos.values()], aviso: diaCheio ? `Mais de ${POR_PAGINA * MAX_PAGINAS} publicações em ${br(diaCheio)}: confira o DJEN.` : null };
  }

  private async alvoOab(oabId: string, dias = DIAS_PARA_TRAS, desdeUltima = true): Promise<Alvo | null> {
    const o = await this.banco.comoSistema(async (c) => (await c.query<{
      id: string; escritorio_id: string; numero: string; uf: string; usuario_id: string | null; de: string; ate: string;
    }>(
      `select o.id, o.escritorio_id, o.numero, o.uf, o.usuario_id,
              ${JANELA('o')} de, (now() at time zone e.fuso_horario)::date::text ate
         from app.oabs o join app.escritorios e on e.id = o.escritorio_id where o.id = $1`, [oabId, dias, desdeUltima])).rows[0]);
    return o ? { tipo: 'oab', id: o.id, escritorio_id: o.escritorio_id, usuario_id: o.usuario_id, rotulo: `${o.numero}/${o.uf}`,
      parametros: { numeroOab: o.numero, ufOab: o.uf }, de: o.de, ate: o.ate } : null;
  }

  private async alvoNome(nomeId: string): Promise<Alvo | null> {
    const n = await this.banco.comoSistema(async (c) => (await c.query<{
      id: string; escritorio_id: string; tipo: string; nome: string; de: string; ate: string;
    }>(
      `select n.id, n.escritorio_id, n.tipo, n.nome,
              ${JANELA('n')} de, (now() at time zone e.fuso_horario)::date::text ate
         from app.nomes_monitorados n join app.escritorios e on e.id = n.escritorio_id where n.id = $1`, [nomeId, DIAS_PARA_TRAS, true])).rows[0]);
    return n ? { tipo: 'nome', id: n.id, escritorio_id: n.escritorio_id, usuario_id: null, rotulo: n.nome,
      parametros: n.tipo === 'advogado' ? { nomeAdvogado: n.nome } : { nomeParte: n.nome }, de: n.de, ate: n.ate } : null;
  }

  async capturarOab(oabId: string): Promise<ResultadoCaptura> {
    return this.capturar(`oab:${oabId}`, () => this.alvoOab(oabId));
  }

  async capturarNome(nomeId: string): Promise<ResultadoCaptura> {
    return this.capturar(`nome:${nomeId}`, () => this.alvoNome(nomeId));
  }

  private async capturar(chave: string, carregar: () => Promise<Alvo | null>): Promise<ResultadoCaptura> {
    if (this.emAndamento.has(chave)) return { recebidas: 0, novas: 0, mensagem: 'Já há uma busca em andamento para este item.' };
    this.emAndamento.add(chave);
    try {
      const alvo = await carregar();
      if (!alvo) return { recebidas: 0, novas: 0, mensagem: 'Item monitorado não encontrado.' };
      const tabela = alvo.tipo === 'oab' ? 'app.oabs' : 'app.nomes_monitorados';

      let itens: ItemDjen[];
      let aviso: string | null;
      try {
        ({ itens, aviso } = await this.buscarPeriodo(alvo.parametros, alvo.de, alvo.ate));
      } catch (erro) {
        const mensagem = `Falha ao consultar o DJEN: ${(erro as Error).message}`;
        await this.banco.comoSistema(async (c) => {
          const r = await c.query<{ falhas_seguidas: number }>(
            `update ${tabela} set ultima_captura_em = now(), ultima_captura_resultado = $2, falhas_seguidas = falhas_seguidas + 1
              where id = $1 returning falhas_seguidas`, [alvo.id, mensagem]);
          if (r.rows[0]?.falhas_seguidas === FALHAS_PARA_AVISAR) await this.avisarFalha(c, alvo, mensagem);
        });
        return { recebidas: 0, novas: 0, mensagem };
      }

      const novas = await this.banco.comoSistema((c) => this.gravar(c, alvo, itens));
      const mensagem = itens.length === 0
        ? `Nenhuma publicação para ${alvo.rotulo} entre ${br(alvo.de)} e ${br(alvo.ate)}.`
        : `${itens.length} publicação(ões) de ${br(alvo.de)} a ${br(alvo.ate)}; ${novas} nova(s) na Central de Intimações.${aviso ? ` ${aviso}` : ''}`;
      await this.banco.comoSistema((c) => c.query(
        `update ${tabela} set ultima_captura_em = now(), ultima_captura_ok_em = now(), ultima_captura_resultado = $2, falhas_seguidas = 0 where id = $1`, [alvo.id, mensagem]));
      if (novas) this.log.log(`${alvo.rotulo}: ${novas} nova(s)`);
      return { recebidas: itens.length, novas, mensagem };
    } finally {
      this.emAndamento.delete(chave);
    }
  }

  /** Captura falhando seguidamente: avisa sócio e coordenação (um alerta por sequência de falhas). */
  private async avisarFalha(c: pg.PoolClient, alvo: Alvo, mensagem: string) {
    const gestores = await c.query<{ id: string }>(
      `select id from app.usuarios where escritorio_id = $1 and ativo and papel in ('socio_admin', 'coordenador')`, [alvo.escritorio_id]);
    for (const g of gestores.rows) {
      await c.query(
        `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
         values ($1, $2, 'alto', 'captura_falhando', $3, $4, $5)
         on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
        [alvo.escritorio_id, g.id, `Captura do DJEN falhando: ${alvo.rotulo}`,
          `As últimas ${FALHAS_PARA_AVISAR} buscas falharam (${mensagem}). Publicações podem estar chegando sem aparecer na Central de Intimações: confira o DJEN manualmente até normalizar.`,
          `captura_falhando:${alvo.id}:${new Date().toISOString().slice(0, 10)}`]);
    }
  }

  private async gravar(c: pg.PoolClient, alvo: Alvo, itens: ItemDjen[]): Promise<number> {
    const tribunais = new Map<string, number | null>();
    const minhasOabs = new Set((await c.query<{ chave: string }>(
      `select numero || '/' || uf chave from app.oabs where escritorio_id = $1`, [alvo.escritorio_id])).rows.map((r) => r.chave));
    let novas = 0;
    for (const item of itens) {
      if (publicacaoCancelada(item)) {
        this.log.log(`Publicação ${item.id} (${item.numero_processo ?? 'sem número'}) foi cancelada pelo tribunal: ignorada.`);
        continue;
      }
      await c.query(
        `insert into ingest.capturas_brutas (fonte, provedor, id_externo, payload, status, processado_em)
         values ('djen', 'cnj-comunica', $1, $2, 'processada', now()) on conflict (provedor, id_externo) do nothing`,
        [String(item.id), JSON.stringify(item)]);

      const sigla = item.siglaTribunal ?? '';
      if (!tribunais.has(sigla)) {
        tribunais.set(sigla, (await c.query<{ id: number }>('select id from ref.tribunais where sigla = $1', [sigla])).rows[0]?.id ?? null);
      }
      const tribunalId = tribunais.get(sigla) ?? null;
      const numero = cnjValido(item.numero_processo);
      const teor = htmlParaTexto(item.texto ?? '') || '(sem texto)';
      const disp = item.data_disponibilizacao.slice(0, 10);
      const eventos = await this.calendario.eventos(c, disp, tribunalId, null, null, alvo.escritorio_id);
      const publicacao = calcularPrazo({ dataDisponibilizacao: disp, quantidade: 1, unidade: 'dias_uteis', eventos }).dataPublicacao;
      const oabs = (item.destinatarioadvogados ?? [])
        .map((d) => {
          const n = d.advogado?.numero_oab ?? d.numero_oab;
          const u = d.advogado?.uf_oab ?? d.uf_oab;
          return n && u ? `${n}/${u}` : null;
        })
        .filter((x): x is string => !!x);
      const hash = createHash('sha256').update(`${numero ?? item.numero_processo ?? ''}|${disp}|${teor.replace(/\s+/g, ' ').toLowerCase()}`).digest('hex');
      const fonte = JSON.stringify([{ provedor: 'cnj-comunica', id_externo: String(item.id), link: item.link ?? null }]);

      const pub = await c.query<{ id: string }>(
        `insert into ingest.publicacoes (hash_dedup, numero_cnj, tribunal_id, orgao, tipo_comunicacao,
                                         data_disponibilizacao, data_publicacao, teor, oabs_citadas, nomes_citados, fontes)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         on conflict (hash_dedup) do update
           set fontes = case when ingest.publicacoes.fontes @> excluded.fontes then ingest.publicacoes.fontes
                             else ingest.publicacoes.fontes || excluded.fontes end
         returning id`,
        [hash, numero, tribunalId, item.nomeOrgao ?? null, item.tipoComunicacao ?? null, disp, publicacao, teor,
          oabs, (item.destinatarios ?? []).map((d) => d.nome).filter(Boolean), fonte]);

      // Critério: OAB monitorada; ou, na busca por nome, processo da carteira ou OAB do escritório citada.
      const processo = numero
        ? (await c.query<{ id: string }>('select id from app.processos where escritorio_id = $1 and numero_cnj = $2', [alvo.escritorio_id, numero])).rows[0]?.id ?? null
        : null;
      const criterio = alvo.tipo === 'oab' || oabs.some((o) => minhasOabs.has(o)) ? 'oab_uf' : processo ? 'cnj_carteira' : 'incerto';
      const status = criterio === 'incerto' ? 'verificar' : 'pendente';

      const intim = await c.query(
        `insert into app.intimacoes (escritorio_id, publicacao_id, processo_id, oab_id, nome_monitorado_id, numero_cnj, orgao, tipo_comunicacao,
                                     data_disponibilizacao, data_publicacao, teor, criterio_match, status, fontes)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         on conflict (escritorio_id, publicacao_id) do nothing
         returning id`,
        [alvo.escritorio_id, pub.rows[0]!.id, processo, alvo.tipo === 'oab' ? alvo.id : null, alvo.tipo === 'nome' ? alvo.id : null,
          numero, item.nomeOrgao ?? null, item.tipoComunicacao ?? null, disp, publicacao, teor, criterio, status, fonte]);
      novas += intim.rowCount ?? 0;
    }

    if (novas > 0) {
      const destinatarios = alvo.usuario_id
        ? [alvo.usuario_id]
        : (await c.query<{ id: string }>(
            `select id from app.usuarios where escritorio_id = $1 and ativo and papel in ('socio_admin', 'coordenador')`,
            [alvo.escritorio_id])).rows.map((r) => r.id);
      for (const d of destinatarios) {
        await c.query(
          `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
           values ($1, $2, 'alto', 'nova_intimacao', $3, $4, $5)
           on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
          [alvo.escritorio_id, d, `${novas} nova(s) intimação(ões) no DJEN`,
            `Publicações para ${alvo.tipo === 'oab' ? `a OAB ${alvo.rotulo}` : `o nome "${alvo.rotulo}"`} chegaram à Central de Intimações.`,
            `nova_intimacao:${alvo.id}:${Date.now()}`]);
      }
    }
    return novas;
  }

  /**
   * Carteira pela OAB (backlog 32): publicações dos últimos 90 dias agrupadas por processo, com as
   * partes citadas, para o escritório escolher o que cadastrar. Não grava nada.
   */
  async carteiraPorOab(oabId: string, escritorioId: string) {
    const alvo = await this.alvoOab(oabId, 90, false);
    if (!alvo || alvo.escritorio_id !== escritorioId) return null;
    const itens = await this.buscarDjen(alvo.parametros, alvo.de, alvo.ate);
    const jaTem = new Set(await this.banco.comoSistema(async (c) => (await c.query<{ numero_cnj: string }>(
      'select numero_cnj from app.processos where escritorio_id = $1', [escritorioId])).rows.map((r) => r.numero_cnj)));
    const porProcesso = new Map<string, { numeroCnj: string; tribunal: string | null; orgao: string | null; publicacoes: number;
      ultima: string; partes: Set<string>; tipos: Set<string> }>();
    for (const i of itens) {
      const n = cnjValido(i.numero_processo);
      if (!n) continue;
      const p = porProcesso.get(n) ?? { numeroCnj: n, tribunal: i.siglaTribunal ?? null, orgao: i.nomeOrgao ?? null, publicacoes: 0,
        ultima: i.data_disponibilizacao.slice(0, 10), partes: new Set<string>(), tipos: new Set<string>() };
      p.publicacoes++;
      if (i.data_disponibilizacao.slice(0, 10) > p.ultima) p.ultima = i.data_disponibilizacao.slice(0, 10);
      for (const d of i.destinatarios ?? []) if (d.nome) p.partes.add(d.nome.trim());
      if (i.tipoComunicacao) p.tipos.add(i.tipoComunicacao);
      porProcesso.set(n, p);
    }
    return {
      oab: alvo.rotulo, de: alvo.de, ate: alvo.ate, publicacoes: itens.length,
      processos: [...porProcesso.values()].sort((a, b) => b.ultima.localeCompare(a.ultima)).map((p) => ({
        numeroCnj: p.numeroCnj, tribunal: p.tribunal, orgao: p.orgao, publicacoes: p.publicacoes, ultima: p.ultima,
        partes: [...p.partes].slice(0, 8), jaCadastrado: jaTem.has(p.numeroCnj),
      })),
    };
  }

  /** Chamado pelo vigia: OABs e nomes monitorados sem busca há mais de 6 horas, um por vez. */
  async capturarPendentes(): Promise<void> {
    if (process.env.SCIADV_CAPTURA === 'desligada') return;
    const pendentes = await this.banco.comoSistema(async (c) => (await c.query<{ tipo: string; id: string }>(
      `select * from (
         select 'oab' tipo, id, ultima_captura_em, falhas_seguidas from app.oabs where monitorar
         union all
         select 'nome', id, ultima_captura_em, falhas_seguidas from app.nomes_monitorados where monitorar
       ) x
        where ultima_captura_em is null
           or ultima_captura_em < now() - make_interval(hours => $1)
           -- Depois de falhar, tenta de novo bem antes das 6 horas, espaçando a cada falha.
           or (falhas_seguidas > 0 and ultima_captura_em < now() - make_interval(mins => least($1 * 60, $2 * falhas_seguidas)))
        order by ultima_captura_em nulls first limit 6`, [INTERVALO_AUTOMATICO_H, MINUTOS_ENTRE_TENTATIVAS])).rows);
    for (const [i, p] of pendentes.entries()) {
      if (i > 0) await esperar(PAUSA_MS);
      if (p.tipo === 'oab') await this.capturarOab(p.id);
      else await this.capturarNome(p.id);
    }
  }
}
