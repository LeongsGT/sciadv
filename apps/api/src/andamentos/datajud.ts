// Cliente da API pública do DataJud (CNJ): um índice Elasticsearch por tribunal,
// api_publica_<sigla minúscula>, consultado pelo número CNJ sem pontuação.
//
// A chave é pública e divulgada pelo próprio CNJ na documentação da API, e o CNJ a troca quando
// quer ("a chave poderá ser alterada pelo CNJ a qualquer momento", diz a página). Em 27/12/2026 a
// chave que vinha no SciAdv já tinha sido trocada, e TODA consulta voltava 401: os andamentos dos
// processos pararam de atualizar sem ninguém perceber. Por isso, quando o DataJud recusa a chave,
// o SciAdv lê a chave vigente na própria página do CNJ e tenta de novo.

const URL_DATAJUD = process.env.SCIADV_DATAJUD_URL ?? 'https://api-publica.datajud.cnj.jus.br';
const URL_PAGINA_CHAVE = process.env.SCIADV_DATAJUD_PAGINA_CHAVE ?? 'https://datajud-wiki.cnj.jus.br/api-publica/acesso/';
/** Chave vigente em 27/12/2026, lida em datajud-wiki.cnj.jus.br/api-publica/acesso. */
const CHAVE_PUBLICA = 'TXpyMllLSUJIOW84aDU4bldtY2M6ZnQxaTN0WkxRcENaanQzWU9aRGw2dw==';
let chaveEmUso = process.env.SCIADV_DATAJUD_CHAVE ?? CHAVE_PUBLICA;
let ultimaRenovacao = 0;
const TENTATIVAS = 3;
const PAUSA_BASE_MS = Number(process.env.SCIADV_DATAJUD_PAUSA_MS ?? 2000);
// Medido em 27/12/2026: o DataJud levou de 8 a 16 segundos por consulta. Com o limite antigo, de
// 12 segundos, metade das consultas caía por tempo esgotado mesmo com a chave certa.
const LIMITE_MS = Number(process.env.SCIADV_DATAJUD_LIMITE_MS ?? 40_000);

/**
 * Lê a chave vigente na página do CNJ. Devolve verdadeiro se achou uma chave diferente da que está
 * em uso. No máximo uma leitura a cada 10 minutos, para não martelar a página.
 */
export async function renovarChaveDatajud(): Promise<boolean> {
  if (Date.now() - ultimaRenovacao < 10 * 60_000) return false;
  ultimaRenovacao = Date.now();
  try {
    const resp = await fetch(URL_PAGINA_CHAVE, { signal: AbortSignal.timeout(15_000) });
    if (!resp.ok) return false;
    // Sem as marcações do HTML, a página diz "Authorization: APIKey <chave>".
    const texto = (await resp.text()).replace(/<[^>]*>/g, ' ').replace(/&nbsp;|\u200b/g, ' ');
    const achada = /APIKey\s+([A-Za-z0-9+/]{20,}={0,2})/.exec(texto)?.[1];
    if (!achada || achada === chaveEmUso) return false;
    chaveEmUso = achada;
    return true;
  } catch {
    return false;
  }
}

const cabecalhos = () => ({ authorization: `APIKey ${chaveEmUso}`, 'content-type': 'application/json', accept: 'application/json' });
const CHAVE_RECUSADA = 'o DataJud recusou a chave de acesso pública (o CNJ troca essa chave de tempos em tempos, e a vigente não pôde ser lida na página do CNJ)';

