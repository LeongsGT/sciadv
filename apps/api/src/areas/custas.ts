// Custas e preparo por tribunal (backlog 384) e o piso da tabela da OAB (385). Funções puras.
//
// As duas tabelas são carregadas pelo escritório, porque custas mudam por tribunal e por lei
// estadual, e a tabela de honorários é de cada seccional da OAB. Sem tabela carregada, as funções
// dizem que não há base — nunca devolvem um número inventado.

export interface FaixaCustas {
  sigla: string;
  tipo: 'inicial' | 'recurso' | 'preparo' | 'execucao';
  percentual: number;
  minimo: number;
  maximo: number | null;
  porte: number;
  fonte: string;
  vigenteEm: string;
}

export interface ResultadoCustas {
  valorCausa: number;
  percentual: number;
  calculado: number;
  aplicado: number;
  limitado: 'minimo' | 'maximo' | null;
  porte: number;
  total: number;
  fonte: string;
  memoria: string[];
}

const centavos = (v: number) => Math.round(v * 100) / 100;
const dinheiro = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const br = (iso: string) => iso.split('-').reverse().join('/');

/** A faixa em vigor na data, dentre as cadastradas para o tribunal e o tipo. */
export function faixaVigente(faixas: FaixaCustas[], sigla: string, tipo: FaixaCustas['tipo'], data: string): FaixaCustas | null {
  return faixas
    .filter((f) => f.sigla.toUpperCase() === sigla.toUpperCase() && f.tipo === tipo && f.vigenteEm <= data)
    .sort((a, b) => (a.vigenteEm < b.vigenteEm ? 1 : -1))[0] ?? null;
}

export function calcularCustas(valorCausa: number, f: FaixaCustas): ResultadoCustas {
  const calculado = centavos(valorCausa * (f.percentual / 100));
  let aplicado = calculado;
  let limitado: 'minimo' | 'maximo' | null = null;
  if (calculado < f.minimo) { aplicado = f.minimo; limitado = 'minimo'; }
  else if (f.maximo !== null && calculado > f.maximo) { aplicado = f.maximo; limitado = 'maximo'; }
  const memoria = [
    `${f.sigla}, ${f.tipo}, tabela em vigor desde ${br(f.vigenteEm)}: ${String(f.percentual).replace('.', ',')}% sobre ${dinheiro(valorCausa)} = ${dinheiro(calculado)}.`,
    limitado === 'minimo' ? `Abaixo do mínimo da tabela: aplicado ${dinheiro(f.minimo)}.`
      : limitado === 'maximo' ? `Acima do teto da tabela: aplicado ${dinheiro(f.maximo!)}.` : 'Dentro do mínimo e do teto da tabela.',
    f.porte ? `Porte de remessa e retorno: ${dinheiro(f.porte)}.` : 'Sem porte de remessa e retorno nesta tabela.',
    `Fonte: ${f.fonte}`,
  ];
  return { valorCausa: centavos(valorCausa), percentual: f.percentual, calculado, aplicado, limitado, porte: f.porte, total: centavos(aplicado + f.porte), fonte: f.fonte, memoria };
}

// --- Piso da OAB (385) --------------------------------------------------------------------------

export interface ItemHonorarios { uf: string; area: string; item: string; valor: number; percentual: number | null; tabela: string; vigenteEm: string }
export interface Conferencia {
  temTabela: boolean;
  piso: number | null;
  percentualTabela: number | null;
  proposto: number;
  abaixoDoPiso: boolean;
  recado: string;
  item: string | null;
}

/**
 * Confere a proposta contra o piso da seccional. Não bloqueia: a tabela é referência, e há caso que
 * justifica cobrar menos (pro bono, cliente antigo, volume). Só diz o que a tabela diz.
 */
export function conferirPiso(itens: ItemHonorarios[], uf: string, area: string, proposto: number, data: string): Conferencia {
  const candidatos = itens
    .filter((i) => i.uf.toUpperCase() === uf.toUpperCase() && i.area.toLowerCase() === area.toLowerCase() && i.vigenteEm <= data)
    .sort((a, b) => (a.vigenteEm < b.vigenteEm ? 1 : -1));
  const i = candidatos[0];
  if (!i) {
    return {
      temTabela: false, piso: null, percentualTabela: null, proposto: centavos(proposto), abaixoDoPiso: false,
      item: null,
      recado: `A tabela de honorários da OAB/${uf.toUpperCase()} para ${area} não está cadastrada: não há piso para comparar. Carregue a tabela da sua seccional em Áreas → Honorários da OAB.`,
    };
  }
  const abaixo = proposto < i.valor;
  return {
    temTabela: true, piso: i.valor, percentualTabela: i.percentual, proposto: centavos(proposto), abaixoDoPiso: abaixo,
    item: i.item,
    recado: abaixo
      ? `A proposta de ${dinheiro(centavos(proposto))} está abaixo do piso de ${dinheiro(i.valor)} ("${i.item}", ${i.tabela}). A tabela é referência, não proibição — mas vale registrar por que foi menos.`
      : `A proposta de ${dinheiro(centavos(proposto))} está no piso ou acima dele (${dinheiro(i.valor)}, "${i.item}", ${i.tabela}).`,
  };
}
