// Comparação de duas versões de um documento (backlog 163), pelo texto extraído, parágrafo a
// parágrafo. Sem banco: testada em documentos2.test.ts.

export type TrechoComparado = { tipo: 'igual' | 'incluido' | 'removido'; texto: string };

const LIMITE_CELULAS = 4_000_000;

const paragrafos = (t: string) => t.replace(/\r/g, '').split(/\n+/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);

/**
 * Diferença por maior subsequência comum, depois de tirar o começo e o fim iguais. Textos muito
 * grandes e muito diferentes caem num modo simples (o miolo inteiro removido e incluído), para não
 * travar o servidor.
 */
export function compararTextos(antes: string, depois: string): { trechos: TrechoComparado[]; incluidos: number; removidos: number; simplificado: boolean } {
  const a = paragrafos(antes);
  const b = paragrafos(depois);
  let ini = 0;
  while (ini < a.length && ini < b.length && a[ini] === b[ini]) ini++;
  let fimA = a.length;
  let fimB = b.length;
  while (fimA > ini && fimB > ini && a[fimA - 1] === b[fimB - 1]) { fimA--; fimB--; }
  const meioA = a.slice(ini, fimA);
  const meioB = b.slice(ini, fimB);
  const meio: TrechoComparado[] = [];
  let simplificado = false;
  const n = meioA.length;
  const m = meioB.length;
  if (n * m > LIMITE_CELULAS) {
    simplificado = true;
    meio.push(...meioA.map((texto) => ({ tipo: 'removido' as const, texto })), ...meioB.map((texto) => ({ tipo: 'incluido' as const, texto })));
  } else if (n && m) {
    // tabela[i][j] = tamanho da maior subsequência comum de meioA[i..] e meioB[j..]
    const tabela = new Uint32Array((n + 1) * (m + 1));
    const em = (i: number, j: number) => tabela[i * (m + 1) + j]!;
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        tabela[i * (m + 1) + j] = meioA[i] === meioB[j] ? em(i + 1, j + 1) + 1 : Math.max(em(i + 1, j), em(i, j + 1));
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (meioA[i] === meioB[j]) { meio.push({ tipo: 'igual', texto: meioA[i]! }); i++; j++; }
      else if (em(i + 1, j) >= em(i, j + 1)) meio.push({ tipo: 'removido', texto: meioA[i++]! });
      else meio.push({ tipo: 'incluido', texto: meioB[j++]! });
    }
    while (i < n) meio.push({ tipo: 'removido', texto: meioA[i++]! });
    while (j < m) meio.push({ tipo: 'incluido', texto: meioB[j++]! });
  } else {
    meio.push(...meioA.map((texto) => ({ tipo: 'removido' as const, texto })), ...meioB.map((texto) => ({ tipo: 'incluido' as const, texto })));
  }
  const trechos: TrechoComparado[] = [
    ...a.slice(0, ini).map((texto) => ({ tipo: 'igual' as const, texto })),
    ...meio,
    ...a.slice(fimA).map((texto) => ({ tipo: 'igual' as const, texto })),
  ];
  return {
    trechos,
    incluidos: trechos.filter((t) => t.tipo === 'incluido').length,
    removidos: trechos.filter((t) => t.tipo === 'removido').length,
    simplificado,
  };
}

/** Para a tela: os trechos iguais longe das mudanças viram "… N parágrafos iguais …". */
export function resumirIguais(trechos: TrechoComparado[], contexto = 2): (TrechoComparado | { tipo: 'omitido'; quantidade: number })[] {
  const perto = trechos.map((_, i) => trechos.slice(Math.max(0, i - contexto), i + contexto + 1).some((t) => t.tipo !== 'igual'));
  const saida: (TrechoComparado | { tipo: 'omitido'; quantidade: number })[] = [];
  for (let i = 0; i < trechos.length; i++) {
    if (perto[i]) { saida.push(trechos[i]!); continue; }
    const ultimo = saida[saida.length - 1];
    if (ultimo?.tipo === 'omitido') ultimo.quantidade++;
    else saida.push({ tipo: 'omitido', quantidade: 1 });
  }
  return saida;
}
