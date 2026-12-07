// Carimbo e numeração de páginas na juntada (backlog 431). Puro: só contas e textos, sem pdf-lib,
// sem banco. Quem desenha é o protocolo; aqui só se decide o que escrever e onde.
//
// A ideia é que não existe "o padrão do tribunal" para o sistema descobrir: cada vara pede uma
// coisa, e o que vale é o que o escritório cadastrou em app.escritorios.perfis_protocolo. Por isso
// este módulo não consulta catálogo nenhum: ele recebe o padrão e obedece.

export type Canto = 'inferior_direito' | 'inferior_esquerdo' | 'inferior_centro' | 'superior_direito' | 'superior_esquerdo';

export interface PadraoCarimbo {
  /** Como o número aparece. Campos aceitos: {n} (página), {total}, {inicio}, {prefixo}. */
  formato: string;
  canto: Canto;
  /** Em pontos PDF (1/72"). */
  margem: number;
  tamanhoFonte: number;
  /** Primeira página recebe este número; o resto segue. Serve para continuar de uma juntada anterior. */
  primeiroNumero: number;
  /** Páginas que não recebem carimbo (1-based, sobre o PDF final): capa, índice. */
  pularPaginas: number[];
  /** Texto livre acrescentado ao carimbo (ex.: nome do escritório, número do processo). */
  prefixo: string | null;
}

export interface Carimbo {
  /** 1-based, sobre o PDF final. */
  pagina: number;
  texto: string;
  /** Coordenadas em pontos PDF, origem no canto inferior esquerdo (como o pdf-lib espera). */
  x: number;
  y: number;
  tamanhoFonte: number;
}

export interface Pagina { largura: number; altura: number }

/** Os campos que o formato aceita, nesta ordem, para poder dizer ao usuário quais existem. */
export const CAMPOS_DO_FORMATO = ['n', 'total', 'ultimo', 'inicio', 'prefixo'] as const;
export type CampoDoFormato = (typeof CAMPOS_DO_FORMATO)[number];

const CANTOS: Canto[] = [
  'inferior_direito', 'inferior_esquerdo', 'inferior_centro', 'superior_direito', 'superior_esquerdo',
];

// --- Largura do texto ---------------------------------------------------------------------------

// Larguras do Helvetica em milésimos do tamanho da fonte, tiradas da métrica da fonte (as mesmas
// que o pdf-lib usaria em widthOfTextAtSize). Só os caracteres que de fato aparecem num carimbo:
// dígitos, letras, espaço e a pontuação usual. É aproximação por dois motivos: quem desenha é o
// protocolo, que pode estar com outra fonte embutida, e caractere fora desta tabela cai no
// genérico. Para o que o carimbo precisa — alinhar à direita e centralizar sem estourar a margem —
// errar alguns pontos não muda nada; medir exato exigiria carregar a fonte, I/O que este módulo
// puro não faz de propósito.
const LARGURA_MILESIMOS: Record<string, number> = {
  ' ': 278, '.': 278, ',': 278, ':': 278, ';': 278, "'": 191, '"': 355, '!': 278, '|': 222,
  '-': 333, '/': 278, '(': 333, ')': 333, '[': 278, ']': 278, 'º': 365, 'ª': 365, '°': 400,
  '0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556, '8': 556, '9': 556,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222,
  m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500,
  y: 500, z: 500,
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556,
  M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667,
  Y: 667, Z: 611,
};

// Letra média do Helvetica: serve para acentuada e qualquer outro caractere fora da tabela. Nunca
// zero, para a largura continuar crescendo a cada caractere acrescentado.
const LARGURA_GENERICA = 556;

/**
 * Largura aproximada do texto em Helvetica, em pontos. Monotônica: acrescentar caractere nunca
 * diminui a largura, que é a propriedade de que o alinhamento depende.
 */
export function larguraAproximada(texto: string, tamanhoFonte: number): number {
  let milesimos = 0;
  for (const c of texto) milesimos += LARGURA_MILESIMOS[c] ?? LARGURA_GENERICA;
  return (milesimos * tamanhoFonte) / 1000;
}

// --- Padrões de partida -------------------------------------------------------------------------

/**
 * Dois pontos de partida, e só isso: NÃO são a regra de nenhum tribunal, e este módulo não afirma
 * que sejam. São o "Página N de M" que o sistema já usava e o "fl. N" da praxe do papel, ambos para
 * o escritório duplicar e ajustar (canto, margem, fonte, prefixo) conforme o que a vara dele pede.
 */
