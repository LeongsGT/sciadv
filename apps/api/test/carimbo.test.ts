import { describe, expect, it } from 'vitest';
import {
  type PadraoCarimbo, PADROES_CARIMBO, carimbosDe, conferirPadrao, larguraAproximada,
} from '../src/processos/carimbo.js';

// Numeração e carimbo de páginas na juntada (backlog 431): as contas, sem pdf-lib.

const A4 = { largura: 595.28, altura: 841.89 };
const A4_PAISAGEM = { largura: 841.89, altura: 595.28 };

const padrao = (mudancas: Partial<PadraoCarimbo> = {}): PadraoCarimbo =>
  ({ ...PADROES_CARIMBO.pagina_n_de_m!, ...mudancas });

const paginas = (quantas: number) => Array.from({ length: quantas }, () => ({ ...A4 }));

describe('o número da folha não é o índice da página', () => {
  it('primeiroNumero desloca a numeração inteira, para continuar de uma juntada anterior', () => {
    const r = carimbosDe(paginas(3), padrao({ primeiroNumero: 48 }));
    expect(r.map((c) => c.pagina)).toEqual([1, 2, 3]);
    // {total} é quantas folhas esta juntada numerou — três —, e não o número da última. Dizer
    // "Página 48 de 50" aqui faria o leitor entender que o arquivo tem 50 páginas.
    expect(r.map((c) => c.texto)).toEqual(['Página 48 de 3', 'Página 49 de 3', 'Página 50 de 3']);
  });

  it('{ultimo} é para quem quer o número da última folha, e não a contagem', () => {
    const r = carimbosDe(paginas(3), padrao({ primeiroNumero: 48, formato: 'fls. {n} de {ultimo}' }));
    expect(r.map((c) => c.texto)).toEqual(['fls. 48 de 50', 'fls. 49 de 50', 'fls. 50 de 50']);
  });

  it('página pulada não consome número: a primeira peça depois da capa e do índice é a folha 1', () => {
    const r = carimbosDe(paginas(5), padrao({ pularPaginas: [1, 2] }));
    expect(r).toHaveLength(3);
    // O carimbo está nas páginas 3, 4 e 5 do arquivo, mas elas são as folhas 1, 2 e 3.
    expect(r.map((c) => c.pagina)).toEqual([3, 4, 5]);
    expect(r.map((c) => c.texto)).toEqual(['Página 1 de 3', 'Página 2 de 3', 'Página 3 de 3']);
  });

  it('o total conta as folhas numeradas, não as páginas do arquivo', () => {
    const r = carimbosDe(paginas(12), padrao({ pularPaginas: [1, 2] }));
    expect(r[r.length - 1]!.texto).toBe('Página 10 de 10');
  });

  it('pular no meio da juntada não abre buraco na numeração', () => {
    const r = carimbosDe(paginas(4), padrao({ pularPaginas: [3] }));
    expect(r.map((c) => [c.pagina, c.texto])).toEqual([
      [1, 'Página 1 de 3'], [2, 'Página 2 de 3'], [4, 'Página 3 de 3'],
    ]);
  });

  it('pular e deslocar ao mesmo tempo continua coerente', () => {
    const r = carimbosDe(paginas(4), padrao({ primeiroNumero: 10, pularPaginas: [1], formato: 'fls. {n} de {ultimo} ({total} nesta juntada)' }));
    // A capa é pulada e não consome número: três folhas numeradas, de 10 a 12.
    expect(r.map((c) => c.pagina)).toEqual([2, 3, 4]);
    expect(r.map((c) => c.texto)).toEqual([
      'fls. 10 de 12 (3 nesta juntada)', 'fls. 11 de 12 (3 nesta juntada)', 'fls. 12 de 12 (3 nesta juntada)',
    ]);
  });

  it('{inicio} guarda de onde a juntada partiu, mesmo nas folhas seguintes', () => {
    const r = carimbosDe(paginas(2), padrao({ formato: 'fls. {inicio}-{ultimo} (esta: {n})', primeiroNumero: 7 }));
    expect(r[1]!.texto).toBe('fls. 7-8 (esta: 8)');
  });

  it('PDF com todas as páginas puladas não carimba nada, e não quebra', () => {
    expect(carimbosDe(paginas(2), padrao({ pularPaginas: [1, 2] }))).toEqual([]);
    expect(carimbosDe([], padrao())).toEqual([]);
  });
});

