import { describe, expect, it } from 'vitest';
import {
  BLOCOS_INICIO,
  calcularNovasEtiquetas,
  envolverEmailComMarca,
  normalizarEtiquetasMassa,
  normalizarTelaInicial,
} from '../src/cockpit/interface-uso.js';

describe('interface e uso diário (backlog 451 a 456)', () => {
  it('normaliza a tela inicial preservando ordem, removendo inválidos/duplicados e completando blocos novos', () => {
    const padrao = normalizarTelaInicial(null);
    expect(padrao.map((b) => b.id)).toEqual([...BLOCOS_INICIO]);
    expect(padrao.every((b) => b.visivel)).toBe(true);

    const personalizado = normalizarTelaInicial([
      { id: 'prazos', visivel: true },
      { id: 'prazos', visivel: false },
      { id: 'bloco_inexistente', visivel: true },
      { id: 'aniversariantes', visivel: false },
    ]);
    expect(personalizado[0]).toEqual({ id: 'prazos', visivel: true });
    expect(personalizado[1]).toEqual({ id: 'aniversariantes', visivel: false });
    expect(personalizado.length).toBe(BLOCOS_INICIO.length);
  });

  it('normaliza e aplica etiquetas em massa sem duplicar por caixa', () => {
    expect(normalizarEtiquetasMassa([' Urgente ', 'urgente', '', 123, 'Prioridade'])).toEqual([
      'Urgente',
      'Prioridade',
    ]);
    expect(
      calcularNovasEtiquetas(['Cível', 'Urgente'], ['urgente', 'Audiência'], ['cível']),
    ).toEqual(['Urgente', 'Audiência']);
  });

  it('envolve HTML de e-mail com a marca do escritório escapando HTML e validando cor', () => {
    const html = envolverEmailComMarca('<p>Olá</p>', {
      nomeEscritorio: 'Silva & <Costa> Advogados',
      cor: '#123456',
      cabecalho: 'OAB/SP 12345\nAv. Paulista, 100',
      rodape: 'Mensagem confidencial',
    });
    expect(html).toContain('border-top:4px solid #123456');
    expect(html).toContain('Silva &amp; &lt;Costa&gt; Advogados');
    expect(html).toContain('OAB/SP 12345<br>Av. Paulista, 100');
    expect(html).toContain('Mensagem confidencial');
    expect(html).toContain('<p>Olá</p>');

    const corInvalida = envolverEmailComMarca('<p>Teste</p>', {
      nomeEscritorio: 'Escritório',
      cor: 'red;position:fixed',
    });
    expect(corInvalida).toContain('border-top:4px solid #1b4332');
  });
});
