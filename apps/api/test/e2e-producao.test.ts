// Testes de ponta a ponta da API (produção jurídica, terceira rodada): peças com versões, revisão,
// biblioteca, PDF juntado para protocolo, lista de conferência, alvarás e pedidos de documentos
// pelo portal (backlog 241 a 250).
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { DEMO } from './ambiente.js';
import { alertasDe, amb, helena, luisa, prepararAmbiente } from './apoio.js';

prepararAmbiente('producao');

const marcos = '5c1ad000-0000-4000-8000-00000000c002';
const pdfDe = async (paginas: number) => {
  const d = await PDFDocument.create();
  for (let i = 0; i < paginas; i++) d.addPage([595, 842]).drawText(`Página ${i + 1}`, { x: 50, y: 700, size: 12 });
  return Buffer.from(await d.save()).toString('base64');
};

describe('peças (241, 244, 245 e 247)', () => {
  it('cria, salva versões, revisa com e sem IA, gera o Word e trava ao finalizar', async () => {
    const p = (await amb.req('POST', `/processos/${DEMO.procMarcos}/pecas`, { titulo: 'Réplica E2E', tipoPeca: 'replica' }, luisa)).corpo;
    expect(p.id).toBeTruthy();
    expect((await amb.req('POST', `/processos/${DEMO.procMarcos}/pecas`, { titulo: 'Ruim', tipoPeca: 'inventada' }, luisa)).status).toBe(400);
    const s1 = (await amb.req('PATCH', `/pecas/${p.id}`, { texto: 'Primeiro texto {{campo.qualquer}}' }, luisa)).corpo;
    expect(s1).toMatchObject({ versao: 2, novaVersao: true });
    expect((await amb.req('PATCH', `/pecas/${p.id}`, { texto: 'Primeiro texto {{campo.qualquer}}' }, luisa)).corpo).toMatchObject({ versao: 2, novaVersao: false });

    const rev = (await amb.req('POST', `/pecas/${p.id}/revisar`, {}, luisa)).corpo;
    expect(rev.ia).toBeNull();
    expect(rev.pontos).toEqual(expect.arrayContaining([
      expect.objectContaining({ ponto: 'Campos por preencher', situacao: 'falta' }),
      expect.objectContaining({ ponto: 'Pedidos', situacao: 'falta' }),
    ]));

    const chave = 'sk-ant-api03-chave-de-teste-e2e-1234567890ABCD';
    expect((await amb.req('PUT', '/ia/config', { chave, ativo: true }, helena)).status).toBe(200);
    const comIa = (await amb.req('POST', `/pecas/${p.id}/revisar`, { ia: true }, luisa)).corpo;
    expect(comIa.ia).toMatchObject({ erro: null, pontos: [expect.objectContaining({ ponto: 'Prazo citado', situacao: 'atencao' })] });

    const texto = 'Excelentíssimo Juízo. O autor requer a procedência.\n\n______\nOAB/MG 1';
    expect((await amb.req('PATCH', `/pecas/${p.id}`, { texto }, luisa)).corpo.versao).toBe(3);
    expect((await amb.req('GET', `/pecas/${p.id}/versoes/2`, undefined, luisa)).corpo.texto).toBe('Primeiro texto {{campo.qualquer}}');
    const w = (await amb.req('POST', `/pecas/${p.id}/word`, { finalizar: true }, luisa)).corpo;
    expect(w.nome).toBe('Réplica E2E (v3).docx');
    expect((await amb.req('PATCH', `/pecas/${p.id}`, { texto: 'mudou' }, luisa)).status).toBe(400);
    expect((await amb.req('DELETE', `/pecas/${p.id}`, undefined, luisa)).status).toBe(400);
    expect((await amb.req('POST', `/pecas/${p.id}/reabrir`, {}, luisa)).status).toBe(200);
    const lida = (await amb.req('GET', `/pecas/${p.id}`, undefined, helena)).corpo;
    expect(lida).toMatchObject({ status: 'rascunho', versao: 3, documento_id: w.documentoId });
    expect(lida.versoes.map((v: { versao: number }) => v.versao)).toEqual([3, 2, 1]);
    expect((await amb.req('GET', `/processos/${DEMO.procMarcos}/pecas`, undefined, helena)).corpo[0]).toMatchObject({ id: p.id, titulo: 'Réplica E2E' });
  });

  it('biblioteca: guarda, busca sem acento, insere e conta o uso', async () => {
    const t = (await amb.req('POST', '/biblioteca', { tipo: 'tese', titulo: 'Dano moral por negativação indevida', texto: 'A inscrição indevida gera dano moral presumido (in re ipsa).', area: 'consumidor', etiquetas: ['negativacao'] }, luisa)).corpo;
    expect(t.id).toBeTruthy();
    expect((await amb.req('POST', '/biblioteca', { tipo: 'julgado', titulo: 'Sem tribunal', texto: 'Ementa de teste do julgado.' }, luisa)).status).toBe(400);
    const j = (await amb.req('POST', '/biblioteca', { tipo: 'julgado', titulo: 'Súmula 385', texto: 'Da anotação irregular em cadastro de proteção ao crédito...', tribunal: 'STJ', numero: 'Súmula 385', julgadoEm: '2009-05-27' }, luisa)).corpo;
    const achados = (await amb.req('GET', '/biblioteca?busca=negativacao', undefined, helena)).corpo as { id: string }[];
    expect(achados.map((x) => x.id)).toContain(t.id);
    expect(((await amb.req('GET', '/biblioteca?busca=inscricao dano', undefined, helena)).corpo as { id: string }[]).map((x) => x.id)).toEqual([t.id]);
    expect(((await amb.req('GET', '/biblioteca?tipo=julgado', undefined, helena)).corpo as { id: string }[]).map((x) => x.id)).toContain(j.id);
    const u = (await amb.req('POST', `/biblioteca/${j.id}/usar`, {}, helena)).corpo;
    expect(u.texto).toMatch(/^"Da anotação irregular[\s\S]*\(STJ, Súmula 385, j\. 27\/05\/2009\.\)$/);
    expect((await amb.req('GET', '/biblioteca?busca=sumula', undefined, helena)).corpo[0]).toMatchObject({ id: j.id, usos: 1 });
    expect((await amb.req('DELETE', `/biblioteca/${t.id}`, undefined, helena)).status).toBe(200);
  });

  it('381: biblioteca por área, mantida por quem cuida da área', async () => {
    expect((await amb.req('POST', '/biblioteca', { tipo: 'tese', titulo: 'Área inventada', texto: 'Texto com mais de dez letras.', area: 'astrologia' }, luisa)).status).toBe(400);
    // Só a gestão diz quem cuida; quem passa a cuidar é avisado.
    expect((await amb.req('PUT', '/biblioteca/areas/trabalhista', { curadorId: DEMO.luisa }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/biblioteca/areas/astrologia', { curadorId: DEMO.luisa }, helena)).status).toBe(404);
    expect((await amb.req('PUT', '/biblioteca/areas/trabalhista', { curadorId: DEMO.luisa }, helena)).corpo).toEqual({ area: 'trabalhista', curadorId: DEMO.luisa });
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'biblioteca_curadoria' && a.titulo.includes('trabalhista'))).toBe(true);

    // O que entra na área chega a quem cuida, que pode tirar mesmo sem ter criado.
    const item = (await amb.req('POST', '/biblioteca', { tipo: 'tese', titulo: 'Horas extras habituais integram o DSR', texto: 'As horas extras habituais refletem no descanso semanal remunerado.', area: 'trabalhista' }, helena)).corpo;
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'biblioteca_curadoria' && a.titulo.includes('Horas extras'))).toBe(true);
    const daArea = (await amb.req('GET', '/biblioteca?area=trabalhista', undefined, luisa)).corpo as { id: string; pode_remover: boolean }[];
    expect(daArea.map((x) => x.id)).toEqual([item.id]);
    expect(daArea[0]!.pode_remover).toBe(true);
    const areas = (await amb.req('GET', '/biblioteca/areas', undefined, luisa)).corpo as { area: string; curador: string | null; itens: number }[];
    expect(areas).toHaveLength(10);
    expect(areas.find((a) => a.area === 'trabalhista')).toMatchObject({ itens: 1, curador: expect.stringContaining('Lu') });
    expect((await amb.req('DELETE', `/biblioteca/${item.id}`, undefined, luisa)).status).toBe(200);
    expect((await amb.req('PUT', '/biblioteca/areas/trabalhista', { curadorId: '' }, helena)).corpo.curadorId).toBeNull();
  });
});