describe('a posição respeita a página em que o carimbo está', () => {
  it('à direita, o x sai da largura daquela página e não de uma A4 fixa', () => {
    const p = padrao();
    const r = carimbosDe([A4, A4_PAISAGEM], p);
    const largura = larguraAproximada(r[0]!.texto, p.tamanhoFonte);
    expect(r[0]!.x).toBeCloseTo(A4.largura - p.margem - largura, 6);
    expect(r[1]!.x).toBeCloseTo(A4_PAISAGEM.largura - p.margem - larguraAproximada(r[1]!.texto, p.tamanhoFonte), 6);
    // A planta em paisagem é mais larga: o carimbo dela fica mais à direita, não no mesmo x.
    expect(r[1]!.x).toBeGreaterThan(r[0]!.x + 200);
  });

  it('centralizado é o centro daquela página', () => {
    const p = padrao({ canto: 'inferior_centro' });
    const r = carimbosDe([A4, A4_PAISAGEM], p);
    const meio = (c: { texto: string; x: number }, pag: typeof A4) =>
      c.x + larguraAproximada(c.texto, p.tamanhoFonte) / 2 - pag.largura / 2;
    expect(meio(r[0]!, A4)).toBeCloseTo(0, 6);
    expect(meio(r[1]!, A4_PAISAGEM)).toBeCloseTo(0, 6);
  });

  it('à esquerda o x é a margem, em qualquer tamanho de página', () => {
    const r = carimbosDe([A4, A4_PAISAGEM], padrao({ canto: 'inferior_esquerdo', margem: 20 }));
    expect(r.map((c) => c.x)).toEqual([20, 20]);
  });

  it('em cima, o y sai da altura daquela página e a letra inteira cabe no papel', () => {
    const p = padrao({ canto: 'superior_direito', margem: 16 });
    const r = carimbosDe([A4, A4_PAISAGEM], p);
    expect(r[0]!.y).toBeCloseTo(A4.altura - 16 - p.tamanhoFonte, 6);
    expect(r[1]!.y).toBeCloseTo(A4_PAISAGEM.altura - 16 - p.tamanhoFonte, 6);
    expect(r[0]!.y + p.tamanhoFonte).toBeLessThanOrEqual(A4.altura);
  });

  it('embaixo, o y é a margem (origem do PDF é o canto inferior esquerdo)', () => {
    expect(carimbosDe([A4], padrao({ margem: 16 }))[0]!.y).toBe(16);
  });
});

describe('o carimbo nunca sai da página', () => {
  it('texto que não cabe na margem pedida é empurrado para dentro', () => {
    const p = padrao({ formato: 'Processo 1234567-89.2026.8.26.0100 — folha {n} de {total}', tamanhoFonte: 12, margem: 10 });
    const estreita = { largura: 180, altura: 300 };
    const [c] = carimbosDe([estreita], p);
    expect(c!.x).toBe(0);
    // Não cabe nem sem margem, mas o que cabe começa na borda e não em x negativo: carimbo em x
    // negativo é carimbo que o leitor de PDF simplesmente não mostra.
    expect(c!.x).toBeGreaterThanOrEqual(0);
  });

  it('margem maior que a própria página não joga o carimbo fora dela', () => {
    const p = padrao({ margem: 500, canto: 'superior_esquerdo' });
    const [c] = carimbosDe([{ largura: 200, altura: 200 }], p);
    expect(c!.x).toBeGreaterThanOrEqual(0);
    expect(c!.y).toBeGreaterThanOrEqual(0);
    expect(c!.y + p.tamanhoFonte).toBeLessThanOrEqual(200);
  });

  it('em toda página de toda juntada, o texto fica dentro das bordas', () => {
    const mistura = [A4, A4_PAISAGEM, { largura: 419.53, altura: 595.28 }, { largura: 1190.55, altura: 841.89 }];
    for (const canto of ['inferior_direito', 'inferior_esquerdo', 'inferior_centro', 'superior_direito', 'superior_esquerdo'] as const) {
      const p = padrao({ canto, prefixo: 'Horizonte Advogados', formato: '{prefixo} — fl. {n}/{total}' });
      for (const c of carimbosDe(mistura, p)) {
        const pag = mistura[c.pagina - 1]!;
        expect(c.x).toBeGreaterThanOrEqual(0);
        expect(c.x + larguraAproximada(c.texto, p.tamanhoFonte)).toBeLessThanOrEqual(pag.largura + 1e-6);
        expect(c.y).toBeGreaterThanOrEqual(0);
        expect(c.y + p.tamanhoFonte).toBeLessThanOrEqual(pag.altura + 1e-6);
      }
    }
  });
});

