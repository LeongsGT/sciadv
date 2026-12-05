// Testes de unidade da segurança, terceira rodada (backlog 278 e 280).
import { describe, expect, it } from 'vitest';
import { comunicadosIncidente, ehCodigoRecuperacao, gerarCodigosRecuperacao, hashCodigo, normalizarCodigo, prazoComunicacao } from '../src/seguranca/seguranca3.js';

describe('códigos de recuperação (278)', () => {
  it('dez códigos diferentes, sem letras que se confundem', () => {
    const c = gerarCodigosRecuperacao();
    expect(c).toHaveLength(10);
    expect(new Set(c).size).toBe(10);
    for (const x of c) expect(x).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
  });

  it('o jeito de digitar não muda o hash; código do aplicativo não é confundido', () => {
    expect(normalizarCodigo(' ab2c-d3ef ')).toBe('AB2CD3EF');
    expect(hashCodigo('ab2c d3ef')).toBe(hashCodigo('AB2C-D3EF'));
    expect(hashCodigo('AB2C-D3EF')).not.toBe(hashCodigo('AB2C-D3EG'));
    expect(ehCodigoRecuperacao('ab2c-d3ef')).toBe(true);
    expect(ehCodigoRecuperacao('123456')).toBe(false);
    expect(ehCodigoRecuperacao('12345678')).toBe(false);
    expect(ehCodigoRecuperacao('ABC')).toBe(false);
  });
});

describe('incidente (280)', () => {
  it('3 dias úteis a partir do conhecimento', () => {
    expect(prazoComunicacao('2026-12-04T10:00:00Z')).toBe('2026-12-09'); // sexta
    expect(prazoComunicacao('2026-12-07')).toBe('2026-12-10'); // segunda
    expect(prazoComunicacao('2026-12-05')).toBe('2026-12-09'); // sábado
  });

  it('rascunhos com os dados do incidente e do encarregado', () => {
    const c = comunicadosIncidente(
      { titulo: 'Acesso indevido', descricao: 'Senha de associado vazada.', ocorrido_em: null, conhecido_em: '2026-12-07T09:00:00Z', dados_afetados: [], titulares_estimados: null, risco: 'baixo', medidas: null },
      { nome: 'Escritório X', cnpj: '12345678000199', encarregado: null, email: null });
    expect(c.prazo).toBe('2026-12-10');
    expect(c.anpd).toContain('Controlador: Escritório X, CNPJ 12345678000199.');
    expect(c.anpd).toContain('Encarregado (DPO): informar.');
    expect(c.anpd).toContain('2. Data do incidente: não identificada. Data do conhecimento: 07/12/2026.');
    expect(c.anpd).toContain('3. Dados pessoais afetados: a definir.');
    expect(c.anpd).toContain('5. Riscos aos titulares: baixo');
    expect(c.anpd).toContain('até 10/12/2026');
    expect(c.titulares).toContain('Assunto: Aviso sobre um incidente de segurança em Escritório X');
    expect(c.titulares).toContain('contivemos o incidente');
  });
});
