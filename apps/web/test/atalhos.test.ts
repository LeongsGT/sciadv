// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { ATALHOS_AGENDA, ATALHOS_CRIAR, ATALHOS_GERAIS, ATALHOS_NAVEGACAO, editandoTexto } from '../src/lib/atalhos';

describe('atalhos de teclado (backlog 450)', () => {
  it('ignora atalhos quando o foco está em campo editável e aceita fora', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    const div = document.createElement('div');
    const button = document.createElement('button');

    expect(editandoTexto(input)).toBe(true);
    expect(editandoTexto(textarea)).toBe(true);
    expect(editandoTexto(select)).toBe(true);
    expect(editandoTexto(div)).toBe(false);
    expect(editandoTexto(button)).toBe(false);
    expect(editandoTexto(null)).toBe(false);
  });

  it('define rotas válidas para navegação e criação rápida, além de geral e agenda', () => {
    for (const a of Object.values(ATALHOS_NAVEGACAO)) expect(a.href.startsWith('/')).toBe(true);
    for (const a of Object.values(ATALHOS_CRIAR)) expect(a.href.startsWith('/')).toBe(true);
    expect(ATALHOS_GERAIS.some((a) => a.teclas.includes('?'))).toBe(true);
    expect(ATALHOS_AGENDA.length).toBeGreaterThanOrEqual(4);
  });
});
