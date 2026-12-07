import { describe, expect, it } from 'vitest';
import {
  codigoArrecadacaoParaLinha, codigoParaLinha, contaAPagarDe, dvArrecadacao, fatorDoVencimento,
  lerBoleto, lerCamposEmv, lerPix, linhaParaCodigo, modulo10, modulo11Cobranca, vencimentoDoFator,
} from '../src/financeiro/boleto.js';
import { brCodePix } from '../src/financeiro/pix.js';

// Boleto e Pix lidos por foto (backlog 403). Os dígitos verificadores e o fator de vencimento são o
// coração disto: é o que separa "li certo" de lançar um valor torto em silêncio.

const HOJE = '2026-12-07';

describe('dígitos verificadores', () => {
  it('módulo 10 pelos pesos 2 e 1, com o dobro somado em algarismos', () => {
    // 0019 3737 4 → campo '001937374', conferido à mão: 0,0,1,9,3,7,3,7,4 com pesos da direita
    // para a esquerda 2,1,2,1,2,1,2,1,2 → 8+3+14+3+6+9+2+0+0 = 45; 45 % 10 = 5; DV = 5.
    expect(modulo10('001937374')).toBe(5);
    expect(modulo10('0')).toBe(0);
    // '18': 8×2 = 16 → 7, mais 1×1 = 8; resto 8, DV 2.
    expect(modulo10('18')).toBe(2);
    // '19': 9×2 = 18 → 9, mais 1; soma 10, resto zero, DV 0 (e não 10).
    expect(modulo10('19')).toBe(0);
  });

  it('módulo 11 do código de barras devolve sempre um só algarismo', () => {
    // O caso de borda é resto 0 ou 1, que dá DV 1: escrito como "11 - resto" daria 11, dois
    // algarismos, e estragaria o código de barras inteiro sem ninguém notar.
    for (let i = 0; i < 200; i++) {
      const campo = String(i).padStart(43, '7');
      const dv = modulo11Cobranca(campo);
      expect(dv, `campo ${campo}`).toBeGreaterThanOrEqual(1);
      expect(dv, `campo ${campo}`).toBeLessThanOrEqual(9);
    }
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9]).toContain(modulo11Cobranca('0019373700000001000500940144816060680935031'));
  });

  it('o DV da arrecadação muda de módulo conforme o terceiro dígito', () => {
    // 6 e 7 pedem módulo 10; 8 e 9 pedem módulo 11.
    expect(dvArrecadacao('82600000000', true)).toBe(modulo10('82600000000'));
    expect(dvArrecadacao('82800000000', false)).not.toBe(modulo10('82800000000'));
    // No módulo 11 da arrecadação, resto 0 e resto 1 dão DV zero.
    expect(dvArrecadacao('00000000000', false)).toBe(0);
  });
});

describe('fator de vencimento (a volta de 2025)', () => {
  it('as âncoras públicas do Banco Central', () => {
    // Fator 1000 é 03/07/2000 no ciclo antigo, e 9999 é 21/02/2025: o último dia dele.
    expect(vencimentoDoFator(1000, '2000-07-01')!.data).toBe('2000-07-03');
    expect(vencimentoDoFator(9999, '2025-02-20')!.data).toBe('2025-02-21');
    // No dia seguinte o fator voltou a 1000, que agora é 22/02/2025.
    expect(vencimentoDoFator(1000, '2025-02-25')!.data).toBe('2025-02-22');
  });

  it('a data de referência resolve a ambiguidade, e ela é real', () => {
    // 1200 é 19/01/2001 ou 10/09/2025. Perto de 2026, é a segunda.
    expect(vencimentoDoFator(1200, HOJE)!.data).toBe('2025-09-10');
    // Perto de 2001, é a primeira.
    expect(vencimentoDoFator(1200, '2001-01-01')!.data).toBe('2001-01-19');
  });

  it('avisa quando mesmo a candidata mais próxima está longe', () => {
    // Fator 5000 é 16/06/2011 ou 05/02/2036: nenhuma das duas é perto de hoje.
    const v = vencimentoDoFator(5000, HOJE)!;
    expect(v.aviso).toContain('deu a volta');
    expect(v.aviso).toContain('ambíguo');
  });

  it('fator zero não é vencimento', () => {
    expect(vencimentoDoFator(0, HOJE)).toBe(null);
  });

  it('o fator de ida e volta fecha', () => {
    for (const data of ['2026-12-07', '2025-02-22', '2027-06-30']) {
      expect(vencimentoDoFator(fatorDoVencimento(data), HOJE)!.data).toBe(data);
    }
  });
});

