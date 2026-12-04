// Leitura do extrato bancário em OFX (backlog 171): o formato antigo (SGML, sem tags de fechamento,
// o mais comum nos bancos brasileiros) e o novo (XML). Sem banco: testado em financeiro2.test.ts.

export interface ItemOfx { fitid: string; data: string; valor: number; descricao: string; tipo: string }
export interface ExtratoOfx { conta: string; inicio: string | null; fim: string | null; saldo: number | null; itens: ItemOfx[] }

/** Texto do arquivo: Windows-1252 quando o cabeçalho diz (ou quando não é UTF-8 válido). */
export function decodificarOfx(dados: Buffer): string {
  const cabeca = dados.subarray(0, 400).toString('latin1');
  if (/CHARSET:\s*(1252|ISO-8859-1|8859-1)/i.test(cabeca) || /encoding="(windows-1252|iso-8859-1)"/i.test(cabeca)) return dados.toString('latin1');
  const utf8 = dados.toString('utf8');
  return utf8.includes('�') ? dados.toString('latin1') : utf8;
}

/** Valor da tag no trecho: <TAG>valor (SGML) ou <TAG>valor</TAG> (XML). */
function tag(trecho: string, nome: string): string | null {
  const m = new RegExp(`<${nome}>\\s*([^<\\r\\n]*)`, 'i').exec(trecho);
  const v = m?.[1]?.trim();
  return v ? v.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') : null;
}

/** 20261203120000[-3:BRT] → 2026-12-03 */
function dataOfx(v: string | null): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(v ?? '');
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** "1.234,56" (alguns bancos) ou "1234.56" (padrão). */
function numeroOfx(v: string | null): number | null {
  if (!v) return null;
  const t = v.replace(/\s/g, '');
  const n = Number(/,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

export function lerOfx(texto: string): ExtratoOfx {
  if (!/<OFX>/i.test(texto)) throw new Error('O arquivo não é um extrato OFX. No site do banco, exporte o extrato em "OFX" ou "Money".');
  const banco = tag(texto, 'BANKID') ?? tag(texto, 'ORG') ?? '';
  const agencia = tag(texto, 'BRANCHID') ?? '';
  const conta = tag(texto, 'ACCTID') ?? 'conta';
  const itens: ItemOfx[] = [];
  const blocos = texto.split(/<STMTTRN>/i).slice(1).map((b) => b.split(/<\/STMTTRN>|<\/BANKTRANLIST>/i)[0]!);
  for (const b of blocos) {
    const data = dataOfx(tag(b, 'DTPOSTED'));
    const valor = numeroOfx(tag(b, 'TRNAMT'));
    if (!data || valor === null || valor === 0) continue;
    const descricao = [tag(b, 'NAME'), tag(b, 'MEMO')].filter((x, i, a): x is string => !!x && a.indexOf(x) === i).join(' · ');
    // Alguns bancos repetem o FITID; data, valor e descrição completam a identificação.
    const fitid = tag(b, 'FITID') ?? `${data}:${valor}:${descricao}`.slice(0, 255);
    itens.push({ fitid: fitid.slice(0, 255), data, valor, descricao: descricao.slice(0, 300), tipo: (tag(b, 'TRNTYPE') ?? '').toUpperCase() });
  }
  const vistos = new Map<string, number>();
  for (const i of itens) {
    const n = vistos.get(i.fitid) ?? 0;
    vistos.set(i.fitid, n + 1);
    if (n) i.fitid = `${i.fitid}#${n + 1}`.slice(0, 255);
  }
  const saldo = /<LEDGERBAL>([\s\S]*?)(<\/LEDGERBAL>|<AVAILBAL>|<\/STMTRS>)/i.exec(texto)?.[1];
  return {
    conta: [banco, agencia, conta].filter(Boolean).join('/').slice(0, 80),
    inicio: dataOfx(tag(texto, 'DTSTART')), fim: dataOfx(tag(texto, 'DTEND')),
    saldo: saldo ? numeroOfx(tag(saldo, 'BALAMT')) : null,
    itens,
  };
}