export const PADROES_CARIMBO: Record<string, PadraoCarimbo> = {
  pagina_n_de_m: {
    formato: 'Página {n} de {total}',
    canto: 'inferior_direito',
    margem: 16,
    tamanhoFonte: 8,
    primeiroNumero: 1,
    pularPaginas: [],
    prefixo: null,
  },
  folha_n: {
    formato: 'fl. {n}',
    canto: 'inferior_direito',
    margem: 20,
    tamanhoFonte: 9,
    primeiroNumero: 1,
    pularPaginas: [],
    prefixo: null,
  },
};

// --- Conferência do cadastro --------------------------------------------------------------------

/**
 * Os limites do cadastro. São os mesmos da tabela app.padroes_carimbo (margem 0 a 200, fonte 4 a
 * 48, primeiro número 1 a 1.000.000), para o que esta função aceita caber sempre na coluna — antes
 * faltavam os máximos aqui, e um número grande demais só aparecia como erro cru do banco.
 *
 * A exceção é a fonte mínima, de propósito: a coluna aceita a partir de 4 pontos, e aqui o mínimo
 * é 6. Quatro pontos num carimbo de folha não se lê no papel nem sobrevive à digitalização do
 * tribunal, e carimbo ilegível é o mesmo que folha sem número — só se descobre depois de
 * protocolar. Então a regra do SciAdv é mais estreita que a da coluna, e o que ela aceita o banco
 * sempre aceita; não há aqui nenhum valor que o cadastro recuse e o banco queira.
 */
const MARGEM_MAXIMA = 200;
const FONTE_MINIMA = 6;
const FONTE_MAXIMA = 48;
const PRIMEIRO_NUMERO_MAXIMO = 1_000_000;

const camposUsados = (formato: string): string[] =>
  [...formato.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1] ?? '');

const listaDeCampos = CAMPOS_DO_FORMATO.map((c) => `{${c}}`).join(', ');

/** Valida o padrão que o escritório cadastrou e devolve os problemas em português, prontos para o usuário. */
export function conferirPadrao(p: Partial<PadraoCarimbo>): string[] {
  const problemas: string[] = [];

  if (typeof p.formato !== 'string' || p.formato.trim() === '') {
    problemas.push('O formato do carimbo está vazio. Escreva como o número deve aparecer, por exemplo "Página {n} de {total}".');
  } else {
    const usados = camposUsados(p.formato);
    const desconhecidos = [...new Set(usados.filter((c) => !(CAMPOS_DO_FORMATO as readonly string[]).includes(c)))];
    for (const c of desconhecidos) {
      // Campo errado no cadastro não pode virar "{xyz}" literal no PDF protocolado: é um erro que
      // tem de aparecer na hora de cadastrar, não na peça já no autos.
      problemas.push(`O campo {${c}} não existe no carimbo. Os campos disponíveis são: ${listaDeCampos}.`);
    }
    if (usados.includes('prefixo') && (p.prefixo === null || p.prefixo === undefined || p.prefixo === '')) {
      problemas.push('O formato usa {prefixo}, mas o prefixo não está preenchido. Preencha o prefixo ou tire o campo do formato.');
    }
    if (!usados.includes('n')) {
      problemas.push('O formato não usa {n}: todas as páginas sairiam com o mesmo carimbo. Inclua {n} para numerar.');
    }
  }

  if (p.canto === undefined || !CANTOS.includes(p.canto)) {
    problemas.push(`O canto "${String(p.canto)}" não existe. Escolha um entre: ${CANTOS.join(', ')}.`);
  }
  if (typeof p.margem !== 'number' || !Number.isFinite(p.margem) || p.margem < 0 || p.margem > MARGEM_MAXIMA) {
    problemas.push(`A margem tem de ser um número de pontos entre 0 e ${MARGEM_MAXIMA} (1 ponto = 1/72 de polegada; ${MARGEM_MAXIMA} pontos são quase 7 cm, mais que qualquer margem de página).`);
  }
  if (typeof p.tamanhoFonte !== 'number' || !Number.isFinite(p.tamanhoFonte) || p.tamanhoFonte <= 0) {
    problemas.push('O tamanho da fonte tem de ser maior que zero.');
  } else if (p.tamanhoFonte < FONTE_MINIMA) {
    problemas.push(`O tamanho da fonte está abaixo de ${FONTE_MINIMA} pontos: o carimbo fica ilegível no papel e na digitalização.`);
  } else if (p.tamanhoFonte > FONTE_MAXIMA) {
    problemas.push(`O tamanho da fonte passa de ${FONTE_MAXIMA} pontos: o carimbo cobriria o texto da peça. Use até ${FONTE_MAXIMA}.`);
  }
  if (typeof p.primeiroNumero !== 'number' || !Number.isInteger(p.primeiroNumero)
      || p.primeiroNumero < 1 || p.primeiroNumero > PRIMEIRO_NUMERO_MAXIMO) {
    problemas.push(`O primeiro número tem de ser um inteiro entre 1 e ${PRIMEIRO_NUMERO_MAXIMO}. Para continuar de uma juntada anterior, use o número seguinte ao da última folha.`);
  }
  if (!Array.isArray(p.pularPaginas)) {
    problemas.push('As páginas a pular têm de vir em uma lista de números de página.');
  } else {
    const ruins = p.pularPaginas.filter((n) => !Number.isInteger(n) || n < 1);
    if (ruins.length) problemas.push(`Páginas a pular inválidas: ${ruins.join(', ')}. Use o número da página no PDF final, a partir de 1.`);
    const repetidas = [...new Set(p.pularPaginas.filter((n, i) => p.pularPaginas!.indexOf(n) !== i))];
    if (repetidas.length) problemas.push(`Página(s) repetida(s) na lista de pular: ${repetidas.join(', ')}.`);
  }

  return problemas;
}

