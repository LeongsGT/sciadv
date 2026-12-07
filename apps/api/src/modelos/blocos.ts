// Blocos reutilizáveis nos modelos (backlog 430): o endereço do escritório muda em um lugar e vale
// em todos os modelos. Puro: sem NestJS, sem banco, sem I/O.
//
// A ordem importa: este módulo resolve só `{{bloco.nome}}` e devolve o texto ainda com os campos
// `{{cliente.nome}}` e as condições `{{#se ...}}` intactos, para o motor de `preencher.ts` tratar
// depois. Assim um bloco pode conter campos e condições como qualquer pedaço de modelo.

export interface Bloco {
  /** Nome na forma usada no modelo, minúsculo com _ (ex.: rodape_escritorio). */
  nome: string;
  conteudo: string;
}

export interface Resolucao {
  texto: string;
  /** Blocos citados no modelo que não existem no cadastro, na ordem em que aparecem, sem repetir. */
  faltando: string[];
  /** Nomes dos blocos efetivamente usados, para a tela poder dizer "este modelo usa estes blocos". */
  usados: string[];
  /** Problemas que impedem o uso, em português, prontos para o usuário. */
  erros: string[];
}

/** Prefixos de campo do motor: um bloco com esse nome deixaria `{{bloco.x}}` ambíguo na leitura. */
const NOMES_RESERVADOS = ['cliente', 'processo', 'contrato', 'escritorio', 'advogado', 'data'];

/** A gramática do motor de campos só aceita minúsculas, dígitos e `_`, começando por letra. */
const NOME_VALIDO = /^[a-z][a-z0-9_]*$/;

const LIMITE_CONTEUDO = 20_000;

/**
 * Profundidade padrão. São três proteções diferentes aqui, e cada uma cobre uma coisa só:
 *
 * - a detecção de ciclo cobre a repetição infinita (a cita b, b cita a);
 * - este limite de profundidade cobre o **aninhamento**: cadeia funda demais (a → b → c → ...) é
 *   modelo que ninguém consegue revisar, mesmo sem ciclo nenhum;
 * - o limite de tamanho acumulado, abaixo, é que cobre a **explosão de tamanho**. A profundidade
 *   não cobre: um bloco que cita outro duas vezes por nível dobra a cada nível, e em 10 níveis são
 *   ~1024 cópias; com os 20.000 caracteres que cada bloco pode ter, isso passa de 20 MB de texto em
 *   um pedido só, sem ciclo e sem estourar profundidade nenhuma.
 *
 * Dez níveis é folgado para um rodapé dentro de um fecho dentro de uma peça.
 */
const PROFUNDIDADE_PADRAO = 10;

/**
 * Teto do texto que a expansão pode acrescentar, somando o conteúdo de toda citação resolvida.
 *
 * 200.000 caracteres: um bloco cheio (20.000) são umas dez páginas, então o teto são dez blocos
 * cheios, ~100 páginas de texto **antes** de o motor de campos entrar. Nenhuma peça real chega
 * perto — procuração, contrato e petição com anexos ficam em alguns milhares de caracteres —, e
 * quem chegar é modelo que se multiplicou sem querer, não modelo que o advogado escreveu.
 */
const LIMITE_EXPANSAO = 200_000;

/**
 * Captura a citação inteira, inclusive com nome inválido, de propósito: `{{bloco.Rodapé}}` precisa
 * virar erro explicado, e não passar batido como texto literal na peça protocolada.
 */
const CITACAO = /\{\{\s*bloco\.([^}\s]*)\s*\}\}/g;

/**
 * Marca do que faltou. Escolhi um texto visível em colchetes duplos, em português, em vez de apagar
 * a citação: peça protocolada com buraco invisível é o pior desfecho possível — ninguém revisa o que
 * não vê. Os colchetes duplos não aparecem em texto jurídico comum, então saltam aos olhos na tela,
 * na impressão e numa busca por `[[`, e o nome do bloco vem junto para a pessoa saber o que cadastrar.
 */
const marcaFaltando = (nome: string) => `[[bloco não encontrado: ${nome}]]`;
const marcaCiclo = (nome: string) => `[[bloco não usado por ciclo: ${nome}]]`;
const marcaFunda = (nome: string) => `[[bloco não usado por aninhamento fundo: ${nome}]]`;
const marcaGrande = (nome: string) => `[[bloco não usado por texto grande demais: ${nome}]]`;