export interface ItemTabelado { codigo?: number; nome?: string; descricao?: string; valor?: number }
export interface MovimentoDatajud {
  codigo?: number;
  nome?: string;
  dataHora?: string;
  complementosTabelados?: ItemTabelado[];
}
export interface ProcessoDatajud {
  numeroProcesso?: string;
  grau?: string;
  classe?: { codigo?: number; nome?: string };
  assuntos?: (ItemTabelado | ItemTabelado[])[];
  orgaoJulgador?: { codigo?: number; nome?: string };
  dataAjuizamento?: string;
  dataHoraUltimaAtualizacao?: string;
  movimentos?: MovimentoDatajud[];
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Índice do tribunal no DataJud (TJMG → api_publica_tjmg). */
export const indiceDatajud = (sigla: string) => {
  // A sigla entra no caminho da URL junto com a chave do DataJud: só letras, números e hífen (TRE-SP), para que
  // "../", "?" ou "#" vindos de um campo da tela não troquem o endereço consultado.
  const s = sigla.trim().toLowerCase();
  if (!/^[a-z0-9-]{2,12}$/.test(s)) throw new Error(`"${sigla.slice(0, 20)}" não é uma sigla de tribunal válida`);
  return `api_publica_${s}`;
};

/**
 * Busca o processo (todas as instâncias registradas: G1, G2, JE...). O servidor do CNJ
 * rejeita consultas quando a fila de busca enche (429): repete com espera crescente.
 */
export async function buscarDatajud(sigla: string, numero: string): Promise<ProcessoDatajud[]> {
  const indice = indiceDatajud(sigla);
  const corpo = JSON.stringify({ size: 10, query: { match: { numeroProcesso: numero } } });
  let ultimoErro = '';
  let renovou = false;
  for (let t = 0; t < TENTATIVAS; t++) {
    if (t > 0) await esperar(PAUSA_BASE_MS * 2 ** (t - 1));
    let resp: Response;
    try {
      resp = await fetch(`${URL_DATAJUD}/${indice}/_search`, {
        method: 'POST', headers: cabecalhos(), body: corpo, signal: AbortSignal.timeout(LIMITE_MS),
      });
    } catch (erro) {
      ultimoErro = (erro as Error).name === 'TimeoutError' ? 'o DataJud não respondeu a tempo' : 'sem conexão com o DataJud';
      continue;
    }
    if (resp.status === 401 || resp.status === 403) {
      // Chave trocada pelo CNJ: busca a vigente e tenta de novo, sem gastar uma tentativa.
      if (!renovou && await renovarChaveDatajud()) { renovou = true; t--; continue; }
      throw new Error(CHAVE_RECUSADA);
    }
    if (resp.status === 429 || resp.status >= 500) {
      ultimoErro = resp.status === 429 ? 'o DataJud está sobrecarregado no momento' : `o DataJud respondeu ${resp.status}`;
      continue;
    }
    if (resp.status === 404) throw new Error(`o DataJud não tem índice para o ${sigla}`);
    if (!resp.ok) throw new Error(`o DataJud respondeu ${resp.status}`);
    const json = (await resp.json()) as { hits?: { hits?: { _source?: ProcessoDatajud }[] } };
    return (json.hits?.hits ?? []).map((h) => h._source).filter((s): s is ProcessoDatajud => !!s);
  }
  throw new Error(`${ultimoErro}; tente de novo mais tarde`);
}

/**
 * Consulta uma amostra pública no DataJud por órgão julgador e/ou classe (backlog 435),
 * separada da carteira do próprio escritório.
 */
export async function buscarAmostraDatajud(
  sigla: string,
  o: { orgao?: string | null; classe?: string | null; limite?: number },
): Promise<ProcessoDatajud[]> {
  const indice = indiceDatajud(sigla);
  const must: Record<string, unknown>[] = [];
  if (o.orgao?.trim()) must.push({ match: { 'orgaoJulgador.nome': o.orgao.trim() } });
  if (o.classe?.trim()) must.push({ match: { 'classe.nome': o.classe.trim() } });
  if (!must.length) return [];
  const corpo = JSON.stringify({
    size: Math.min(100, Math.max(5, o.limite ?? 50)),
    query: { bool: { must } },
  });
  const consultar = async () => {
    try {
      return await fetch(`${URL_DATAJUD}/${indice}/_search`, {
        method: 'POST', headers: cabecalhos(), body: corpo, signal: AbortSignal.timeout(LIMITE_MS),
      });
    } catch (erro) {
      throw new Error((erro as Error).name === 'TimeoutError' ? 'o DataJud não respondeu a tempo' : 'sem conexão com o DataJud');
    }
  };
  let resp = await consultar();
  if (resp.status === 401 || resp.status === 403) {
    if (!(await renovarChaveDatajud())) throw new Error(CHAVE_RECUSADA);
    resp = await consultar();
    if (resp.status === 401 || resp.status === 403) throw new Error(CHAVE_RECUSADA);
  }
  if (resp.status === 404) throw new Error(`o DataJud não tem índice para o ${sigla}`);
  if (!resp.ok) throw new Error(`o DataJud respondeu ${resp.status}`);
  const json = (await resp.json()) as { hits?: { hits?: { _source?: ProcessoDatajud }[] } };
  return (json.hits?.hits ?? []).map((h) => h._source).filter((s): s is ProcessoDatajud => !!s);
}

/** Complementos tabelados em texto: "tipo de documento: Petição". */
export function complementoTexto(m: MovimentoDatajud): string | null {
  const partes = (m.complementosTabelados ?? [])
    .map((c) => [c.descricao?.replace(/_/g, ' '), c.nome].filter(Boolean).join(': '))
    .filter(Boolean);
  return partes.length ? partes.join('; ') : null;
}

// Movimentos do magistrado que decidem algo (TPU): julgamentos, decisões, liminares,
// homologações, acórdãos. Despachos de mero expediente ficam de fora.
// Códigos-raiz certos (193 Julgamento, 219/220/221 procedência total/improcedência/parcial);
// o restante é reconhecido pelo nome do movimento.
const CODIGOS_DECISAO = new Set([193, 219, 220, 221]);
const NOME_DECISAO = /senten|julg|decis|decid|liminar|tutela|acórd|acord|homolog|proced|extin|defer|conced|concess|deneg|revog|provimento|antecipa/i;
const NOME_NAO_DECISAO = /mero expediente|despacho|conclus|remessa|juntada|publica|disponibiliza|expedi|recebid|distribu/i;

export function ehDecisao(m: MovimentoDatajud): boolean {
  const nome = m.nome ?? '';
  if (NOME_NAO_DECISAO.test(nome) && !/senten|acórd/i.test(nome)) return false;
  return (m.codigo !== undefined && CODIGOS_DECISAO.has(m.codigo)) || NOME_DECISAO.test(nome);
}

/** Assuntos podem vir em lista simples ou aninhada. */
export function assuntosTexto(p: ProcessoDatajud): string | null {
  const nomes = (p.assuntos ?? []).flat().map((a) => a?.nome).filter((n): n is string => !!n);
  return nomes.length ? [...new Set(nomes)].join('; ') : null;
}

/** Datas do DataJud: ISO ou "20240315103000" (aaaammddhhmmss). */
export function dataDatajud(v?: string): string | null {
  if (!v) return null;
  const compacta = /^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?$/.exec(v);
  if (compacta) {
    const [, a, m, d, h = '00', mi = '00', s = '00'] = compacta;
    return dataExiste(a!, m!, d!) && Number(h) < 24 && Number(mi) < 60 && Number(s) < 60 ? `${a}-${m}-${d}T${h}:${mi}:${s}-03:00` : null;
  }
  if (Number.isNaN(Date.parse(v))) return null;
  // O Date.parse aceita 30 de fevereiro e vira 2 de março; o Postgres recusa e a gravação inteira
  // do processo falhava. Data que não existe no calendário fica de fora, como a vazia.
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return iso && !dataExiste(iso[1]!, iso[2]!, iso[3]!) ? null : v;
}

function dataExiste(a: string, m: string, d: string): boolean {
  const dt = new Date(Date.UTC(Number(a), Number(m) - 1, Number(d)));
  return dt.getUTCFullYear() === Number(a) && dt.getUTCMonth() === Number(m) - 1 && dt.getUTCDate() === Number(d);
}