/**
 * Monta um código de barras de cobrança válido: banco (3), moeda (1), DV geral (1), fator (4),
 * valor em centavos (10) e campo livre (25). O DV é calculado, e não escolhido: é assim que o
 * banco faz, e é o que deixa o teste conferir a leitura de ponta a ponta.
 */
const montarCodigo = (banco: string, vencimento: string, valor: number, livre = '5009401448160606809350312') => {
  const semDv = `${banco}9${String(fatorDoVencimento(vencimento)).padStart(4, '0')}${String(Math.round(valor * 100)).padStart(10, '0')}${livre}`;
  return `${banco}9${modulo11Cobranca(semDv)}${semDv.slice(4)}`;
};

describe('linha digitável e código de barras', () => {
  const codigo = montarCodigo('001', '2027-01-15', 1500);

  it('a linha sai do código e o código volta da linha', () => {
    const linha = codigoParaLinha(codigo);
    expect(linha).toHaveLength(47);
    expect(linhaParaCodigo(linha)).toBe(codigo);
  });

  it('lê banco, valor e vencimento do código de 44', () => {
    const b = lerBoleto(codigo, HOJE);
    expect('erro' in b).toBe(false);
    if ('erro' in b) return;
    expect(b.especie).toBe('cobranca');
    expect(b.banco).toBe('Banco do Brasil');
    expect(b.valor).toBe(1500);
    expect(b.vencimento).toBe('2027-01-15');
    expect(b.linhaDigitavel).toHaveLength(47);
  });

  it('lê a linha digitável com pontuação, como a pessoa cola', () => {
    const linha = codigoParaLinha(codigo);
    const bonita = `${linha.slice(0, 5)}.${linha.slice(5, 10)} ${linha.slice(10, 15)}.${linha.slice(15, 21)} ${linha.slice(21, 26)}.${linha.slice(26, 32)} ${linha.slice(32, 33)} ${linha.slice(33)}`;
    const b = lerBoleto(bonita, HOJE);
    if ('erro' in b) throw new Error(b.erro);
    expect(b.valor).toBe(1500);
    expect(b.codigoBarras).toBe(codigo);
  });

  it('recusa a linha que não fecha no dígito verificador, em vez de lançar valor errado', () => {
    const linha = codigoParaLinha(codigo);
    // Troca um dígito do primeiro campo: o DV dele deixa de fechar.
    const torta = `${linha.slice(0, 3)}${linha[3] === '9' ? '8' : '9'}${linha.slice(4)}`;
    const r = lerBoleto(torta, HOJE);
    expect('erro' in r).toBe(true);
    if ('erro' in r) expect(r.erro).toContain('dígito verificador');
  });

  it('boleto sem valor no código avisa, em vez de lançar zero', () => {
    const b = lerBoleto(montarCodigo('001', '2027-01-15', 0), HOJE);
    if ('erro' in b) throw new Error(b.erro);
    expect(b.valor).toBe(null);
    expect(b.avisos.join(' ')).toContain('não traz valor');
  });

  it('banco fora da lista de nomes não impede a leitura', () => {
    const b = lerBoleto(montarCodigo('999', '2027-01-15', 1500), HOJE);
    if ('erro' in b) throw new Error(b.erro);
    expect(b.banco).toBe(null);
    expect(b.valor).toBe(1500);
    expect(b.avisos.join(' ')).toContain('não está na lista de nomes');
  });

  it('diz quantos dígitos leu quando o tamanho não serve', () => {
    const r = lerBoleto('12345', HOJE);
    if (!('erro' in r)) throw new Error('devia recusar');
    expect(r.erro).toContain('5 dígito(s)');
    expect(r.erro).toContain('47');
  });

  it('entrada sem número nenhum é recusada com o que fazer', () => {
    const r = lerBoleto('foto embaçada', HOJE);
    if (!('erro' in r)) throw new Error('devia recusar');
    expect(r.erro).toContain('Fotografe');
  });
});

