// Testes de unidade da produção jurídica (backlog 241 a 250): conferência da peça sem IA, junção
// de PDFs com índice, divisão do levantamento do alvará e itens do pedido de documentos.
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { conferirPeca } from '../src/documentos/conferir-peca.js';
import { juntarPdfs } from '../src/processos/protocolo.js';

// Os controles leem a configuração ao carregar; aqui só as funções puras deles importam.
process.env.DATABASE_URL ||= 'postgres://teste@localhost:1/teste';
const { itensDoPedido } = await import('../src/clientes/pedidos-documentos.controller.js');
const { textoParaPeca } = await import('../src/documentos/pecas.controller.js');
const { dividirLevantamento } = await import('../src/processos/alvaras.controller.js');

const ficha = {
  numeroCnj: '0001234-56.2025.8.13.0024', orgaoJulgador: '3ª Vara Cível de Belo Horizonte', tipoPeca: 'peticao_inicial',
  partes: [{ nome: 'Marcos Vinícius Pereira', polo: 'ativo', ehCliente: true }, { nome: 'Banco Horizonte S/A', polo: 'passivo', ehCliente: false }],
};
const situacao = (pontos: ReturnType<typeof conferirPeca>, ponto: string) => pontos.find((p) => p.ponto === ponto)?.situacao;

describe('conferirPeca', () => {
  it('peça completa: tudo ok', () => {
    const t = `Excelentíssimo Juízo da 3ª Vara Cível de Belo Horizonte. MARCOS VINICIUS PEREIRA move ação contra BANCO HORIZONTE.
      Requer a procedência. Dá-se à causa o valor da causa de R$ 10.000,00.\n_______\nOAB/MG 123`;
    const p = conferirPeca(t, ficha);
    expect(p.every((x) => x.situacao === 'ok')).toBe(true);
    expect(p.map((x) => x.ponto)).toEqual(['Número do processo', 'Parte: Marcos Vinícius Pereira', 'Parte: Banco Horizonte S/A', 'Juízo',
      'Campos por preencher', 'Pedidos', 'Valor da causa']);
  });

  it('acusa número de outro processo, parte ausente, marcas e o que falta', () => {
    const p = conferirPeca('No processo 9999999-99.2020.8.13.0001, o banco Horizonte... {{cliente.nome}} [completar fatos] xxx', { ...ficha, tipoPeca: 'contestacao' });
    expect(p.find((x) => x.ponto === 'Número do processo')).toMatchObject({ situacao: 'atencao', trecho: '9999999-99.2020.8.13.0001' });
    expect(situacao(p, 'Parte: Marcos Vinícius Pereira')).toBe('atencao');
    expect(situacao(p, 'Parte: Banco Horizonte S/A')).toBe('ok');
    expect(situacao(p, 'Juízo')).toBe('atencao');
    expect(p.find((x) => x.ponto === 'Campos por preencher')).toMatchObject({ situacao: 'falta', trecho: '{{cliente.nome}} · [completar fatos] · xxx' });
    expect(situacao(p, 'Pedidos')).toBe('falta');
    expect(situacao(p, 'Valor da causa')).toBeUndefined();
    expect(situacao(p, 'Assinatura')).toBe('atencao');
  });

  it('sem número citado: só avisa fora da inicial; sem ficha, não confere', () => {
    expect(situacao(conferirPeca('Requer. OAB 1', { ...ficha, tipoPeca: 'manifestacao' }), 'Número do processo')).toBe('atencao');
    expect(situacao(conferirPeca('Requer. OAB 1', ficha), 'Número do processo')).toBe('ok');
    const vazio = conferirPeca('texto OAB', { numeroCnj: null, orgaoJulgador: null, partes: [{ nome: 'de da', polo: 'ativo', ehCliente: true }], tipoPeca: 'outra' });
    expect(vazio.map((x) => x.ponto)).toEqual(['Campos por preencher']);
  });
});

describe('juntarPdfs', () => {
  const pdf = async (n: number) => {
    const d = await PDFDocument.create();
    for (let i = 0; i < n; i++) d.addPage([300, 400]);
    return Buffer.from(await d.save());
  };

  it('índice na frente, páginas contadas e numeradas', async () => {
    const r = await juntarPdfs([{ nome: 'a.pdf', pdf: await pdf(2) }, { nome: 'b.pdf', pdf: await pdf(1) }], 'Título');
    expect(r.indice).toEqual([{ nome: 'a.pdf', de: 2, ate: 3 }, { nome: 'b.pdf', de: 4, ate: 4 }]);
    expect((await PDFDocument.load(r.pdf)).getPageCount()).toBe(4);
  });

  it('índice longo ocupa mais páginas', async () => {
    const itens = await Promise.all(Array.from({ length: 31 }, async (_, i) => ({ nome: `doc${i}.pdf`, pdf: await pdf(1) })));
    const r = await juntarPdfs(itens, 'Muitos');
    expect(r.indice[0]).toEqual({ nome: 'doc0.pdf', de: 3, ate: 3 });
    expect((await PDFDocument.load(r.pdf)).getPageCount()).toBe(33);
  });

  it('recusa o que não abre como PDF', async () => {
    await expect(juntarPdfs([{ nome: 'ruim.pdf', pdf: Buffer.from('não é pdf') }], 'x')).rejects.toThrow(/ruim\.pdf/);
  });
});

describe('alvarás e pedidos', () => {
  it('divide o levantamento em centavos', () => {
    expect(dividirLevantamento(10333.33, 30)).toEqual({ honorarios: 3100, repasse: 7233.33 });
    expect(dividirLevantamento(100, null)).toEqual({ honorarios: 0, repasse: 100 });
    expect(dividirLevantamento(0.1, 33.33)).toEqual({ honorarios: 0.03, repasse: 0.07 });
  });

  it('itens do pedido: linhas, sem repetidos e com limite', () => {
    expect(itensDoPedido('RG\n\n  CPF \nRG\nx')).toEqual(['RG', 'CPF']);
    expect(itensDoPedido(['A1', 'B2'])).toEqual(['A1', 'B2']);
    expect(() => itensDoPedido('')).toThrow(/pelo menos um/);
    expect(() => itensDoPedido(Array.from({ length: 31 }, (_, i) => `Item ${i}`))).toThrow(/30/);
  });

  it('texto do julgado para a peça', () => {
    expect(textoParaPeca({ tipo: 'tese', texto: ' Tese. ', tribunal: null, numero: null, relator: null, julgado_em: null, link: null })).toBe('Tese.');
    expect(textoParaPeca({ tipo: 'julgado', texto: 'Ementa', tribunal: 'TJMG', numero: 'AC 1', relator: 'Fulano', julgado_em: '2024-02-01', link: 'https://x.test/1' }))
      .toBe('"Ementa"\n(TJMG, AC 1, Rel. Fulano, j. 01/02/2024. Disponível em: https://x.test/1.)');
  });
});