// --- O carimbo de cada página -------------------------------------------------------------------

const preencher = (formato: string, valores: Record<CampoDoFormato, string>): string =>
  formato.replace(/\{([^{}]*)\}/g, (inteiro, campo: string) => {
    if ((CAMPOS_DO_FORMATO as readonly string[]).includes(campo)) return valores[campo as CampoDoFormato];
    // Não devia chegar aqui: conferirPadrao barra antes. Mas se chegou, parar é melhor que juntar
    // uma peça com "{xyz}" impresso no rodapé — isso ninguém desfaz depois do protocolo.
    throw new Error(`O campo ${inteiro} não existe no carimbo. Os campos disponíveis são: ${listaDeCampos}.`);
  }).replace(/ {2,}/g, ' ').trim();

/**
 * Calcula o carimbo de cada página.
 *
 * Duas coisas que o jeito ingênuo erra: o número não é o índice da página (primeiroNumero desloca
 * tudo, e capa e índice pulados não consomem número — a primeira peça depois deles é a folha 1), e
 * a posição depende da largura e da altura daquela página, porque a mesma juntada mistura A4 em pé
 * com planta em paisagem.
 */
export function carimbosDe(paginas: Pagina[], padrao: PadraoCarimbo): Carimbo[] {
  const pular = new Set(padrao.pularPaginas);
  const numeradas = paginas.filter((_, i) => !pular.has(i + 1)).length;
  const inicio = padrao.primeiroNumero;
  // O total é quantas folhas de fato recebem número: num "Página N de M" que pula capa e índice,
  // dizer M = páginas do arquivo faria o último carimbo ser "Página 10 de 12".
  // {total} é quantas folhas recebem número, e {ultimo} é o número da última. Eram a mesma coisa
  // aqui, e com `primeiroNumero` alto o carimbo mentia: 5 páginas a partir de 100 saíam como
  // "Página 100 de 104", que se lê como um documento de 104 páginas.
  const total = numeradas;
  const ultimo = inicio + numeradas - 1;

  const saida: Carimbo[] = [];
  let numero = inicio;
  for (let i = 0; i < paginas.length; i += 1) {
    const pagina = paginas[i]!;
    if (pular.has(i + 1)) continue;

    const texto = preencher(padrao.formato, {
      n: String(numero),
      total: String(total),
      ultimo: String(ultimo),
      inicio: String(inicio),
      prefixo: padrao.prefixo ?? '',
    });
    numero += 1;

    const largura = larguraAproximada(texto, padrao.tamanhoFonte);
    const embaixo = padrao.canto.startsWith('inferior');

    let x: number;
    if (padrao.canto.endsWith('_direito')) x = pagina.largura - padrao.margem - largura;
    else if (padrao.canto.endsWith('_centro')) x = (pagina.largura - largura) / 2;
    else x = padrao.margem;

    // A linha de base fica a uma margem da borda; em cima, desce mais o tamanho da fonte para a
    // letra inteira caber dentro da página em vez de ficar meio fora do papel.
    let y = embaixo ? padrao.margem : pagina.altura - padrao.margem - padrao.tamanhoFonte;

    // Carimbo fora da página é carimbo que não existe (ou que o visualizador corta). Texto longo
    // demais para a margem pedida é empurrado para dentro: perder a margem é menos grave que
    // perder o número da folha.
    x = Math.min(Math.max(x, 0), Math.max(pagina.largura - largura, 0));
    y = Math.min(Math.max(y, 0), Math.max(pagina.altura - padrao.tamanhoFonte, 0));

    saida.push({ pagina: i + 1, texto, x, y, tamanhoFonte: padrao.tamanhoFonte });
  }
  return saida;
}
