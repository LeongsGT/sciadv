// Boleto e Pix lidos por foto (backlog 403). Funções puras.
//
// O que a pessoa fotografa é o código de barras ou o QR Code. Daí sai o valor e o vencimento, que é
// o que ela digitaria. Nada aqui chama a internet: a linha digitável e o BR Code são auto-contidos,
// e o dígito verificador deixa recusar o que foi lido errado em vez de lançar um valor torto.
//
// Fontes:
// - Banco Central, Carta-Circular 3.598/2013 (código de barras de cobrança, 44 posições).
// - FEBRABAN: linha digitável de 47 dígitos, com DV de cada campo pelo módulo 10 e DV geral pelo 11.
// - Arrecadação (concessionárias e tributos): 48 dígitos, Manual de Arrecadação da FEBRABAN.
// - Banco Central: Manual do BR Code (padrão EMV®, com o CRC16 no fim).

export type Especie = 'cobranca' | 'arrecadacao';

export interface Boleto {
  especie: Especie;
  /** Código de barras de 44 dígitos, que é o que vale para pagar. */
  codigoBarras: string;
  linhaDigitavel: string;
  banco: string | null;
  valor: number | null;
  vencimento: string | null;     // AAAA-MM-DD
  /** O que o código traz além do valor e do vencimento, para quem quiser conferir. */
  carteiraENosso: string | null;
  avisos: string[];
}

const soDigitos = (t: string) => t.replace(/\D+/g, '');

/** Dígito verificador pelo módulo 10 (pesos 2 e 1 da direita para a esquerda, dobro somado em algarismos). */
export function modulo10(campo: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = campo.length - 1; i >= 0; i--) {
    const dobro = Number(campo[i]) * peso;
    soma += dobro > 9 ? dobro - 9 : dobro;
    peso = peso === 2 ? 1 : 2;
  }
  const resto = soma % 10;
  return resto === 0 ? 0 : 10 - resto;
}

