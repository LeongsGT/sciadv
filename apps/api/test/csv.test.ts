// A célula de CSV não pode virar fórmula na planilha de quem abre o arquivo.
import { describe, expect, it } from 'vitest';
import { celulaCsv, montarCsv } from '../src/csv.js';
import { gerarCsvDeLinhas } from '../src/equipe/importar-outros.js';
import { paraCsv } from '../src/relatorios/indicadores.js';
import { tabelaParaCsv } from '../src/documentos/ocr-posicoes.js';

describe('célula de CSV', () => {
  it('neutraliza o que a planilha trataria como fórmula', () => {
    // O caso que importa: um nome de parte digitado por gente de fora. Ao abrir no Excel, uma
    // célula começando com = é executada, e a fórmula pode buscar coisas fora da planilha.
    expect(celulaCsv('=HYPERLINK("http://exemplo.com","clique")')).toBe('"\'=HYPERLINK(""http://exemplo.com"",""clique"")"');
    for (const sinal of ['=', '+', '-', '@']) {
      expect(celulaCsv(`${sinal}CMD`).startsWith("'")).toBe(true);
    }
    // Tabulação e retorno de carro também abrem fórmula em algumas planilhas.
    expect(celulaCsv('\tSOMA(A1)')).toContain("'");
  });

  it('não estraga texto comum nem número negativo já formatado como texto', () => {
    expect(celulaCsv('Maria da Silva')).toBe('Maria da Silva');
    expect(celulaCsv(1234.5)).toBe('1234.5');
    expect(celulaCsv(null)).toBe('');
    expect(celulaCsv(undefined)).toBe('');
    // Um número negativo continua número, senão a coluna de valores do financeiro para de somar
    // na planilha de quem recebe. Fórmula é coisa de texto.
    expect(celulaCsv(-5)).toBe('-5');
    expect(celulaCsv(-1234.5)).toBe('-1234.5');
    // Já o mesmo sinal digitado por alguém, como texto, é neutralizado.
    expect(celulaCsv('-5+1')).toBe("'-5+1");
  });

  it('põe aspas por causa do separador certo, e só dele', () => {
    expect(celulaCsv('a;b')).toBe('a;b');
    expect(celulaCsv('a;b', ';')).toBe('"a;b"');
    expect(celulaCsv('a,b')).toBe('"a,b"');
    expect(celulaCsv('diz "oi"')).toBe('"diz ""oi"""');
    expect(celulaCsv('linha\nnova')).toBe('"linha\nnova"');
  });

  it('monta o arquivo com BOM, que é o que faz o Excel abrir os acentos certos', () => {
    expect(montarCsv(['a,b', '1,2'])).toBe('﻿a,b\r\n1,2\r\n');
  });
});

describe('os geradores de CSV do sistema usam a mesma proteção', () => {
  it('a exportação da migração não deixa passar fórmula', () => {
    const csv = gerarCsvDeLinhas([{ nome: '=1+1', obs: 'Linha "1"' }]);
    expect(csv).toContain("'=1+1");
  });

  it('o CSV para BI não deixa passar fórmula', () => {
    expect(paraCsv([{ a: '@SOMA' }])).toContain("'@SOMA");
  });

  it('a tabela reconhecida na foto não deixa passar fórmula', () => {
    // O texto vem de uma foto de documento: ninguém digitou aquilo com cuidado, e uma célula
    // reconhecida começando com = seria executada pela planilha de quem baixa.
    const csv = tabelaParaCsv({ linhas: [['Item', 'Valor'], ['=1+1', 'R$ 10,00']] });
    expect(csv).toContain("'=1+1");
    expect(csv.split('\r\n')[0]).toBe('Item;Valor');
  });
});
