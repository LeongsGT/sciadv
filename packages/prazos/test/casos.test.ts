import { describe, expect, it } from 'vitest';
import { calcularPrazo, type EntradaPrazo, type EventoCalendario } from '../src/index.js';
import referencia from './casos/referencia.json' with { type: 'json' };

// Casos de referência (backlog 109): datas calculadas à mão em test/casos/referencia.json,
// à espera da conferência de um advogado (campo conferidoPor). docs/CASOS-PRAZO.md é a versão para leitura.

interface Caso {
  id: string;
  titulo: string;
  entrada: Omit<EntradaPrazo, 'eventos'> & { eventos: string[] };
  esperado: { dataPublicacao: string; inicioContagem: string; vencimento: string; avisos?: number };
  conferidoPor: string | null;
}

const arquivo = referencia as unknown as {
  eventos: Record<string, Omit<EventoCalendario, 'id'>>;
  casos: Caso[];
};

describe('casos de referência', () => {
  it('ids únicos e eventos existentes', () => {
    expect(new Set(arquivo.casos.map((c) => c.id)).size).toBe(arquivo.casos.length);
    for (const c of arquivo.casos) for (const e of c.entrada.eventos) expect(arquivo.eventos[e], `${c.id}: ${e}`).toBeDefined();
  });

  it.each(arquivo.casos.map((c) => [c.id, c.titulo, c] as const))('%s %s', (_id, _t, caso) => {
    const eventos = caso.entrada.eventos.map((nome) => ({ id: nome, ...arquivo.eventos[nome]! }));
    const r = calcularPrazo({ ...caso.entrada, eventos });
    expect({ dataPublicacao: r.dataPublicacao, inicioContagem: r.inicioContagem, vencimento: r.vencimento })
      .toEqual({ dataPublicacao: caso.esperado.dataPublicacao, inicioContagem: caso.esperado.inicioContagem, vencimento: caso.esperado.vencimento });
    if (caso.esperado.avisos != null) expect(r.avisos).toHaveLength(caso.esperado.avisos);
  });
});
