import { describe, expect, it } from 'vitest';
import { lerZip } from '../src/documentos/texto.js';
import { gerarCsvDeLinhas, mapearColunas } from '../src/equipe/importar-outros.js';
import { DEMO } from './ambiente.js';
import { amb, helena, luisa, prepararAmbiente } from './apoio.js';
import { cnj } from './ambiente.js';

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

    // A prova registrada é a do papel de quem responde. Sem isso, a associada respondia a prova de
    // sócio administrador e ficava registrada como sócia aprovada, sem ter feito a prova dela — e a
    // lista por papel, que é o que a gestão olha para saber quem está treinado, deixava de valer.
    const outroPapel = await amb.req('POST', '/treinamento-prova', { papel: 'socio_admin', respostas: [0, 0, 0] }, luisa);
    expect(outroPapel.status).toBe(400);
    expect(String(outroPapel.corpo.message)).toContain('a sua é a de advogado');

    // Ler as perguntas de outro papel continua liberado: serve para estudar.
    expect((await amb.req('GET', '/treinamento-prova?papel=socio_admin', undefined, luisa)).status).toBe(200);
  });

  // Importar processo cadastra também o cliente que ainda não estava na carteira. Desfazer o lote
  // tem de levar esse cliente embora: senão o escritório fica com um cliente que nunca existiu,
  // vindo de uma planilha que ele mandou descartar. O que já estava na carteira, porém, fica.
  it('475: desfazer a importação leva o cliente que ela mesma cadastrou, e só ele', async () => {
    const novo = `Cliente Nascido na Planilha ${Date.now().toString().slice(-6)}`;
    const csv = ['Numero,Cliente,Responsavel',
      `${cnj(910001)},${novo},Helena Andrade`,
      `${cnj(910002)},Construtora Horizonte Ltda.,Helena Andrade`].join('\n');
    const mapa = { Numero: 'numero', Cliente: 'cliente', Responsavel: 'responsavel' };

    const r = await amb.req('POST', '/importar/outros', {
      tipo: 'processos', sistemaOrigem: 'astrea', arquivoNome: 'processos.csv',
      arquivoBase64: Buffer.from(csv, 'utf8').toString('base64'), mapeamento: mapa, confirmar: true,
    }, helena);
    expect(r.status).toBe(200);
    expect(r.corpo.importadas).toBe(2);

    const naCarteira = async (nome: string) => (await amb.req('GET', '/clientes', undefined, helena))
      .corpo.some((c: { nome: string }) => c.nome === nome);
    expect(await naCarteira(novo)).toBe(true);

    const des = await amb.req('POST', `/importar/lotes/${r.corpo.importacaoId}/desfazer`, {}, helena);
    expect(des.status).toBe(200);
    expect((des.corpo.removidos as Record<string, number>).clientes).toBe(1);
    expect(await naCarteira(novo)).toBe(false);
    // A Construtora Horizonte Ltda. é cliente de verdade do escritório, de antes da planilha, e a
    // planilha só apontou para ela: continua na carteira depois do desfazer.
    expect(await naCarteira('Construtora Horizonte Ltda.')).toBe(true);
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

    // A chave de ativação não sai no arquivo. Uma chave emitida sem escritório vale em qualquer um,
    // e o arquivo exportado sai do escritório por definição: quem o recebesse ativaria o mesmo
    // plano, com os mesmos assentos, até o vencimento. Plano, assentos e validade continuam lá,
    // porque isso é informação do escritório; a chave que os concede, não.
    const licencas = zip.get('dados/licencas.json');
    if (licencas) {
      const linhas = JSON.parse(licencas.toString('utf8')) as Record<string, unknown>[];
      for (const l of linhas) expect(Object.keys(l)).not.toContain('chave_offline');
      expect(zip.get('csv/licencas.csv')!.toString('utf8')).not.toContain('SCIA1.');
      expect(JSON.stringify(JSON.parse(zip.get('dicionario.json')!.toString('utf8')))).not.toContain('chave_offline');
    }
    // Nenhum arquivo do pacote carrega uma chave, em qualquer formato.
    for (const [caminho, conteudo] of zip) {
      expect(conteudo.toString('utf8').includes('SCIA1.'), caminho).toBe(false);
    }
  });
});
