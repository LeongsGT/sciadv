// Consulta processual pública do eSAJ (backlog 151 e 152), usada por TJSP, TJMS, TJAL, TJAM, TJCE e TJAC.
// Traz o que o DataJud não traz (partes, juiz, valor da ação) e os andamentos mais recentes (o DataJud
// costuma atrasar dias). Só a 1ª instância (cpopg), pelo número unificado. Sem login e sem captcha; se o
// tribunal pedir captcha ou mudar a página, a consulta falha com mensagem clara e o DataJud continua.

export const BASES_ESAJ: Record<string, string> = {
  TJSP: 'https://esaj.tjsp.jus.br', TJMS: 'https://esaj.tjms.jus.br', TJAL: 'https://www2.tjal.jus.br',
  TJAM: 'https://consultasaj.tjam.jus.br', TJCE: 'https://esaj.tjce.jus.br', TJAC: 'https://esaj.tjac.jus.br',
};
const base = (sigla: string) => process.env.SCIADV_ESAJ_URL ?? BASES_ESAJ[sigla];
export const temEsaj = (sigla: string | null | undefined) => Boolean(sigla && BASES_ESAJ[sigla]);

export interface ParteEsaj { nome: string; tipo: string; polo: 'ativo' | 'passivo' | 'terceiro'; advogados: string[] }
export interface MovimentoEsaj { data: string; descricao: string; complemento: string | null }
export interface ProcessoEsaj {
  classe: string | null; assunto: string | null; foro: string | null; vara: string | null; juiz: string | null; valor: number | null;
  partes: ParteEsaj[]; movimentos: MovimentoEsaj[];
}

export class ErroEsaj extends Error {}

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ordm: 'º', ordf: 'ª' };
/** Texto limpo de um trecho de HTML. */
export function textoHtml(h: string): string {
  return h.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&([a-z]+);/gi, (m, e: string) => ENTIDADES[e.toLowerCase()] ?? m)
    .replace(/[ \t\r\f\v]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

const porId = (html: string, id: string) => {
  const m = new RegExp(`id="${id}"[^>]*>([\\s\\S]*?)</(?:span|div|td)>`).exec(html);
  const t = m ? textoHtml(m[1]!).replace(/\s+/g, ' ').trim() : '';
  return t || null;
};

/** Polo pelo rótulo do eSAJ (Reqte, Reqdo, Autor, Réu, Exeqte, Apelante...). */
export function poloDe(tipo: string): ParteEsaj['polo'] {
  const t = tipo.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (/^(reqte|requerente|autor|autora|exeqte|exequente|apelante|agravante|impetrante|embargante|reclamante|promovente)/.test(t)) return 'ativo';
  if (/^(reqdo|reqda|requerid|reu|re\b|exectd|executad|apelad|agravad|impetrad|embargad|reclamad|promovid)/.test(t)) return 'passivo';
  return 'terceiro';
}

/** Lê a página do processo (cpopg/show.do). */
export function lerPaginaEsaj(html: string): ProcessoEsaj {
  if (/captcha/i.test(html) && !/classeProcesso/.test(html)) throw new ErroEsaj('O tribunal pediu verificação (captcha) na consulta pública.');
  if (!/classeProcesso|tabelaTodasMovimentacoes|tabelaUltimasMovimentacoes/.test(html)) {
    if (/n[ãa]o existem informa[çc][õo]es|n[ãa]o foi poss[íi]vel encontrar/i.test(html)) throw new ErroEsaj('Processo não encontrado na consulta pública do tribunal.');
    throw new ErroEsaj('A página da consulta pública veio num formato desconhecido.');
  }
  const valorTxt = porId(html, 'valorAcaoProcesso');
  const valor = valorTxt ? Number(valorTxt.replace(/[^\d,]/g, '').replace(',', '.')) || null : null;

  const tabelaPartes = /<table[^>]*id="tableTodasPartes"[^>]*>([\s\S]*?)<\/table>/.exec(html)?.[1]
    ?? /<table[^>]*id="tablePartesPrincipais"[^>]*>([\s\S]*?)<\/table>/.exec(html)?.[1] ?? '';
  const partes: ParteEsaj[] = [];
  for (const tr of tabelaPartes.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const tipo = textoHtml(/tipoDeParticipacao[^>]*>([\s\S]*?)<\/span>/.exec(tr[1]!)?.[1] ?? '').replace(/:$/, '').trim();
    const celula = /class="nomeParteEAdvogado"[^>]*>([\s\S]*?)<\/td>/.exec(tr[1]!)?.[1];
    if (!tipo || !celula) continue;
    const linhas = textoHtml(celula).split('\n').map((l) => l.trim()).filter(Boolean);
    const nome = linhas[0]!;
    const advogados = linhas.slice(1).join(' ').split(/Advogad[oa]:/i).map((a) => a.trim()).filter(Boolean);
    partes.push({ nome, tipo, polo: poloDe(tipo), advogados });
  }

  const tabelaMov = /<tbody[^>]*id="tabelaTodasMovimentacoes"[^>]*>([\s\S]*?)<\/tbody>/.exec(html)?.[1]
    ?? /<tbody[^>]*id="tabelaUltimasMovimentacoes"[^>]*>([\s\S]*?)<\/tbody>/.exec(html)?.[1] ?? '';
  const movimentos: MovimentoEsaj[] = [];
  for (const tr of tabelaMov.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const data = textoHtml(/class="dataMovimentacao[^"]*"[^>]*>([\s\S]*?)<\/td>/.exec(tr[1]!)?.[1] ?? '');
    const desc = /class="descricaoMovimentacao[^"]*"[^>]*>([\s\S]*?)<\/td>/.exec(tr[1]!)?.[1] ?? '';
    const d = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(data);
    if (!d) continue;
    const comp = /<span[^>]*>([\s\S]*?)<\/span>/.exec(desc)?.[1];
    const titulo = textoHtml(desc.replace(/<span[^>]*>[\s\S]*?<\/span>/, '')).replace(/\s+/g, ' ').trim();
    if (!titulo) continue;
    movimentos.push({ data: `${d[3]}-${d[2]}-${d[1]}`, descricao: titulo.slice(0, 500), complemento: comp ? textoHtml(comp).replace(/\s+/g, ' ').slice(0, 2000) || null : null });
  }
  return {
    classe: porId(html, 'classeProcesso'), assunto: porId(html, 'assuntoProcesso'), foro: porId(html, 'foroProcesso'),
    vara: porId(html, 'varaProcesso'), juiz: porId(html, 'juizProcesso'), valor, partes, movimentos,
  };
}