describe('campo desconhecido no formato é erro de cadastro, e não texto no PDF', () => {
  it('a mensagem diz qual campo não existe e quais existem', () => {
    const problemas = conferirPadrao(padrao({ formato: 'Página {n} de {xyz}' }));
    expect(problemas.join(' ')).toContain('O campo {xyz} não existe');
    expect(problemas.join(' ')).toContain('{n}, {total}, {ultimo}, {inicio}, {prefixo}');
  });

  it('o carimbo não é gerado com "{xyz}" impresso: a geração para', () => {
    // Juntada protocolada com "{xyz}" no rodapé é erro que ninguém desfaz depois.
    expect(() => carimbosDe(paginas(1), padrao({ formato: 'Página {n} de {xyz}' })))
      .toThrowError(/O campo \{xyz\} não existe/);
  });

  it('padrão bem cadastrado não tem problema nenhum, inclusive os de partida', () => {
    for (const p of Object.values(PADROES_CARIMBO)) expect(conferirPadrao(p)).toEqual([]);
    expect(conferirPadrao(padrao({ formato: '{prefixo} fl. {n}', prefixo: 'Horizonte' }))).toEqual([]);
  });

  it('{prefixo} no formato sem prefixo preenchido é apontado', () => {
    expect(conferirPadrao(padrao({ formato: '{prefixo} fl. {n}', prefixo: null })).join(' '))
      .toContain('o prefixo não está preenchido');
  });

  it('formato sem {n} é apontado: todas as folhas sairiam iguais', () => {
    expect(conferirPadrao(padrao({ formato: 'Horizonte Advogados' })).join(' ')).toContain('não usa {n}');
  });

  it('canto, margem, fonte, primeiro número e páginas a pular são conferidos em português', () => {
    const problemas = conferirPadrao({
      formato: 'fl. {n}', canto: 'meio_do_nada' as never, margem: -1, tamanhoFonte: 0,
      primeiroNumero: 0, pularPaginas: [0, 2, 2], prefixo: null,
    });
    const tudo = problemas.join(' | ');
    expect(tudo).toContain('não existe');
    expect(tudo).toContain('margem');
    expect(tudo).toContain('tamanho da fonte');
    expect(tudo).toContain('primeiro número');
    expect(tudo).toContain('Páginas a pular inválidas: 0');
    expect(tudo).toContain('repetida(s) na lista de pular: 2');
  });

  it('fonte minúscula é apontada mesmo sendo um número válido', () => {
    expect(conferirPadrao(padrao({ tamanhoFonte: 4 })).join(' ')).toContain('ilegível');
  });

  it('cadastro vazio não passa em silêncio', () => {
    expect(conferirPadrao({}).length).toBeGreaterThan(3);
  });
});

describe('largura aproximada do texto em Helvetica', () => {
  it('é monotônica: acrescentar caractere nunca encurta', () => {
    let anterior = 0;
    for (const t of ['', 'f', 'fl', 'fl.', 'fl. ', 'fl. 1', 'fl. 12', 'fl. 12 de 300']) {
      const w = larguraAproximada(t, 10);
      expect(w).toBeGreaterThanOrEqual(anterior);
      anterior = w;
    }
  });

  it('cresce junto com o tamanho da fonte, na mesma proporção', () => {
    expect(larguraAproximada('Página 1 de 9', 16)).toBeCloseTo(larguraAproximada('Página 1 de 9', 8) * 2, 6);
  });

  it('fica razoável para Helvetica: nem metade nem o dobro do real', () => {
    // "Página 12 de 300" em 8 pt mede algo em torno de 60 pt. É aproximação (não temos a fonte
    // aqui), então o teste afirma a ordem de grandeza, não um número exato.
    const w = larguraAproximada('Página 12 de 300', 8);
    expect(w).toBeGreaterThan(45);
    expect(w).toBeLessThan(80);
  });

  it('acentuada e caractere fora da tabela contam largura, e não zero', () => {
    expect(larguraAproximada('á', 10)).toBeGreaterThan(0);
    expect(larguraAproximada('—', 10)).toBeGreaterThan(0);
  });

  it('texto vazio não tem largura', () => {
    expect(larguraAproximada('', 10)).toBe(0);
  });
});