/** DV do código de barras de cobrança: módulo 11 com pesos de 2 a 9; 0, 1 e 10 viram 1. */
export function modulo11Cobranca(campo: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = campo.length - 1; i >= 0; i--) {
    soma += Number(campo[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  // A regra é sobre o resto, e não sobre o resultado da subtração: resto 0 ou 1 dá DV 1. Escrever
  // "11 - resto, e se der 10 ou 11 usa 1" convida ao erro de deixar o 11 passar — e o 11 tem dois
  // algarismos, o que estraga o código inteiro em silêncio.
  const resto = soma % 11;
  return resto === 0 || resto === 1 ? 1 : 11 - resto;
}

/** DV dos blocos da arrecadação: módulo 10 quando o 3º dígito é 6 ou 7; módulo 11 quando é 8 ou 9. */
export function dvArrecadacao(bloco: string, moduloDez: boolean): number {
  if (moduloDez) return modulo10(bloco);
  let soma = 0;
  let peso = 2;
  for (let i = bloco.length - 1; i >= 0; i--) {
    soma += Number(bloco[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  if (resto === 0) return 0;
  if (resto === 1) return 0;
  return 11 - resto;
}

const BANCOS: Record<string, string> = {
  '001': 'Banco do Brasil', '033': 'Santander', '041': 'Banrisul', '070': 'BRB', '077': 'Inter',
  '104': 'Caixa Econômica Federal', '212': 'Banco Original', '237': 'Bradesco', '260': 'Nu Pagamentos',
  '336': 'C6 Bank', '341': 'Itaú', '389': 'Mercantil do Brasil', '422': 'Safra', '655': 'Votorantim',
  '745': 'Citibank', '748': 'Sicredi', '756': 'Sicoob',
};

// A data-base do fator de vencimento é 07/10/1997 (Banco Central). O fator tem 4 dígitos, então deu
// a volta: o dia 10000 depois da base é 22/02/2025, e naquele dia o fator voltou a 1000 (Banco
// Central, Comunicado 36.112). Por isso o fator é ambíguo: 1200 pode ser 20/12/2000 (ciclo antigo)
// ou 10/09/2025 (ciclo novo).
//
// Resolver isso sem uma data de referência é impossível, e chutar daria um vencimento 25 anos
// errado em silêncio. Então a data de referência é obrigatória, e a escolha é a candidata mais
// próxima dela — com aviso quando mesmo a mais próxima está longe.
const BASE_FATOR = Date.UTC(1997, 9, 7);
const DIA = 86_400_000;
const CICLO = 9000;

export interface Vencimento { data: string; ambiguo: boolean; aviso: string | null }

export function vencimentoDoFator(fator: number, hoje: string): Vencimento | null {
  if (!fator || fator < 1) return null;
  const referencia = Date.parse(`${hoje}T00:00:00Z`);
  const candidatas = [fator, fator + CICLO]
    .map((dias) => new Date(BASE_FATOR + dias * DIA))
    .map((d) => ({ data: d.toISOString().slice(0, 10), distancia: Math.abs(d.getTime() - referencia) }))
    .sort((a, b) => a.distancia - b.distancia);
  const escolhida = candidatas[0]!;
  const outra = candidatas[1]!;
  const anos = escolhida.distancia / (365 * DIA);
  // As duas candidatas ficam a 9000 dias uma da outra: só são as duas plausíveis se a referência
  // estiver no meio, o que não acontece na prática. O aviso é para o caso de o fator estar errado.
  return {
    data: escolhida.data,
    ambiguo: outra.distancia / (365 * DIA) < 5,
    aviso: anos > 5
      ? `O vencimento lido (${escolhida.data.split('-').reverse().join('/')}) está a mais de 5 anos de hoje. O fator de vencimento deu a volta em 22/02/2025 e é ambíguo; confira na face do boleto.`
      : null,
  };
}

/** O fator que o banco imprimiria para este vencimento, no ciclo em vigor. */
export function fatorDoVencimento(iso: string): number {
  const dias = Math.round((Date.parse(`${iso}T00:00:00Z`) - BASE_FATOR) / DIA);
  return dias >= 10_000 ? dias - CICLO : dias;
}

/** Linha digitável de cobrança (47 dígitos) → código de barras (44). */
export function linhaParaCodigo(linha: string): string {
  const d = soDigitos(linha);
  return d.slice(0, 4) + d.slice(32, 47) + d.slice(4, 9) + d.slice(10, 20) + d.slice(21, 31);
}

/** Código de barras de cobrança (44) → linha digitável (47), com os DV de cada campo. */
export function codigoParaLinha(codigo: string): string {
  const c1 = codigo.slice(0, 4) + codigo.slice(19, 24);
  const c2 = codigo.slice(24, 34);
  const c3 = codigo.slice(34, 44);
  return `${c1}${modulo10(c1)}${c2}${modulo10(c2)}${c3}${modulo10(c3)}${codigo[4]}${codigo.slice(5, 19)}`;
}

/**
 * Lê o que a pessoa fotografou ou colou: linha digitável, código de barras, com ou sem pontuação.
 * Recusa o que não fecha no dígito verificador, em vez de lançar um valor lido errado.
 */
export function lerBoleto(entrada: string, hoje: string): Boleto | { erro: string } {
  const d = soDigitos(entrada);
  if (d.length === 0) return { erro: 'Não achei números no que você mandou. Fotografe o código de barras ou cole a linha digitável.' };

  // Arrecadação (concessionária, tributo, FGTS): começa com 8 e tem 48 dígitos.
  if (d.length === 48 && d.startsWith('8')) return lerArrecadacao(d);
  if (d.length === 44 && d.startsWith('8')) return lerArrecadacao(codigoArrecadacaoParaLinha(d));

  if (d.length === 47) {
    const codigo = linhaParaCodigo(d);
    const avisos: string[] = [];
    // Confere os DV dos três campos e o DV geral: é o que separa "li errado" de "está certo".
    const campos: [string, string][] = [[d.slice(0, 9), d[9]!], [d.slice(10, 20), d[20]!], [d.slice(21, 31), d[31]!]];
    for (const [campo, dv] of campos) {
      if (String(modulo10(campo)) !== dv) {
        return { erro: 'A linha digitável não fecha no dígito verificador. Confira os números ou fotografe de novo.' };
      }
    }
    if (String(modulo11Cobranca(codigo.slice(0, 4) + codigo.slice(5))) !== codigo[4]) {
      return { erro: 'O dígito geral do boleto não fecha. Confira os números ou fotografe de novo.' };
    }
    return montarCobranca(codigo, d, avisos, hoje);
  }

  if (d.length === 44) return montarCobranca(d, codigoParaLinha(d), [], hoje);

  return {
    erro: `Li ${d.length} dígito(s). A linha digitável do boleto tem 47, a de contas de consumo e tributos tem 48. Fotografe o código inteiro, sem cortar as pontas.`,
  };
}

function montarCobranca(codigo: string, linha: string, avisos: string[], hoje: string): Boleto {
  const banco = BANCOS[codigo.slice(0, 3)] ?? null;
  if (!banco) avisos.push(`Banco ${codigo.slice(0, 3)} não está na lista de nomes do SciAdv; o pagamento não depende disso.`);
  const fator = Number(codigo.slice(5, 9));
  const vencimento = vencimentoDoFator(fator, hoje);
  if (!vencimento) avisos.push('Este boleto não traz vencimento no código (fator zero): confira na face dele.');
  if (vencimento?.aviso) avisos.push(vencimento.aviso);
  const centavos = Number(codigo.slice(9, 19));
  const valor = centavos > 0 ? centavos / 100 : null;
  if (valor === null) avisos.push('Este boleto não traz valor no código: é dos que a pessoa preenche na hora de pagar.');
  return {
    especie: 'cobranca',
    codigoBarras: codigo,
    linhaDigitavel: linha,
    banco,
    valor,
    vencimento: vencimento?.data ?? null,
    carteiraENosso: codigo.slice(19, 44),
    avisos,
  };
}

/** Código de barras de arrecadação (44) → linha digitável (48), com o DV de cada bloco. */
export function codigoArrecadacaoParaLinha(codigo: string): string {
  const moduloDez = codigo[2] === '6' || codigo[2] === '7';
  let linha = '';
  for (let i = 0; i < 4; i++) {
    const bloco = codigo.slice(i * 11, i * 11 + 11);
    linha += bloco + dvArrecadacao(bloco, moduloDez);
  }
  return linha;
}

function lerArrecadacao(linha: string): Boleto | { erro: string } {
  const d = soDigitos(linha);
  const codigo = [0, 1, 2, 3].map((i) => d.slice(i * 12, i * 12 + 11)).join('');
  const moduloDez = codigo[2] === '6' || codigo[2] === '7';
  for (let i = 0; i < 4; i++) {
    const bloco = d.slice(i * 12, i * 12 + 11);
    if (String(dvArrecadacao(bloco, moduloDez)) !== d[i * 12 + 11]) {
      return { erro: 'O código de arrecadação não fecha no dígito verificador. Confira os números ou fotografe de novo.' };
    }
  }
  const avisos: string[] = [];
  // No código de arrecadação, as posições 5 a 15 são o valor em centavos; o vencimento não vem.
  const centavos = Number(codigo.slice(4, 15));
  const valor = centavos > 0 ? centavos / 100 : null;
  if (valor === null) avisos.push('Este código não traz valor: é dos que a pessoa preenche na hora de pagar.');
  avisos.push('Conta de consumo e tributo não traz vencimento no código: informe o vencimento à mão.');
  return {
    especie: 'arrecadacao',
    codigoBarras: codigo,
    linhaDigitavel: d,
    banco: null,
    valor,
    vencimento: null,
    carteiraENosso: null,
    avisos,
  };
}

// --- Pix: o BR Code lido do QR Code ou colado (403) ---------------------------------------------

export interface PixLido {
  chave: string | null;
  nome: string | null;
  cidade: string | null;
  valor: number | null;
  txid: string | null;
  /** Pix de cobrança com vencimento vem por URL, e aí o código não traz o valor. */
  url: string | null;
  avisos: string[];
}

/** Lê os campos do BR Code (padrão EMV: id de 2 dígitos, tamanho de 2, valor). */
export function lerCamposEmv(t: string): Map<string, string> {
  const campos = new Map<string, string>();
  let i = 0;
  while (i + 4 <= t.length) {
    const id = t.slice(i, i + 2);
    const tamanho = Number(t.slice(i + 2, i + 4));
    if (!/^\d{2}$/.test(id) || !Number.isInteger(tamanho) || tamanho < 0) break;
    campos.set(id, t.slice(i + 4, i + 4 + tamanho));
    i += 4 + tamanho;
  }
  return campos;
}

/** CRC16-CCITT, igual ao de pix.ts: aqui serve para conferir o que foi lido. */
function crc16(t: string): string {
  let crc = 0xffff;
  for (const ch of t) {
    crc ^= ch.charCodeAt(0) << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function lerPix(entrada: string): PixLido | { erro: string } {
  const t = entrada.trim();
  if (!t.startsWith('000201')) {
    return { erro: 'Isto não parece um código Pix. O "copia e cola" do Pix começa com 000201.' };
  }
  const semCrc = t.slice(0, -4);
  const crcLido = t.slice(-4).toUpperCase();
  if (!semCrc.endsWith('6304')) {
    return { erro: 'O código Pix está incompleto: falta o fim dele. Fotografe o QR Code inteiro.' };
  }
  if (crc16(semCrc) !== crcLido) {
    return { erro: 'O código Pix não fecha na conferência final (CRC). Fotografe de novo ou cole o código completo.' };
  }

  const campos = lerCamposEmv(t);
  const conta = lerCamposEmv(campos.get('26') ?? '');
  const avisos: string[] = [];
  const valorTexto = campos.get('54');
  const lido = valorTexto ? Number(valorTexto) : null;
  if (lido !== null && !Number.isFinite(lido)) return { erro: 'O valor dentro do código Pix não é um número.' };
  // Zero no campo 54 é o mesmo que não ter valor: é o Pix em que a pessoa digita quanto vai pagar.
  const valor = lido === null || lido === 0 ? null : lido;
  const url = conta.get('25') ?? null;
  if (url) avisos.push('Pix com vencimento: o valor e a data estão no endereço do banco, não no código. Confira no aplicativo antes de pagar.');
  if (valor === null && !url) avisos.push('Este Pix não traz valor: é dos que a pessoa digita na hora de pagar.');

  return {
    chave: conta.get('01') ?? null,
    nome: campos.get('59') ?? null,
    cidade: campos.get('60') ?? null,
    valor: valor === null ? null : Math.round(valor * 100) / 100,
    txid: lerCamposEmv(campos.get('62') ?? '').get('05') ?? null,
    url,
    avisos,
  };
}

/**
 * O que a foto do boleto ou do Pix vira na conta a pagar.
 * Devolve o que dá para preencher; o resto a pessoa completa, e a tela diz o que falta.
 */
export interface ContaAPagarLida {
  tipo: 'boleto' | 'arrecadacao' | 'pix';
  valor: number | null;
  vencimento: string | null;
  descricao: string;
  codigo: string;
  avisos: string[];
}

export function contaAPagarDe(entrada: string, hoje: string): ContaAPagarLida | { erro: string } {
  const t = entrada.trim();
  if (t.startsWith('000201')) {
    const p = lerPix(t);
    if ('erro' in p) return p;
    return {
      tipo: 'pix',
      valor: p.valor,
      vencimento: null,
      descricao: `Pix para ${p.nome ?? p.chave ?? 'destinatário não informado'}`,
      codigo: t,
      avisos: [...p.avisos, 'O Pix não traz vencimento: informe quando pretende pagar.'],
    };
  }
  const b = lerBoleto(t, hoje);
  if ('erro' in b) return b;
  return {
    tipo: b.especie === 'cobranca' ? 'boleto' : 'arrecadacao',
    valor: b.valor,
    vencimento: b.vencimento,
    descricao: b.especie === 'cobranca'
      ? `Boleto ${b.banco ? `do ${b.banco}` : `do banco ${b.codigoBarras.slice(0, 3)}`}`
      : 'Conta de consumo ou tributo',
    codigo: b.linhaDigitavel,
    avisos: b.avisos,
  };
}
