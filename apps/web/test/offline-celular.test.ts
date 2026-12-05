// Celular sem internet (backlog 291): a cifra do dia guardado, a validade e o que vai para o aparelho.
import { describe, expect, it } from 'vitest';
import { cifrar, decifrar, doCelular, novaChave, vencido, VALIDADE_MS } from '../src/lib/offline-celular';

describe('dia guardado no celular (291)', () => {
  it('cifra e decifra com a chave do aparelho; outra chave não abre', async () => {
    const chave = await novaChave();
    const dados = { prazos: [{ descricao: 'Contestação', data_vencimento: '2026-12-10' }] };
    const c = await cifrar(chave, dados);
    expect(new TextDecoder().decode(c.cifrado)).not.toContain('Contestação');
    expect(await decifrar(chave, c)).toEqual(dados);
    await expect(decifrar(await novaChave(), c)).rejects.toThrow();
    expect(chave.extractable).toBe(false);
  });

  it('vale por 3 dias', () => {
    const agora = Date.UTC(2026, 11, 5);
    expect(vencido(agora - VALIDADE_MS + 1000, agora)).toBe(false);
    expect(vencido(agora - VALIDADE_MS - 1000, agora)).toBe(true);
  });

  it('a lista de clientes do pacote do desktop não vai para o celular', () => {
    const r = doCelular({ hoje: '2026-12-05', usuario: 'Luísa', escritorio: 'X', prazos: [], eventos: [], tarefas: [], clientes: [{ nome: 'Marcos' }] });
    expect(r).not.toHaveProperty('clientes');
    expect(Object.keys(r).sort()).toEqual(['escritorio', 'eventos', 'hoje', 'prazos', 'tarefas', 'usuario']);
  });
});
