import { describe, expect, it } from 'vitest';
import { DEMO } from './ambiente.js';
import { amb, helena, prepararAmbiente } from './apoio.js';

// Busca única do escritório (backlog 449): processo, cliente, pessoa/contato, prazo, documento e tarefa.

prepararAmbiente('busca');

describe('busca única (backlog 449)', () => {
  it('acha processo, cliente, pessoa, prazo, documento e tarefa no mesmo campo e ignora itens na lixeira', async () => {
    const marca = 'zambujal';

    // Cliente
    const cli = await amb.req('POST', '/clientes', { tipo: 'fisica', nome: `Carlos ${marca}` }, helena);
    expect(cli.status).toBe(201);

    // Pessoa/contato (não-cliente)
    const pes = await amb.req('POST', '/contatos', { nome: `Perito ${marca}`, categorias: ['perito'] }, helena);
    expect(pes.status).toBe(201);

    // Prazo
    const pz = await amb.req('POST', '/prazos', {
      processoId: DEMO.procHorizonte, descricao: `Recurso ${marca}`, quantidade: 15,
      unidade: 'dias_uteis', dataPublicacao: '2026-12-01', responsavelId: DEMO.helena,
    }, helena);
    expect(pz.status).toBe(201);

    // Documento
    const doc = await amb.req('POST', '/documentos', {
      processoId: DEMO.procHorizonte, tipo: 'peca', arquivoNome: `laudo-${marca}.txt`,
      descricao: `Parecer técnico ${marca}`, mime: 'text/plain',
      arquivoBase64: Buffer.from(`Conteúdo do parecer ${marca}`).toString('base64'),
    }, helena);
    expect(doc.status).toBe(201);

    // Tarefa
    const tar = await amb.req('POST', '/tarefas', {
      titulo: `Revisar minuta ${marca}`, processoId: DEMO.procHorizonte, responsavelId: DEMO.helena,
    }, helena);
    expect(tar.status).toBe(201);

    // Busca única encontra os 5 criados + processo (buscando por "Horizonte").
    const r = await amb.req('GET', `/busca?q=${marca}`, undefined, helena);
    expect(r.status).toBe(200);
    const tipos = (r.corpo.itens as { tipo: string; id: string }[]).map((i) => i.tipo);
    expect(tipos).toEqual(expect.arrayContaining(['cliente', 'pessoa', 'prazo', 'documento', 'tarefa']));

    const rProc = await amb.req('GET', '/busca?q=Horizonte', undefined, helena);
    expect(rProc.status).toBe(200);
    expect((rProc.corpo.itens as { tipo: string }[]).some((i) => i.tipo === 'processo')).toBe(true);

    // Termo muito curto devolve vazio sem erro.
    expect((await amb.req('GET', '/busca?q=a', undefined, helena)).corpo).toEqual({ itens: [] });

    // Mover o cliente para a lixeira tira ele da busca única.
    expect((await amb.req('POST', `/lixeira/pessoa/${cli.corpo.id}/mover`, {}, helena)).status).toBe(200);
    const depois = await amb.req('GET', `/busca?q=${marca}`, undefined, helena);
    expect((depois.corpo.itens as { id: string }[]).some((i) => i.id === cli.corpo.id)).toBe(false);
  });
});
