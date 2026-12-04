// Unidades do bloco Financeiro: OFX e conciliação (171), DRE e fluxo projetado (172), régua de
// cobrança (174), rateio por centro de custo (176) e exportação para o contador (178). Sem banco.
import { describe, expect, it } from 'vitest';
import { conciliacaoAutomatica, csvContabil, mesesAPartir, montarDre, projetarFluxo, ratear, sugerirConciliacao, validarRateio } from '../src/financeiro/analise.js';
import { decodificarOfx, lerOfx } from '../src/financeiro/ofx.js';
import { lerRegua, passoDeHoje, textoLembrete } from '../src/financeiro/regua.js';

const OFX_SGML = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
ENCODING:USASCII
CHARSET:1252

<OFX>
<BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL
<BANKACCTFROM><BANKID>0341<BRANCHID>1234<ACCTID>56789-0<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20261101<DTEND>20261130
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261105120000[-3:BRT]<TRNAMT>1500.00<FITID>A1<MEMO>PIX RECEBIDO MARCOS OLIVEIRA
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261106<TRNAMT>-35,90<FITID>A2<NAME>TARIFA PACOTE
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261106<TRNAMT>-35,90<FITID>A2<NAME>TARIFA PACOTE
</BANKTRANLIST><LEDGERBAL><BALAMT>10464.10<DTASOF>20261130</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

describe('extrato OFX', () => {
  it('lê o SGML dos bancos brasileiros, vírgula decimal e FITID repetido', () => {
    const e = lerOfx(OFX_SGML);
    expect(e).toMatchObject({ conta: '0341/1234/56789-0', inicio: '2026-11-01', fim: '2026-11-30', saldo: 10464.1 });
    expect(e.itens).toEqual([
      { fitid: 'A1', data: '2026-11-05', valor: 1500, descricao: 'PIX RECEBIDO MARCOS OLIVEIRA', tipo: 'CREDIT' },
      { fitid: 'A2', data: '2026-11-06', valor: -35.9, descricao: 'TARIFA PACOTE', tipo: 'DEBIT' },
      { fitid: 'A2#2', data: '2026-11-06', valor: -35.9, descricao: 'TARIFA PACOTE', tipo: 'DEBIT' },
    ]);
  });

  it('lê o OFX em XML e o texto em Windows-1252; recusa o que não é OFX', () => {
    const xml = '<?xml version="1.0" encoding="UTF-8"?><OFX><BANKACCTFROM><BANKID>001</BANKID><ACCTID>9</ACCTID></BANKACCTFROM>'
      + '<STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20261201</DTPOSTED><TRNAMT>10.5</TRNAMT><FITID>x</FITID><MEMO>Depósito &amp; cia</MEMO></STMTTRN></OFX>';
    expect(lerOfx(xml).itens).toEqual([{ fitid: 'x', data: '2026-12-01', valor: 10.5, descricao: 'Depósito & cia', tipo: 'CREDIT' }]);
    expect(decodificarOfx(Buffer.from('CHARSET:1252\n<OFX><MEMO>Pagamento João', 'latin1'))).toContain('João');
    expect(() => lerOfx('data,valor\n2026-01-01,10')).toThrow(/não é um extrato OFX/);
  });
});

describe('conciliação', () => {
  const candidatos = [
    { id: 'r1', natureza: 'receita' as const, valor: 1500, vencimento: '2026-11-05', pago_em: null, valor_pago: null, descricao: 'Honorários', pessoa: 'Marcos Oliveira' },
    { id: 'r2', natureza: 'receita' as const, valor: 1500, vencimento: '2026-12-20', pago_em: null, valor_pago: null, descricao: 'Honorários', pessoa: 'Ana Souza' },
    { id: 'r3', natureza: 'receita' as const, valor: 900, vencimento: '2026-11-05', pago_em: null, valor_pago: null, descricao: 'Outro', pessoa: 'Marcos Oliveira' },
    { id: 'd1', natureza: 'despesa' as const, valor: 35.9, vencimento: '2026-11-01', pago_em: '2026-11-06', valor_pago: 35.9, descricao: 'Tarifa', pessoa: null },
  ];

  it('valor exato, data perto e nome do cliente ordenam as sugestões', () => {
    const s = sugerirConciliacao({ data: '2026-11-05', valor: 1500, descricao: 'PIX RECEBIDO MARCOS OLIVEIRA' }, candidatos);
    expect(s.map((x) => x.id)).toEqual(['r1', 'r2']);
    expect(s[0]!.motivo).toBe('mesmo valor, perto do vencimento, nome do cliente no extrato');
    expect(conciliacaoAutomatica(s)).toBeNull(); // em aberto: a pessoa confirma
  });

  it('casa sozinho só o que já foi baixado com o mesmo valor e data', () => {
    const s = sugerirConciliacao({ data: '2026-11-06', valor: -35.9, descricao: 'TARIFA' }, candidatos);
    expect(s).toEqual([expect.objectContaining({ id: 'd1', jaBaixado: true })]);
    expect(conciliacaoAutomatica(s)).toBe('d1');
  });
});

