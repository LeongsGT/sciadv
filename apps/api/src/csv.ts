// Uma célula de CSV, escrita de um jeito que o Excel e o LibreOffice tratem como texto.
//
// Não é só questão de pôr aspas em volta do que tem vírgula. Uma célula que começa com =, +, - ou @
// é lida como fórmula ao abrir a planilha: um nome de cliente gravado como
// =HYPERLINK("http://...") deixa de ser um nome e passa a ser algo que a planilha executa, puxando
// dados do arquivo para fora. Como o escritório exporta justamente texto digitado por gente de
// fora (nome de parte, histórico, comentário), toda célula de texto que comece com esses sinais
// recebe um apóstrofo na frente: a planilha mostra o texto como ele é e não executa nada.

/** Sinais que fazem a planilha tratar a célula como fórmula em vez de texto. */
const ABRE_FORMULA = /^[=+\-@\t\r]/;

/**
 * Prepara um valor para entrar em um CSV: neutraliza fórmula, dobra as aspas e põe aspas em volta
 * quando o texto tem o separador, aspas ou quebra de linha. `separador` é o que divide as colunas
 * do arquivo (vírgula na maioria, ponto e vírgula no CSV contábil).
 */
export function celulaCsv(v: unknown, separador = ','): string {
  if (v === null || v === undefined) return '';
  // Só texto vira fórmula. Um número negativo (-1234.5) tem de continuar número na planilha, senão
  // a coluna de valores do financeiro deixa de somar; por isso a neutralização olha o tipo, e não
  // apenas o primeiro caractere do que saiu formatado.
  const ehTexto = typeof v === 'string' || (typeof v === 'object' && !(v instanceof Date));
  let t = v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (ehTexto && ABRE_FORMULA.test(t)) t = `'${t}`;
  const precisaAspas = t.includes(separador) || /["\r\n]/.test(t);
  return precisaAspas ? `"${t.replace(/"/g, '""')}"` : t;
}

/** Monta o arquivo inteiro com BOM na frente, que é o que faz o Excel abrir os acentos certos. */
export function montarCsv(linhas: string[]): string {
  return `﻿${linhas.join('\r\n')}\r\n`;
}
