// Fatura no formato que o cliente corporativo exige (backlog 388). Funções puras.
//
// LEDES 1998B é texto puro, separado por barra vertical, com um cabeçalho de nomes de campo e cada
// linha terminada em "[]". É o formato que os sistemas de gestão de escritórios externos (Serengeti,
// Legal Tracker, Onit) aceitam. Fora dele, quase todo cliente aceita uma planilha; as duas saem da
// mesma lista de horas, para não haver duas verdades.
//
// O que o SciAdv não inventa: o identificador do escritório (LAW_FIRM_ID), o do cliente (CLIENT_ID),
// o da pasta (CLIENT_MATTER_ID) e os códigos UTBMS de cada tipo de tarefa. São dados que o cliente
// entrega ao escritório no começo do contrato; sem eles o arquivo sai com o campo vazio, e a
// conferência avisa quais faltam em vez de deixar o cliente descobrir na recusa.

export interface LinhaFatura {
  data: string;                  // AAAA-MM-DD
  minutos: number;
  valorHora: number;
  descricao: string;
  timekeeperId: string;          // matrícula ou identificador de quem trabalhou
  timekeeperNome: string;
  timekeeperClasse: string;      // 'PT' (sócio), 'AS' (associado), 'PL' (estagiário)...
  utbmsTarefa: string | null;    // L110, L120...
  utbmsAtividade: string | null; // A101, A103...
}

export interface CabecalhoFatura {
  numero: string;
  dataFatura: string;            // AAAA-MM-DD
  de: string;                    // início do período
  ate: string;                   // fim do período
  descricao: string;
  lawFirmId: string | null;
  clientId: string | null;
  clientMatterId: string | null;
  lawFirmMatterId: string | null;
  moeda: string;
}

const CAMPOS = [
  'INVOICE_DATE', 'INVOICE_NUMBER', 'CLIENT_ID', 'LAW_FIRM_MATTER_ID', 'INVOICE_TOTAL',
  'BILLING_START_DATE', 'BILLING_END_DATE', 'INVOICE_DESCRIPTION', 'LINE_ITEM_NUMBER',
  'EXP/FEE/INV_ADJ_TYPE', 'LINE_ITEM_NUMBER_OF_UNITS', 'LINE_ITEM_ADJUSTMENT_AMOUNT',
  'LINE_ITEM_TOTAL', 'LINE_ITEM_DATE', 'LINE_ITEM_TASK_CODE', 'LINE_ITEM_EXPENSE_CODE',
  'LINE_ITEM_ACTIVITY_CODE', 'TIMEKEEPER_ID', 'LINE_ITEM_DESCRIPTION', 'LAW_FIRM_ID',
  'LINE_ITEM_UNIT_COST', 'TIMEKEEPER_NAME', 'TIMEKEEPER_CLASSIFICATION', 'CLIENT_MATTER_ID',
] as const;

const aaaammdd = (iso: string) => iso.slice(0, 10).replace(/-/g, '');
const centavos = (v: number) => Math.round(v * 100) / 100;
const duas = (v: number) => centavos(v).toFixed(2);
/** Horas com duas casas: é a unidade que o LEDES espera (0,25 = 15 minutos). */
export const horasDe = (minutos: number) => Math.round((minutos / 60) * 100) / 100;
/**
 * A barra vertical e a quebra de linha separam campos: não podem viajar dentro de um campo. Trocar
 * por espaço deixa sequências de espaço no texto que o cliente vai ler, então o espaço também é
 * normalizado aqui.
 */
const limpar = (s: string) => s.replace(/[|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();

export interface ResultadoLedes { arquivo: string; total: number; linhas: number; faltando: string[] }

export function gerarLedes1998B(cab: CabecalhoFatura, linhas: LinhaFatura[]): ResultadoLedes {
  const faltando: string[] = [];
  if (!cab.lawFirmId) faltando.push('o identificador do escritório (LAW_FIRM_ID), em Configurações → Faturamento');
  if (!cab.clientId) faltando.push('o código do cliente (CLIENT_ID), no cadastro dele');
  if (!cab.clientMatterId) faltando.push('o código da pasta do cliente (CLIENT_MATTER_ID), no cadastro dele');
  const semCodigo = linhas.filter((l) => !l.utbmsTarefa || !l.utbmsAtividade).length;
  if (semCodigo) faltando.push(`os códigos UTBMS de ${semCodigo} linha(s): cadastre em Produtividade → Peso das tarefas`);

  const totais = linhas.map((l) => centavos(horasDe(l.minutos) * l.valorHora));
  const total = centavos(totais.reduce((s, v) => s + v, 0));

  const corpo = linhas.map((l, i) => [
    aaaammdd(cab.dataFatura), cab.numero, cab.clientId ?? '', cab.lawFirmMatterId ?? '', duas(total),
    aaaammdd(cab.de), aaaammdd(cab.ate), limpar(cab.descricao), String(i + 1),
    'F', String(horasDe(l.minutos)), '0.00',
    duas(totais[i]!), aaaammdd(l.data), l.utbmsTarefa ?? '', '',
    l.utbmsAtividade ?? '', limpar(l.timekeeperId), limpar(l.descricao), cab.lawFirmId ?? '',
    duas(l.valorHora), limpar(l.timekeeperNome), limpar(l.timekeeperClasse), cab.clientMatterId ?? '',
  ].join('|'));

  // O formato pede a linha de versão, a de nomes de campo e uma linha por item, todas fechadas
  // com "[]" e terminadas em quebra de linha.
  const arquivo = ['LEDES1998B[]', `${CAMPOS.join('|')}[]`, ...corpo.map((l) => `${l}[]`)].join('\r\n').concat('\r\n');
  return { arquivo, total, linhas: linhas.length, faltando };
}

/** A mesma fatura em planilha, para o cliente que não usa LEDES. */
export function gerarPlanilhaFatura(cab: CabecalhoFatura, linhas: LinhaFatura[]): string {
  const campo = (v: string | number) => {
    const s = String(v);
    return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const cabecalho = ['Data', 'Profissional', 'Classificação', 'Código da tarefa', 'Código da atividade', 'Descrição', 'Horas', 'Valor da hora', 'Total'];
  const corpo = linhas.map((l) => [
    l.data.split('-').reverse().join('/'), l.timekeeperNome, l.timekeeperClasse,
    l.utbmsTarefa ?? '', l.utbmsAtividade ?? '', l.descricao,
    String(horasDe(l.minutos)).replace('.', ','), duas(l.valorHora).replace('.', ','),
    duas(horasDe(l.minutos) * l.valorHora).replace('.', ','),
  ]);
  const total = centavos(linhas.reduce((s, l) => s + horasDe(l.minutos) * l.valorHora, 0));
  const rodape = ['', '', '', '', '', 'Total', '', '', duas(total).replace('.', ',')];
  // Ponto e vírgula e BOM: é assim que o Excel em português abre sem pedir nada.
  return `﻿${[
    [`Fatura ${cab.numero}`, '', '', '', '', '', '', '', ''],
    [`Período de ${cab.de.split('-').reverse().join('/')} a ${cab.ate.split('-').reverse().join('/')}`, '', '', '', '', '', '', '', ''],
    [cab.descricao, '', '', '', '', '', '', '', ''],
    [],
    cabecalho, ...corpo, [], rodape,
  ].map((l) => l.map(campo).join(';')).join('\r\n')}\r\n`;
}