describe('DRE e fluxo projetado', () => {
  it('DRE por mês e categoria, com resultado', () => {
    const meses = mesesAPartir('2026-11', 2);
    expect(meses).toEqual(['2026-11', '2026-12']);
    const d = montarDre([
      { natureza: 'receita', categoria: 'honorarios', valor: 1000.1, mes: '2026-11' },
      { natureza: 'receita', categoria: 'honorarios', valor: 0.2, mes: '2026-11' },
      { natureza: 'despesa', categoria: 'aluguel', valor: 400, mes: '2026-12' },
      { natureza: 'despesa', categoria: 'aluguel', valor: 1, mes: '2027-01' },
    ], meses);
    expect(d.receitas).toEqual([{ natureza: 'receita', categoria: 'honorarios', porMes: [1000.3, 0], total: 1000.3 }]);
    expect(d.resultado).toEqual([1000.3, -400]);
  });

  it('projeção: vencidos no 1º mês, mensalidades não lançadas, êxito ponderado e despesas fixas estimadas', () => {
    const meses = mesesAPartir('2026-12', 3);
    const f = projetarFluxo(meses, {
      abertos: [
        { natureza: 'receita', valor: 300, mes: '2026-10', vencido: true },
        { natureza: 'receita', valor: 1000, mes: '2026-12', vencido: false },
        { natureza: 'despesa', valor: 200, mes: '2027-01', vencido: false },
      ],
      mensais: [{ valor: 500, mesesLancados: ['2026-12'], ate: '2027-01' }],
      previstos: [{ valor: 10000, chance: 30, mes: '2027-02' }, { valor: 999, chance: null, mes: null }],
      fixasUltimos3Meses: 150, saldoInicial: 1000,
    });
    expect(f.entradas).toEqual([1300, 0, 0]);
    expect(f.mensalidades).toEqual([0, 500, 0]);
    expect(f.exito).toEqual([0, 0, 3000]);
    expect(f.saidas).toEqual([0, 200, 0]);
    expect(f.fixasEstimadas).toEqual([150, 0, 150]);
    expect(f.saldo).toEqual([2150, 2450, 5300]);
  });
});

describe('régua de cobrança', () => {
  it('só o passo mais recente, até 2 dias de atraso', () => {
    const dias = lerRegua({ ativa: true, dias: [10, -3, 0, 3, 'x', 500] }).dias;
    expect(dias).toEqual([-3, 0, 3, 10]);
    expect(passoDeHoje('2026-12-07', '2026-12-10', dias)).toBe(-3);
    expect(passoDeHoje('2026-12-06', '2026-12-10', dias)).toBeNull();
    expect(passoDeHoje('2026-12-11', '2026-12-10', dias)).toBe(0);
    expect(passoDeHoje('2026-12-12', '2026-12-10', dias)).toBe(0);
    expect(passoDeHoje('2026-12-13', '2026-12-10', dias)).toBe(3);
    expect(passoDeHoje('2026-12-16', '2026-12-10', dias)).toBeNull();
  });

  it('texto antes e depois do vencimento, com o que der para pagar', () => {
    const base = { escritorio: 'Andrade & Lima', cliente: 'Marcos Oliveira', descricao: 'Honorários 12/2026', valor: 1500, vencimento: '2026-12-10', link: 'https://asaas.teste/i/1', pix: null, linhaDigitavel: null };
    const antes = textoLembrete({ ...base, dia: -3 });
    expect(antes.texto).toContain('Olá, Marcos.');
    expect(antes.texto).toContain('vence em 3 dias, no dia 10/12/2026');
    expect(antes.texto).toContain('Para pagar: https://asaas.teste/i/1');
    const depois = textoLembrete({ ...base, dia: 3, link: null, pix: '000201PIX' });
    expect(depois.assunto).toMatch(/^Pagamento em aberto/);
    expect(depois.texto).toContain('PIX copia e cola: 000201PIX');
    expect(depois.texto).toContain('Se já pagou');
  });
});

describe('centros de custo e contador', () => {
  it('rateio precisa somar 100% e os centavos fecham', () => {
    expect(validarRateio([{ centroId: 'a', percentual: 50 }, { centroId: 'b', percentual: 40 }])).toMatch(/soma 90%/);
    expect(validarRateio([{ centroId: 'a', percentual: 33.33 }, { centroId: 'b', percentual: 33.33 }, { centroId: 'c', percentual: 33.34 }])).toBeNull();
    const r = ratear(100, [{ centroId: 'a', percentual: 33.33 }, { centroId: 'b', percentual: 33.33 }, { centroId: 'c', percentual: 33.34 }]);
    expect([...r.values()].reduce((s, v) => s + v, 0)).toBeCloseTo(100, 10);
    expect(r.get('c')).toBe(33.34);
  });

  it('CSV para o contador: débito e crédito pelo plano de contas', () => {
    const csv = csvContabil([
      { id: 'abcdef12-0000', pago_em: '2026-11-05', natureza: 'receita', categoria: 'honorarios', valor_pago: 1500, descricao: 'Honorários; novembro', pessoa: 'Marcos', documento: '12345678909' },
      { id: '99999999-0000', pago_em: '2026-11-01', natureza: 'despesa', categoria: 'aluguel', valor_pago: 2000.5, descricao: 'Aluguel', pessoa: null, documento: null },
    ], { caixa: '1.01', aluguel: '5.01' });
    const linhas = csv.replace('﻿', '').trim().split('\r\n');
    expect(linhas[1]).toBe('01/11/2026;5.01;1.01;2000,50;Aluguel;99999999;;');
    expect(linhas[2]).toBe('05/11/2026;1.01;3.1.1.01;1500,00;"Honorários; novembro";abcdef12;Marcos;12345678909');
  });
});
