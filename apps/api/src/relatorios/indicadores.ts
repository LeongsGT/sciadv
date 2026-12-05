// Indicadores e relatórios sem banco (backlog 264, 266 a 269): contingências pelo CPC 25, quando
// enviar cada relatório periódico, CSV para BI e o texto do resumo semanal. Testado em indicadores.test.ts.

// --- 264: contingências ------------------------------------------------------------------------

export type Risco = 'provavel' | 'possivel' | 'remoto' | null;
export interface ProcessoContingencia { numero_cnj: string; polo: 'ativo' | 'passivo' | string; risco: Risco; valor_causa: number | null; valor_provisionado: number | null; classe: string | null; parte_contraria: string | null; vara: string | null }

/**
 * Tratamento contábil de cada processo pelo CPC 25 (NBC TG 25): a empresa ré tem passivo contingente
 * (provável: provisiona; possível: divulga em nota; remoto: nada); a empresa autora tem ativo
 * contingente (provável: divulga; não se reconhece antes de praticamente certo). Valor: a provisão
 * informada pelo advogado ou, sem ela, o valor da causa (estimativa).
 */
export function classificarContingencias(ps: ProcessoContingencia[]) {
  const itens = ps.map((p) => {
    const tipo = p.polo === 'passivo' ? 'passivo' as const : 'ativo' as const;
    const valor = p.valor_provisionado ?? p.valor_causa ?? 0;
    const tratamento = !p.risco ? 'Avaliar o risco'
      : tipo === 'passivo' ? { provavel: 'Provisionar no balanço', possivel: 'Divulgar em nota explicativa', remoto: 'Não divulgar' }[p.risco]
        : { provavel: 'Divulgar em nota explicativa', possivel: 'Não divulgar', remoto: 'Não divulgar' }[p.risco];
    return { ...p, tipo, valor, estimado: p.valor_provisionado === null, tratamento };
  });
  const somar = (f: (i: (typeof itens)[number]) => boolean) => {
    const xs = itens.filter(f);
    return { processos: xs.length, valor: Math.round(xs.reduce((s, i) => s + i.valor * 100, 0)) / 100 };
  };
  return {
    itens,
    passivo: { provavel: somar((i) => i.tipo === 'passivo' && i.risco === 'provavel'), possivel: somar((i) => i.tipo === 'passivo' && i.risco === 'possivel'),
      remoto: somar((i) => i.tipo === 'passivo' && i.risco === 'remoto'), semAvaliacao: somar((i) => i.tipo === 'passivo' && !i.risco) },
    ativo: { provavel: somar((i) => i.tipo === 'ativo' && i.risco === 'provavel'), possivel: somar((i) => i.tipo === 'ativo' && i.risco === 'possivel'),
      remoto: somar((i) => i.tipo === 'ativo' && i.risco === 'remoto'), semAvaliacao: somar((i) => i.tipo === 'ativo' && !i.risco) },
  };
}

// --- 266 e 269: quando enviar ------------------------------------------------------------------

const segunda = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
export const inicioDaSemana = segunda;

/**
 * Se o relatório periódico já deve sair hoje: semanal a partir da segunda-feira, mensal a partir do
 * dia 1º e trimestral no começo de janeiro, abril, julho e outubro; uma vez em cada período.
 */
export function deveEnviar(frequencia: string, ultimoEnvio: string | null, hoje: string): boolean {
  if (frequencia === 'semanal') return !ultimoEnvio || ultimoEnvio < segunda(hoje);
  if (frequencia === 'mensal') return !ultimoEnvio || ultimoEnvio.slice(0, 7) < hoje.slice(0, 7);
  if (frequencia === 'trimestral') {
    const mes = Number(hoje.slice(5, 7));
    const inicioTrimestre = `${hoje.slice(0, 4)}-${String(mes - ((mes - 1) % 3)).padStart(2, '0')}`;
    return !ultimoEnvio || ultimoEnvio.slice(0, 7) < inicioTrimestre;
  }
  return false;
}

// --- 268: CSV para BI ------------------------------------------------------------------------

/** CSV (RFC 4180, vírgula, com BOM para o Excel abrir com acentos), datas ISO e números com ponto. */
export function paraCsv(linhas: Record<string, unknown>[], colunas?: string[]): string {
  const cols = colunas ?? Object.keys(linhas[0] ?? {});
  const valor = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const t = v instanceof Date ? v.toISOString() : Array.isArray(v) || typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return `﻿${[cols.join(','), ...linhas.map((l) => cols.map((c) => valor(l[c])).join(','))].join('\r\n')}\r\n`;
}

// --- 267: resumo semanal ---------------------------------------------------------------------

export interface ResumoSemanal {
  nome: string; semana: string;
  prazos: { descricao: string; vencimento: string; processo: string | null }[];
  intimacoes: number;
  novosProcessos: number;
  parados: { numero: string; dias: number; fase: string | null }[];
  tarefasAtrasadas: number;
}

export function textoResumoSemanal(r: ResumoSemanal): { assunto: string; texto: string; vazio: boolean } {
  const br = (d: string) => d.split('-').reverse().join('/');
  const linhas = [
    `${r.nome}, sua semana a partir de ${br(r.semana)}:`, '',
    r.prazos.length ? `Prazos que vencem nesta semana (${r.prazos.length}):` : 'Nenhum prazo vence nesta semana.',
    ...r.prazos.slice(0, 20).map((p) => `- ${br(p.vencimento)}: ${p.descricao}${p.processo ? ` (${p.processo})` : ''}`),
    '', `Entraram na semana passada: ${r.intimacoes} intimação(ões) e ${r.novosProcessos} processo(s) novo(s) seus.`,
    r.tarefasAtrasadas ? `Tarefas atrasadas: ${r.tarefasAtrasadas}.` : 'Nenhuma tarefa atrasada.',
    '', r.parados.length ? `Parados há mais de 60 dias (${r.parados.length}):` : 'Nenhum processo seu parado há mais de 60 dias.',
    ...r.parados.slice(0, 15).map((p) => `- ${p.numero}: ${p.dias} dias${p.fase ? `, fase ${p.fase}` : ''}`),
    '', 'Detalhes no SciAdv. Para parar de receber, desligue o resumo semanal em Configurações › Notificações.',
  ];
  const vazio = !r.prazos.length && !r.intimacoes && !r.novosProcessos && !r.parados.length && !r.tarefasAtrasadas;
  return { assunto: `Sua semana: ${r.prazos.length} prazo(s), ${r.parados.length} parado(s)`, texto: linhas.join('\n'), vazio };
}

export const htmlSimples = (texto: string) => `<p>${texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').split('\n\n').join('</p><p>').replace(/\n/g, '<br>')}</p>`;
