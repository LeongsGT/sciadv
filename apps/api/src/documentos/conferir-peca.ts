// Conferência da peça contra a ficha do processo (backlog 245), sem IA: número do processo, partes,
// juízo, campos por preencher e elementos que o tipo de peça pede. A IA, quando ligada, soma
// os pontos dela (pedidos, prazos e datas citados).

export interface FichaParaConferir {
  numeroCnj: string | null;
  orgaoJulgador: string | null;
  partes: { nome: string; polo: string; ehCliente: boolean }[];
  tipoPeca: string;
}

export interface PontoPeca { ponto: string; situacao: 'ok' | 'atencao' | 'falta'; trecho: string | null; comentario: string }

const CNJ = /\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/g;
const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ');

/** Palavras relevantes do nome (sem "ltda", "s/a", preposições), para achar a parte no texto. */
function nucleoDoNome(nome: string) {
  return normal(nome).replace(/\b(ltda|s\/?a|eireli|me|epp|de|da|do|dos|das|e)\b\.?/g, ' ').split(/[^a-z0-9]+/).filter((p) => p.length > 2);
}

export function conferirPeca(texto: string, f: FichaParaConferir): PontoPeca[] {
  const pontos: PontoPeca[] = [];
  const t = normal(texto);

  // Número do processo.
  const citados = [...new Set(texto.match(CNJ) ?? [])];
  if (f.numeroCnj) {
    const outros = citados.filter((n) => n !== f.numeroCnj);
    if (outros.length) pontos.push({ ponto: 'Número do processo', situacao: 'atencao', trecho: outros.join(', '), comentario: `A peça cita outro número de processo; o deste é ${f.numeroCnj}.` });
    else if (!citados.length && f.tipoPeca !== 'peticao_inicial') pontos.push({ ponto: 'Número do processo', situacao: 'atencao', trecho: null, comentario: `O número do processo (${f.numeroCnj}) não aparece na peça.` });
    else pontos.push({ ponto: 'Número do processo', situacao: 'ok', trecho: citados[0] ?? null, comentario: 'Confere com a ficha.' });
  }

  // Partes: cada nome da ficha precisa aparecer (pelo menos o núcleo do nome).
  for (const p of f.partes) {
    const nucleo = nucleoDoNome(p.nome);
    if (!nucleo.length) continue;
    const achou = nucleo.every((palavra) => t.includes(palavra));
    pontos.push(achou
      ? { ponto: `Parte: ${p.nome}`, situacao: 'ok', trecho: null, comentario: p.ehCliente ? 'Cliente citado.' : 'Parte citada.' }
      : { ponto: `Parte: ${p.nome}`, situacao: 'atencao', trecho: null, comentario: `${p.ehCliente ? 'O cliente' : `A parte do polo ${p.polo}`} não aparece com esse nome. Confira a qualificação.` });
  }

  // Juízo do endereçamento.
  if (f.orgaoJulgador) {
    const vara = normal(f.orgaoJulgador).replace(/[^a-z0-9ºª ]/g, ' ').split(' ').filter((p) => p.length > 2 && !['vara', 'juizo', 'comarca', 'civel'].includes(p));
    const achou = vara.length > 0 && vara.every((p) => t.includes(p));
    pontos.push(achou
      ? { ponto: 'Juízo', situacao: 'ok', trecho: null, comentario: `Endereçada a ${f.orgaoJulgador}.` }
      : { ponto: 'Juízo', situacao: 'atencao', trecho: null, comentario: `O juízo da ficha (${f.orgaoJulgador}) não aparece no texto. Confira o endereçamento.` });
  }

  // Campos e marcas por preencher.
  const pendentes = [...texto.matchAll(/\{\{[^}]*\}\}|\[(?:completar|preencher|inserir)[^\]]*\]|\bxxx+\b/gi)].map((m) => m[0]);
  pontos.push(pendentes.length
    ? { ponto: 'Campos por preencher', situacao: 'falta', trecho: [...new Set(pendentes)].slice(0, 5).join(' · '), comentario: `${pendentes.length} marca(s) de preenchimento ainda no texto.` }
    : { ponto: 'Campos por preencher', situacao: 'ok', trecho: null, comentario: 'Nenhuma marca de preenchimento sobrando.' });

  // Elementos do tipo de peça.
  const temPedido = /\b(requer|pede|pedido|pugna|postula)/.test(t);
  if (['peticao_inicial', 'contestacao', 'recurso', 'contrarrazoes', 'replica'].includes(f.tipoPeca)) {
    pontos.push(temPedido
      ? { ponto: 'Pedidos', situacao: 'ok', trecho: null, comentario: 'Há pedido ou requerimento.' }
      : { ponto: 'Pedidos', situacao: 'falta', trecho: null, comentario: 'Não achei o pedido ou o requerimento final.' });
  }
  if (f.tipoPeca === 'peticao_inicial') {
    pontos.push(/valor da causa/.test(t)
      ? { ponto: 'Valor da causa', situacao: 'ok', trecho: null, comentario: 'Informado (CPC, art. 319, V).' }
      : { ponto: 'Valor da causa', situacao: 'falta', trecho: null, comentario: 'A petição inicial precisa do valor da causa (CPC, art. 319, V).' });
  }
  if (!/_{5,}|\boab\b/.test(t)) {
    pontos.push({ ponto: 'Assinatura', situacao: 'atencao', trecho: null, comentario: 'Não achei a linha de assinatura nem o número da OAB.' });
  }
  return pontos;
}