describe('arrecadação (conta de consumo e tributo)', () => {
  // Código de 44 começando com 8; o terceiro dígito 6 manda usar módulo 10 nos blocos.
  const codigo = '86600000015001234567890123456789012345678901';

  it('o código de 44 vira linha de 48 com o DV de cada bloco', () => {
    const linha = codigoArrecadacaoParaLinha(codigo);
    expect(linha).toHaveLength(48);
    const b = lerBoleto(linha, HOJE);
    if ('erro' in b) throw new Error(b.erro);
    expect(b.especie).toBe('arrecadacao');
    expect(b.codigoBarras).toBe(codigo);
  });

  it('lê o valor e diz que o vencimento não vem no código', () => {
    const b = lerBoleto(codigo, HOJE);
    if ('erro' in b) throw new Error(b.erro);
    // Posições 5 a 15 do código são o valor em centavos: 00000150012 → R$ 1.500,12.
    expect(b.valor).toBe(1500.12);
    expect(b.vencimento).toBe(null);
    expect(b.avisos.join(' ')).toContain('não traz vencimento');
  });

  it('recusa o código de arrecadação com dígito trocado', () => {
    const linha = codigoArrecadacaoParaLinha(codigo);
    const torta = `${linha.slice(0, 11)}${linha[11] === '9' ? '8' : '9'}${linha.slice(12)}`;
    const r = lerBoleto(torta, HOJE);
    expect('erro' in r).toBe(true);
  });
});

describe('Pix lido do QR Code', () => {
  const codigo = brCodePix({
    chave: 'escritorio@exemplo.adv.br', nome: 'Andrade e Lima Advogados',
    cidade: 'Belo Horizonte', valor: 1234.56, txid: 'SCIADV123',
  });

  it('lê a chave, o nome, a cidade, o valor e o txid do código que o próprio sistema gera', () => {
    const p = lerPix(codigo);
    if ('erro' in p) throw new Error(p.erro);
    expect(p.chave).toBe('escritorio@exemplo.adv.br');
    expect(p.nome).toContain('ANDRADE');
    expect(p.cidade).toContain('BELO');
    expect(p.valor).toBe(1234.56);
    expect(p.txid).toBe('SCIADV123');
    expect(p.avisos).toEqual([]);
  });

  it('recusa o que não é Pix', () => {
    const r = lerPix('qualquer coisa');
    if (!('erro' in r)) throw new Error('devia recusar');
    expect(r.erro).toContain('000201');
  });

  it('recusa o código com a conferência final errada', () => {
    const torto = `${codigo.slice(0, -1)}${codigo.at(-1) === 'A' ? 'B' : 'A'}`;
    const r = lerPix(torto);
    if (!('erro' in r)) throw new Error('devia recusar');
    expect(r.erro).toContain('CRC');
  });

  it('recusa o código cortado', () => {
    const r = lerPix(codigo.slice(0, 40));
    if (!('erro' in r)) throw new Error('devia recusar');
    expect(r.erro).toContain('incompleto');
  });

  it('Pix sem valor avisa que a pessoa digita na hora', () => {
    const semValor = brCodePix({ chave: 'a@b.com', nome: 'Alguem', cidade: 'Sao Paulo', valor: 0 });
    const p = lerPix(semValor);
    if ('erro' in p) throw new Error(p.erro);
    expect(p.valor).toBe(null);
    expect(p.avisos.join(' ')).toContain('não traz valor');
  });

  it('os campos do EMV são lidos por id, tamanho e valor', () => {
    const campos = lerCamposEmv('000201' + '5303986');
    expect(campos.get('00')).toBe('01');
    expect(campos.get('53')).toBe('986');
  });
});

describe('o que a foto vira na conta a pagar', () => {
  it('boleto: valor, vencimento e a descrição com o banco', () => {
    const r = contaAPagarDe(montarCodigo('033', '2027-02-10', 899), HOJE);
    if ('erro' in r) throw new Error(r.erro);
    expect(r).toMatchObject({ tipo: 'boleto', valor: 899, vencimento: '2027-02-10' });
    expect(r.descricao).toContain('Santander');
  });

  it('Pix: valor, e diz que o vencimento é a pessoa quem informa', () => {
    const codigo = brCodePix({ chave: 'a@b.com', nome: 'Fornecedor', cidade: 'Sao Paulo', valor: 50 });
    const r = contaAPagarDe(codigo, HOJE);
    if ('erro' in r) throw new Error(r.erro);
    expect(r).toMatchObject({ tipo: 'pix', valor: 50, vencimento: null });
    expect(r.avisos.join(' ')).toContain('informe quando pretende pagar');
  });

  it('arrecadação é reconhecida como tal', () => {
    const r = contaAPagarDe('86600000015001234567890123456789012345678901', HOJE);
    if ('erro' in r) throw new Error(r.erro);
    expect(r.tipo).toBe('arrecadacao');
    expect(r.descricao).toContain('tributo');
  });

  it('o erro da leitura chega inteiro a quem fotografou', () => {
    const r = contaAPagarDe('123', HOJE);
    expect('erro' in r).toBe(true);
  });
});