describe('protocolo (242, 246 e 248)', () => {
  it('junta PDFs com índice e páginas numeradas, e divide pelo limite', async () => {
    const ids: string[] = [];
    for (const [nome, pags] of [['procuracao.pdf', 1], ['documentos.pdf', 3]] as const) {
      const r = await amb.req('POST', '/documentos', { processoId: DEMO.procMarcos, tipo: 'outro', arquivoNome: nome, mime: 'application/pdf', arquivoBase64: await pdfDe(pags) }, helena);
      expect(r.status).toBe(201);
      ids.push(r.corpo.id);
    }
    const j = (await amb.req('POST', `/processos/${DEMO.procMarcos}/protocolo/juntar`, { documentos: ids, titulo: 'Inicial E2E' }, helena)).corpo;
    expect(j.indice).toEqual([{ nome: 'procuracao.pdf', de: 2, ate: 2 }, { nome: 'documentos.pdf', de: 3, ate: 5 }]);
    expect(j.paginas).toBe(5);
    expect(j.documentos).toHaveLength(1);
    expect(j.documentos[0].nome).toBe('Inicial E2E.pdf');
    expect((await amb.req('POST', `/processos/${DEMO.procMarcos}/protocolo/juntar`, { documentos: [] }, helena)).status).toBe(400);
    expect((await amb.req('POST', `/processos/${DEMO.procHorizonte}/protocolo/juntar`, { documentos: ids }, helena)).status).toBe(400);
  });

  it('lista de conferência: padrão, a do escritório e o registro', async () => {
    const l = (await amb.req('GET', '/protocolo/checklists', undefined, luisa)).corpo;
    expect(l.recurso).toMatchObject({ proprio: false, itens: expect.arrayContaining(['Prazo conferido']) });
    expect((await amb.req('PUT', '/protocolo/checklists/recurso', { itens: 'Preparo pago\nPrazo conferido' }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/protocolo/checklists/recurso', { itens: 'Preparo pago\nPrazo conferido' }, helena)).corpo).toMatchObject({ proprio: true, itens: ['Preparo pago', 'Prazo conferido'] });
    const c = (await amb.req('POST', `/processos/${DEMO.procMarcos}/protocolo/conferencia`, { tipoPeca: 'recurso', marcados: ['Prazo conferido'] }, luisa)).corpo;
    expect(c).toEqual({ completa: false, faltando: ['Preparo pago'] });
    const h = (await amb.req('GET', `/processos/${DEMO.procMarcos}/protocolo/conferencias`, undefined, helena)).corpo;
    expect(h[0]).toMatchObject({ tipo_peca: 'recurso', completa: false, conferido_por: 'Luísa Martins' });
    expect((await amb.req('PUT', '/protocolo/checklists/recurso', { itens: '' }, helena)).corpo.proprio).toBe(false);
  });
});

describe('alvarás (249)', () => {
  it('do pedido ao repasse, com os honorários lançados', async () => {
    const a = (await amb.req('POST', `/processos/${DEMO.procMarcos}/alvaras`, { descricao: 'Levantamento do depósito judicial', valorPedido: '10.000,00', honorariosPercentual: 30 }, luisa)).corpo;
    expect(a.status).toBe('pedido');
    expect((await amb.req('POST', `/alvaras/${a.id}/repassado`, {}, helena)).status).toBe(400);
    expect((await amb.req('POST', `/alvaras/${a.id}/expedido`, { numeroAlvara: 'ALV-123' }, luisa)).corpo.status).toBe('expedido');
    const l = (await amb.req('POST', `/alvaras/${a.id}/levantado`, { valorLevantado: '10.333,33' }, helena)).corpo;
    expect(l).toMatchObject({ honorarios: 3100, repasse: 7233.33 });
    const lanc = (await amb.req('GET', `/financeiro/lancamentos?situacao=pago&processoId=${DEMO.procMarcos}`, undefined, helena)).corpo;
    expect(JSON.stringify(lanc)).toContain('Honorários do alvará');
    expect((await amb.req('POST', `/alvaras/${a.id}/cancelar`, {}, helena)).status).toBe(400);
    expect((await amb.req('POST', `/alvaras/${a.id}/repassado`, {}, helena)).corpo).toMatchObject({ status: 'repassado', repasse: 7233.33 });
    const lista = (await amb.req('GET', `/processos/${DEMO.procMarcos}/alvaras`, undefined, luisa)).corpo;
    expect(lista[0]).toMatchObject({ id: a.id, status: 'repassado', numero_alvara: 'ALV-123', cliente: expect.any(String) });
    expect(((await amb.req('GET', '/alvaras', undefined, helena)).corpo as { id: string }[]).map((x) => x.id)).not.toContain(a.id);
  });
});

describe('pedido de documentos pelo portal (250)', () => {
  it('o cliente envia item por item e o pedido se conclui com alerta', async () => {
    const listas = (await amb.req('GET', '/pedidos-documentos/listas', undefined, luisa)).corpo;
    expect(listas.peticao_inicial.itens.length).toBeGreaterThan(3);
    const p = (await amb.req('POST', `/clientes/${marcos}/pedidos-documentos`, { titulo: 'Documentos E2E', itens: 'RG\nComprovante de endereço\nRG', prazo: '2027-01-10' }, helena)).corpo;
    expect(p).toMatchObject({ itens: 2 });
    expect((await amb.req('POST', `/clientes/${marcos}/pedidos-documentos`, { titulo: 'Vazio', itens: '' }, helena)).status).toBe(400);
    const token = (await amb.req('POST', `/clientes/${marcos}/portal`, { validadeDias: 30 }, helena)).corpo.token as string;
    const abertos = (await amb.req('GET', `/portal/${token}/pedidos`)).corpo;
    const ped = abertos.find((x: { id: string }) => x.id === p.id);
    expect(ped.itens.map((i: { descricao: string; recebido: boolean }) => [i.descricao, i.recebido])).toEqual([['RG', false], ['Comprovante de endereço', false]]);
    const pdf = await pdfDe(1);
    const e1 = (await amb.req('POST', `/portal/${token}/documentos`, { arquivoNome: 'rg.pdf', mime: 'application/pdf', arquivoBase64: pdf, itemId: ped.itens[0].id })).corpo;
    expect(e1.pedidoConcluido).toBe(false);
    const e2 = (await amb.req('POST', `/portal/${token}/documentos`, { arquivoNome: 'endereco.pdf', mime: 'application/pdf', arquivoBase64: pdf, itemId: ped.itens[1].id })).corpo;
    expect(e2.pedidoConcluido).toBe(true);
    expect((await amb.req('POST', `/portal/${token}/documentos`, { arquivoNome: 'x.pdf', mime: 'application/pdf', arquivoBase64: pdf, itemId: ped.itens[1].id })).status).toBe(404);
    expect((await amb.req('GET', `/portal/${token}/pedidos`)).corpo.map((x: { id: string }) => x.id)).not.toContain(p.id);
    expect((await alertasDe(helena)).some((a) => a.titulo.endsWith('enviou todos os documentos pedidos'))).toBe(true);
    const doEscritorio = (await amb.req('GET', `/clientes/${marcos}/pedidos-documentos`, undefined, luisa)).corpo;
    expect(doEscritorio.find((x: { id: string }) => x.id === p.id)).toMatchObject({ status: 'concluido', itens: [expect.objectContaining({ descricao: 'RG' }), expect.anything()] });
    expect((await amb.req('POST', `/pedidos-documentos/${p.id}/cancelar`, {}, luisa)).status).toBe(400);
  });
});
