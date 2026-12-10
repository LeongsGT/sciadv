import { describe, expect, it } from 'vitest';
import { lerZip } from '../src/documentos/texto.js';
import { gerarCsvDeLinhas, mapearColunas } from '../src/equipe/importar-outros.js';
import { DEMO } from './ambiente.js';
import { amb, helena, luisa, prepararAmbiente } from './apoio.js';

// Testes do Pacote G: importadores, ensaio, conferência, coexistência, acompanhamento, prova,
// desfazer importação inteira e exportação documentada (backlog 467 a 476).

prepararAmbiente('migracao-implantacao');

describe('migração e implantação (backlog 467 a 476)', () => {
  it('mapeamento manual de colunas e gerador de CSV UTF-8 funcionam em unidade', () => {
    const m = mapearColunas(['Coluna X', 'Quando', 'Texto do ato'], 'andamentos', {
      'Coluna X': 'numero',
      Quando: 'data',
      'Texto do ato': 'descricao',
    });
    expect(m.faltando).toEqual([]);
    expect(m.colunas.map((c) => c.campo)).toEqual(['numero', 'data', 'descricao']);

    const csv = gerarCsvDeLinhas([{ nome: 'Maria, Silva', obs: 'Linha "1"' }]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"Maria, Silva"');
    expect(csv).toContain('"Linha ""1"""');
  });

  it('467-472 e 475: ensaio não grava nada, coexistência ignora duplicados, assina relatório e desfaz lote inteiro', async () => {
    const proc = await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena);
    expect(proc.status).toBe(200);
    const cnj = proc.corpo.numero_cnj as string;

    const csv = [
      'Coluna CNJ;Data do ato;Movimentacao',
      `${cnj};2026-11-15;Despacho importado no lote de migração`,
    ].join('\n');
    const base64 = Buffer.from(csv, 'utf8').toString('base64');
    const mapeamento = { 'Coluna CNJ': 'numero', 'Data do ato': 'data', Movimentacao: 'descricao' };

    // 1. Ensaio (471): não grava nada no banco.
    const ensaio = await amb.req('POST', '/importar/outros', {
      tipo: 'andamentos',
      sistemaOrigem: 'astrea',
      arquivoNome: 'andamentos-astrea.csv',
      arquivoBase64: base64,
      mapeamento,
      confirmar: false,
    }, helena);
    expect(ensaio.status).toBe(200);
    expect(ensaio.corpo.ensaio).toBe(true);
    expect(ensaio.corpo.validas).toBe(1);
    expect(ensaio.corpo.importadas).toBe(0);
    expect(ensaio.corpo.importacaoId).toBeNull();

    // 2. Importação real: grava e devolve importacaoId.
    const real = await amb.req('POST', '/importar/outros', {
      tipo: 'andamentos',
      sistemaOrigem: 'astrea',
      arquivoNome: 'andamentos-astrea.csv',
      arquivoBase64: base64,
      mapeamento,
      confirmar: true,
    }, helena);
    expect(real.status).toBe(200);
    expect(real.corpo.ensaio).toBe(false);
    expect(real.corpo.importadas).toBe(1);
    const loteId = real.corpo.importacaoId as string;
    expect(loteId).toBeTruthy();

    // 3. Coexistência (472): importar de novo o mesmo arquivo ignora o duplicado sem erro.
    const coex = await amb.req('POST', '/importar/outros', {
      tipo: 'andamentos',
      sistemaOrigem: 'astrea',
      coexistencia: true,
      arquivoNome: 'andamentos-astrea.csv',
      arquivoBase64: base64,
      mapeamento,
      confirmar: true,
    }, helena);
    expect(coex.status).toBe(200);
    expect(coex.corpo.duplicadas).toBe(1);
    expect(coex.corpo.importadas).toBe(0);

    // 4. Relatório e assinatura do escritório (470).
    const rel = await amb.req('GET', `/importar/lotes/${loteId}/relatorio`, undefined, helena);
    expect(rel.status).toBe(200);
    expect(rel.corpo.sistema_origem).toBe('astrea');

    const ass = await amb.req('POST', `/importar/lotes/${loteId}/assinar`, { observacao: 'Conferido pela sócia' }, helena);
    expect(ass.status).toBe(200);
    expect(ass.corpo.assinada_em).toBeTruthy();

    // 5. Desfazer importação inteira (475) e impedir desfazer duas vezes.
    const des = await amb.req('POST', `/importar/lotes/${loteId}/desfazer`, {}, helena);
    expect(des.status).toBe(200);
    expect(des.corpo.desfeita).toBe(true);
    expect((des.corpo.removidos as Record<string, number>).andamentos).toBe(1);

    const des2 = await amb.req('POST', `/importar/lotes/${loteId}/desfazer`, {}, helena);
    expect(des2.status).toBe(400);
  });

  it('473: acompanhamento diário das 2 primeiras semanas lista 10 dias e registra conferência', async () => {
    const inicial = await amb.req('GET', '/implantacao/acompanhamento', undefined, helena);
    expect(inicial.status).toBe(200);
    expect(inicial.corpo.total).toBe(10);

    const marcar = await amb.req('POST', '/implantacao/acompanhamento/1', {
      situacao: 'ok',
      observacao: 'Todas as publicações conferidas no dia 1.',
    }, helena);
    expect(marcar.status).toBe(200);

    const depois = await amb.req('GET', '/implantacao/acompanhamento', undefined, helena);
    expect(depois.corpo.concluidos).toBe(1);
  });

  it('474: prova curta de treinamento por papel corrige, aprova e registra quem fez', async () => {
    const prova = await amb.req('GET', '/treinamento-prova?papel=advogado', undefined, luisa);
    expect(prova.status).toBe(200);
    expect((prova.corpo.perguntas as unknown[]).length).toBe(3);

    const resp = await amb.req('POST', '/treinamento-prova', {
      papel: 'advogado',
      respostas: [1, 0, 1],
    }, luisa);
    expect(resp.status).toBe(200);
    expect(resp.corpo.aprovado).toBe(true);
    expect(resp.corpo.acertos).toBe(3);

    const depois = await amb.req('GET', '/treinamento-prova?papel=advogado', undefined, helena);
    expect((depois.corpo.registros as { aprovado: boolean }[]).some((r) => r.aprovado)).toBe(true);
  });

  it('476: exportação completa inclui dicionario.json, DICIONARIO.md e CSVs legíveis fora do SciAdv', async () => {
    const r = await fetch(`${amb.api}/exportacao`, { headers: { authorization: `Bearer ${helena}` } });
    expect(r.status).toBe(200);
    const buf = Buffer.from(await r.arrayBuffer());
    const zip = lerZip(buf);
    expect(zip.has('dicionario.json')).toBe(true);
    expect(zip.has('DICIONARIO.md')).toBe(true);
    expect(zip.has('csv/processos.csv')).toBe(true);
    expect(zip.get('DICIONARIO.md')!.toString('utf8')).toContain('## processos');
  });
});