/** Resolve `{{bloco.nome}}` dentro do texto do modelo, inclusive blocos que citam outros blocos. */
export function resolverBlocos(
  texto: string,
  blocos: Bloco[],
  limiteProfundidade = PROFUNDIDADE_PADRAO,
  limiteTamanho = LIMITE_EXPANSAO,
): Resolucao {
  const cadastro = new Map(blocos.map((b) => [b.nome, b.conteudo]));
  const faltando: string[] = [];
  const usados: string[] = [];
  const erros: string[] = [];

  const anotar = (lista: string[], valor: string) => { if (!lista.includes(valor)) lista.push(valor); };

  // Quanto texto a expansão já acrescentou. Soma o conteúdo de cada citação resolvida — é esse o
  // número que dobra a cada nível quando um bloco cita outro duas vezes.
  let acrescentado = 0;
  let estourou = false;

  // `caminho` é a linhagem da expansão atual (modelo → a → b). Repetição nela é ciclo, e paramos
  // ali mesmo: o custo de errar é travar o servidor, não só gerar texto feio.
  const expandir = (trecho: string, caminho: string[]): string =>
    trecho.replace(CITACAO, (_tudo, nome: string) => {
      if (!NOME_VALIDO.test(nome)) {
        anotar(erros, `"${nome}" não é um nome de bloco válido: use só letras minúsculas, números e _, começando por letra.`);
        return marcaFaltando(nome);
      }
      if (caminho.includes(nome)) {
        anotar(erros, `Ciclo entre blocos: ${[...caminho, nome].join(' → ')}. Um bloco não pode citar, nem por tabela, um bloco que já o citou.`);
        return marcaCiclo(nome);
      }
      if (caminho.length >= limiteProfundidade) {
        anotar(erros, `Blocos aninhados fundo demais (limite de ${limiteProfundidade} níveis) em ${[...caminho, nome].join(' → ')}. Simplifique a cadeia de blocos.`);
        return marcaFunda(nome);
      }
      const conteudo = cadastro.get(nome);
      if (conteudo === undefined) {
        anotar(faltando, nome);
        return marcaFaltando(nome);
      }
      if (acrescentado + conteudo.length > limiteTamanho) {
        // Um aviso, e não um por citação: depois de estourar, o resto da expansão bate no teto a
        // cada passo e a tela encheria de mensagens iguais contando caminhos diferentes.
        if (!estourou) {
          estourou = true;
          erros.push(`O texto dos blocos passou de ${limiteTamanho} caracteres ao expandir ${[...caminho, nome].join(' → ')}. Isso acontece quando um bloco é citado mais de uma vez por nível: cada nível multiplica o texto. Revise o modelo para não repetir o mesmo bloco dentro de si mesmo.`);
        }
        return marcaGrande(nome);
      }
      acrescentado += conteudo.length;
      anotar(usados, nome);
      return expandir(conteudo, [...caminho, nome]);
    });

  return { texto: expandir(texto, []), faltando, usados, erros };
}

/** Onde cada bloco é usado, para a tela avisar antes de apagar um bloco que está em uso. */
export function ondeUsado(
  blocos: Bloco[],
  modelos: { id: string; nome: string; conteudo: string }[],
): Map<string, { id: string; nome: string }[]> {
  // Todo bloco cadastrado aparece no mapa, mesmo sem uso: a tela precisa distinguir "não está em
  // uso" de "não sei".
  const mapa = new Map<string, { id: string; nome: string }[]>(blocos.map((b) => [b.nome, []]));

  for (const modelo of modelos) {
    // Uso indireto conta: apagar o bloco que só é citado por outro bloco estraga a peça do mesmo
    // jeito. `usados` da resolução já vem com a cadeia inteira.
    for (const nome of resolverBlocos(modelo.conteudo, blocos).usados) {
      mapa.get(nome)?.push({ id: modelo.id, nome: modelo.nome });
    }
  }
  return mapa;
}

/** Valida o nome e o conteúdo de um bloco no cadastro. */
export function conferirBloco(nome: string, conteudo: string): string[] {
  const erros: string[] = [];

  if (!nome.trim()) {
    erros.push('Dê um nome ao bloco (ex.: rodape_escritorio).');
  } else if (!NOME_VALIDO.test(nome)) {
    erros.push(`"${nome}" não serve como nome de bloco: use só letras minúsculas sem acento, números e _, começando por letra (ex.: rodape_escritorio).`);
  } else if (NOMES_RESERVADOS.includes(nome)) {
    erros.push(`"${nome}" é reservado para os campos do modelo ({{${nome}.algo}}). Escolha outro nome, como ${nome}_padrao.`);
  }

  if (!conteudo.trim()) {
    erros.push('O bloco está vazio: escreva o texto que ele deve colocar no modelo.');
  } else if (conteudo.length > LIMITE_CONTEUDO) {
    erros.push(`O bloco tem ${conteudo.length} caracteres e o limite é ${LIMITE_CONTEUDO}. Quebre o texto em blocos menores.`);
  }

  return erros;
}
