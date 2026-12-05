// Celular, sem banco (backlog 293 e 297): links de rota e botões da notificação.
import { describe, expect, it } from 'vitest';
import { acoesDaNotificacao, linksRota } from '../src/celular/celular.js';

describe('rota até a audiência (297)', () => {
  it('Google Maps, Waze e Mapas da Apple com o endereço codificado', () => {
    const r = linksRota('  Rua   da Bahia, 1148 - BH ');
    expect(r.google).toBe('https://www.google.com/maps/dir/?api=1&destination=Rua%20da%20Bahia%2C%201148%20-%20BH');
    expect(r.waze).toBe('https://waze.com/ul?q=Rua%20da%20Bahia%2C%201148%20-%20BH&navigate=yes');
    expect(r.apple).toBe('https://maps.apple.com/?daddr=Rua%20da%20Bahia%2C%201148%20-%20BH');
    expect(linksRota('a&b=c').google).toContain('a%26b%3Dc');
  });
});

describe('botões da notificação (293)', () => {
  it('prazo: cumprido; tarefa: concluir e adiar; outros: nenhum', () => {
    expect(acoesDaNotificacao({ prazo_id: 'p', tarefa_id: null, nivel: 'alto' }).map((a) => a.action)).toEqual(['cumprido']);
    expect(acoesDaNotificacao({ prazo_id: null, tarefa_id: 't', nivel: 'medio' }).map((a) => a.action)).toEqual(['concluir', 'adiar']);
    expect(acoesDaNotificacao({ prazo_id: null, tarefa_id: null, nivel: 'informativo' })).toEqual([]);
  });
});
