// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { IDIOMAS, NAV_IDIOMA, normalizarIdioma, TEXTOS_PORTAL } from '../src/lib/i18n';
import { tourDaArea, TOURS_AREA } from '../src/lib/tours-area';

describe('interface P2: idiomas, tours por área e consistência de texto (464, 465, 466)', () => {
  it('466: traduz navegação principal e portal do cliente para espanhol e inglês', () => {
    expect(IDIOMAS.map((i) => i.codigo)).toEqual(['pt-BR', 'es', 'en']);
    expect(normalizarIdioma('es')).toBe('es');
    expect(normalizarIdioma('en')).toBe('en');
    expect(normalizarIdioma('fr')).toBe('pt-BR');
    expect(normalizarIdioma(undefined)).toBe('pt-BR');

    expect(NAV_IDIOMA.es['/processos']).toBe('Procesos');
    expect(NAV_IDIOMA.en['/processos']).toBe('Cases');

    const chavesPt = Object.keys(TEXTOS_PORTAL['pt-BR']).sort();
    expect(Object.keys(TEXTOS_PORTAL.es).sort()).toEqual(chavesPt);
    expect(Object.keys(TEXTOS_PORTAL.en).sort()).toEqual(chavesPt);
  });

  it('465: encontra o tour contextual certo por módulo e ignora rotas sem tour', () => {
    expect(TOURS_AREA.length).toBeGreaterThanOrEqual(7);
    expect(tourDaArea('/processos')?.chave).toBe('processos');
    expect(tourDaArea('/processos/123')?.chave).toBe('processos');
    expect(tourDaArea('/jurimetria')?.chave).toBe('jurimetria');
    expect(tourDaArea('/sobre')).toBeNull();
  });

  it('464: textos dos tours e do portal não contêm jargões técnicos crus', () => {
    const proibidos = /\b(payload|endpoint|stack trace|HTTP 500|HTTP 404|regex|undefined|NaN)\b/i;
    for (const t of TOURS_AREA) {
      expect(t.titulo).not.toMatch(proibidos);
      for (const p of t.passos) {
        expect(p.titulo).not.toMatch(proibidos);
        expect(p.texto).not.toMatch(proibidos);
      }
    }
    for (const idioma of ['pt-BR', 'es', 'en'] as const) {
      for (const valor of Object.values(TEXTOS_PORTAL[idioma])) {
        if (typeof valor === 'string') {
          expect(valor).not.toMatch(proibidos);
        }
      }
    }
  });
});

describe('modo jurídico interno: vocabulário da tela (397)', () => {
  it('troca cliente por área da empresa só no modo interno, e a tradução do idioma vem antes', async () => {
    const { MENU_INTERNO, rotuloMenu, termo } = await import('../src/lib/vocabulario');
    expect(termo('clientes', false)).toBe('Clientes');
    expect(termo('clientes', true)).toBe('Áreas da empresa');
    expect(termo('novoCliente', undefined)).toBe('Novo cliente');
    expect(rotuloMenu('/clientes', 'Clientes', {}, true)).toBe(MENU_INTERNO['/clientes']);
    expect(rotuloMenu('/clientes', 'Clientes', {}, false)).toBe('Clientes');
    expect(rotuloMenu('/clientes', 'Clientes', { '/clientes': 'Clients' }, true)).toBe('Clients');
    expect(rotuloMenu('/prazos', 'Prazos', {}, true)).toBe('Prazos');
  });
});