/** Consulta pelo número unificado (20 dígitos). */
export async function consultarEsaj(sigla: string, numero: string): Promise<ProcessoEsaj> {
  const b = base(sigla);
  if (!b) throw new ErroEsaj(`${sigla} não usa o eSAJ.`);
  if (!/^\d{20}$/.test(numero)) throw new ErroEsaj('Número CNJ inválido.');
  const fmt = `${numero.slice(0, 7)}-${numero.slice(7, 9)}.${numero.slice(9, 13)}.${numero.slice(13, 14)}.${numero.slice(14, 16)}.${numero.slice(16)}`;
  const q = new URLSearchParams({
    conversationId: '', cbPesquisa: 'NUMPROC', numeroDigitoAnoUnificado: fmt.slice(0, 15), foroNumeroUnificado: numero.slice(16),
    'dadosConsulta.valorConsultaNuUnificado': fmt, 'dadosConsulta.valorConsulta': '', 'dadosConsulta.tipoNuProcesso': 'UNIFICADO',
  });
  let r: Response;
  try {
    r = await fetch(`${b}/cpopg/search.do?${q}`, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; SciAdv; acompanhamento processual)', accept: 'text/html' },
      redirect: 'follow', signal: AbortSignal.timeout(25_000),
    });
  } catch (erro) {
    throw new ErroEsaj(`Sem resposta da consulta pública do ${sigla}: ${(erro as Error).message}`);
  }
  if (!r.ok) throw new ErroEsaj(`A consulta pública do ${sigla} respondeu ${r.status}.`);
  const html = new TextDecoder(/charset=iso-8859-1|latin1/i.test(r.headers.get('content-type') ?? '') ? 'latin1' : 'utf-8').decode(await r.arrayBuffer());
  return lerPaginaEsaj(html);
}
