// Massificado (backlog 371 e 372): ação em lote a partir de uma planilha e triagem em lote dos
// andamentos repetidos. Funções puras.
//
// A regra do lote: o sistema gera, o humano confere, e só então vai para o protocolo. Nada sai do
// lote direto para o tribunal sem alguém dizer que conferiu — é por isso que o item tem estado
// ('gerada' antes de 'protocolada'), e não um botão único de "fazer tudo".

/** Tira acento, baixa a caixa e junta espaços: para comparar texto de planilha e de andamento. */
export function normalizar(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export interface ColunaLote { indice: number; titulo: string; campo: string }

/**
 * Transforma o cabeçalho da planilha em nomes de campo usáveis no modelo de peça.
 * "Nome do Cliente" vira `nome_do_cliente`, que o modelo usa como {{nome_do_cliente}}.
 */
export function mapearColunas(cabecalho: string[]): ColunaLote[] {
  const vistos = new Set<string>();
  return cabecalho.map((titulo, indice) => {
    let campo = normalizar(titulo).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || `coluna_${indice + 1}`;
    while (vistos.has(campo)) campo = `${campo}_${indice + 1}`;
    vistos.add(campo);
    return { indice, titulo: titulo.trim().slice(0, 120), campo };
  });
}

export interface LinhaLote { linha: number; dados: Record<string, string>; erros: string[] }

/** Lê as linhas da planilha para o lote, apontando o que está vazio nas colunas obrigatórias. */
export function lerLinhas(tabela: string[][], colunas: ColunaLote[], obrigatorias: string[]): LinhaLote[] {
  return tabela.slice(1).map((celulas, i) => {
    const dados: Record<string, string> = {};
    for (const c of colunas) dados[c.campo] = (celulas[c.indice] ?? '').trim();
    const erros = obrigatorias.filter((campo) => !dados[campo]).map((campo) => {
      const col = colunas.find((c) => c.campo === campo);
      return `"${col?.titulo ?? campo}" está vazio.`;
    });
    return { linha: i + 2, dados, erros };   // +2: a linha 1 é o cabeçalho
  }).filter((l) => Object.values(l.dados).some((v) => v !== ''));
}

/**
 * Preenche o modelo com as colunas da planilha. É substituição própria, e não a do modelo de peça
 * comum (preencher.ts): ali os campos são uma lista fixa do sistema; aqui, as colunas são as que o
 * escritório pôs na planilha, com os nomes que ele quis.
 *
 * Devolve o texto e os marcadores que ficaram sem coluna — a linha com marcador faltando não gera
 * peça, para ninguém protocolar uma petição com "{{valor}}" no meio.
 */
export function preencherLinha(modelo: string, dados: Record<string, string>): { texto: string; faltando: string[] } {
  const faltando = new Set<string>();
  const texto = modelo.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_, campo: string) => {
    const valor = dados[campo.toLowerCase()];
    if (valor === undefined || valor === '') { faltando.add(campo.toLowerCase()); return `{{${campo}}}`; }
    return valor;
  });
  return { texto, faltando: [...faltando] };
}

// --- Triagem de andamentos (372) ----------------------------------------------------------------

export type AcaoTriagem = 'ignorar' | 'marcar_lido' | 'etiquetar' | 'abrir_tarefa';
export interface RegraTriagem { id: string; nome: string; padrao: string; acao: AcaoTriagem; etiqueta: string | null }

/**
 * A regra casa quando o padrão aparece no texto do andamento, sem acento e sem caixa. É de
 * propósito que não seja expressão regular: quem escreve a regra é o advogado, não o programador —
 * e uma expressão errada some com andamento que importa.
 */
export function casa(r: RegraTriagem, texto: string): boolean {
  return normalizar(texto).includes(normalizar(r.padrao));
}

export interface Andamento { id: string; texto: string }
export interface Pilha { regra: RegraTriagem; andamentos: Andamento[] }

/** Separa os andamentos em pilhas por regra; a primeira regra que casa é a que vale. */
export function triar(regras: RegraTriagem[], andamentos: Andamento[]): { pilhas: Pilha[]; sobraram: Andamento[] } {
  const pilhas: Pilha[] = regras.map((regra) => ({ regra, andamentos: [] }));
  const sobraram: Andamento[] = [];
  for (const a of andamentos) {
    const p = pilhas.find((x) => casa(x.regra, a.texto));
    if (p) p.andamentos.push(a);
    else sobraram.push(a);
  }
  return { pilhas: pilhas.filter((p) => p.andamentos.length > 0), sobraram };
}

/**
 * Sugere regras a partir do que mais repete: agrupa os andamentos pelas primeiras palavras e
 * devolve os grupos grandes, para o escritório transformar em regra com um clique.
 */
export function sugerirRegras(andamentos: Andamento[], minimo = 5): { padrao: string; quantidade: number }[] {
  const contagem = new Map<string, number>();
  for (const a of andamentos) {
    const chave = normalizar(a.texto).split(' ').slice(0, 6).join(' ');
    if (chave.length < 10) continue;
    contagem.set(chave, (contagem.get(chave) ?? 0) + 1);
  }
  return [...contagem.entries()]
    .filter(([, n]) => n >= minimo)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([padrao, quantidade]) => ({ padrao, quantidade }));
}
