// Classificação da intimação pelo texto (backlog 51), por regras: rápida, gratuita e sem internet.
// O que as regras não reconhecem fica "outro" e pode ir para o assistente de IA, se o escritório ligou.

export const CLASSES = ['sentenca', 'acordao', 'decisao', 'despacho', 'audiencia', 'pauta', 'citacao', 'manifestacao', 'outro'] as const;
export type Classe = (typeof CLASSES)[number];

const normal = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

// A ordem importa: o mais específico primeiro (acórdão e sentença antes de "decisão").
const REGRAS: [Classe, RegExp][] = [
  ['acordao', /\b(acordao|acordam os|ementa\s*:|vistos, relatados e discutidos)/],
  ['sentenca', /\b(sentenca|julgo (parcialmente )?(im)?procedente|julgo extint|extingo o (processo|feito)|homologo (o|a)s? (acordo|transacao|desistencia)|resolvo o merito)/],
  ['pauta', /\b(incluido em pauta|pauta de julgamento|sessao (virtual )?de julgamento|sessao ordinaria)/],
  ['audiencia', /\b(audiencia|designo (o dia|a data)|redesign|sessao de conciliacao|sessao de mediacao)/],
  ['citacao', /\b(cite-se|citacao|fica(m)? citad|para contestar|apresentar contestacao)/],
  ['decisao', /\b(decisao|decido|defiro|indefiro|tutela (de urgencia|antecipada|provisoria)|liminar|recebo o recurso|nego seguimento|dou provimento)/],
  ['manifestacao', /\b(manifeste-se|manifestar-se|para (se )?manifestar|especifiquem? (as )?provas|contrarrazoes|replica|impugnacao|no prazo de \d+ ?\(?\w*\)? dias|prazo de \d+ dias)/],
  ['despacho', /\b(despacho|mero expediente|vista (a|as|ao|dos)|conclusos|cumpra-se|junte-se|aguarde-se|ciencia as partes|intimem-se)/],
];

export function classificarPorRegras(teor: string | null | undefined, tipoComunicacao?: string | null): Classe {
  const t = normal(`${tipoComunicacao ?? ''} ${teor ?? ''}`.slice(0, 20_000));
  for (const [classe, re] of REGRAS) if (re.test(t)) return classe;
  return 'outro';
}
