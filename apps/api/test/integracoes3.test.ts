// Testes de unidade das integrações, terceira rodada (backlog 281, 283, 288 e 289).
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assinarWebhook, codigoObjetoValido, comFusoBrasilia, codigosDoEmail, enderecoDoProcesso, entregue, ipPrivado, novoCodigoEmail, proximaTentativa, telefoneComparavel } from '../src/integracoes/integracoes3.js';

describe('e-mail no processo (281)', () => {
  it('acha o código no endereço e no assunto', () => {
    expect(codigosDoEmail(['Caixa+P-AB2CD3@escritorio.com', 'outro@x.com'], 'Re: [P-XY7Z9K] laudo')).toEqual(['ab2cd3', 'xy7z9k']);
    expect(codigosDoEmail(['caixa+pab2cd3@escritorio.com'], '')).toEqual(['ab2cd3']);
    expect(codigosDoEmail(['caixa+p-ab2cd3@a.com', 'caixa+p-ab2cd3@a.com'], '[p-ab2cd3]')).toEqual(['ab2cd3']);
    expect(codigosDoEmail(['caixa@escritorio.com', 'caixa+outro@escritorio.com'], 'Processo P-123')).toEqual([]);
  });

  it('monta o endereço do processo a partir da caixa', () => {
    expect(enderecoDoProcesso('Intimacoes@Escritorio.com.br', 'ab2cd3')).toBe('intimacoes+p-ab2cd3@escritorio.com.br');
    expect(enderecoDoProcesso('intimacoes+antigo@escritorio.com', 'ab2cd3')).toBe('intimacoes+p-ab2cd3@escritorio.com');
    expect(enderecoDoProcesso('usuario-sem-arroba', 'ab2cd3')).toBeNull();
    expect(novoCodigoEmail()).toMatch(/^[a-z2-9]{6}$/);
  });
});

describe('webhooks (283)', () => {
  it('assinatura HMAC e o calendário das novas tentativas', () => {
    expect(assinarWebhook('s', '{"a":1}')).toBe(`sha256=${createHmac('sha256', 's').update('{"a":1}').digest('hex')}`);
    const agora = Date.parse('2026-12-05T12:00:00Z');
    expect([1, 2, 3, 4, 5].map((t) => (proximaTentativa(t, agora)!.getTime() - agora) / 60_000)).toEqual([1, 5, 30, 120, 360]);
    expect(proximaTentativa(6, agora)).toBeNull();
  });

  it('endereços da rede interna', () => {
    for (const ip of ['10.1.2.3', '127.0.0.1', '192.168.0.10', '172.16.5.1', '172.31.255.255', '169.254.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:192.168.1.1', '::ffff:7f00:1', 'febf::1']) expect(ipPrivado(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '172.32.0.1', '200.160.2.3', '2001:4860:4860::8888', '::ffff:8.8.8.8', '::ffff:808:808']) expect(ipPrivado(ip), ip).toBe(false);
  });
});

describe('Correios e telefonia (288 e 289)', () => {
  it('dígito verificador do código do objeto', () => {
    expect(codigoObjetoValido('AA123456785BR')).toBe(true);
    expect(codigoObjetoValido('ss987654326br')).toBe(true);
    expect(codigoObjetoValido('AA123456789BR')).toBe(false);
    expect(codigoObjetoValido('AA12345678BR')).toBe(false);
    expect(entregue('Objeto entregue ao destinatário')).toBe(true);
    expect(entregue('Objeto saiu para entrega ao destinatário')).toBe(false);
  });

  it('telefone para comparar', () => {
    expect(telefoneComparavel('+55 (31) 98888-7777')).toBe('31988887777');
    expect(telefoneComparavel('031 3333-4444')).toBe('03133334444'.slice(-11));
    expect(telefoneComparavel('5531988887777')).toBe('31988887777');
    expect(telefoneComparavel('0 31 98888-7777')).toBe('31988887777');
  });
});

describe('horário dos Correios', () => {
  it('põe o fuso de Brasília só quando o horário vem sem fuso', () => {
    expect(comFusoBrasilia('2026-12-03T14:20:00')).toBe('2026-12-03T14:20:00-03:00');
    expect(comFusoBrasilia('2026-12-03T14:20:00Z')).toBe('2026-12-03T14:20:00Z');
    expect(comFusoBrasilia('2026-12-03T14:20:00-02:00')).toBe('2026-12-03T14:20:00-02:00');
    expect(comFusoBrasilia('2026-12-03')).toBe('2026-12-03');
  });
});
