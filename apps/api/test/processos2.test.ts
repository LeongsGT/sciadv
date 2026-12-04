// Unidades do bloco Processos e tribunais: cálculo judicial (157), leitura da consulta pública do
// eSAJ (151 e 152) e preparo dos PDFs para o protocolo (160). Sem banco.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { lerPaginaEsaj, poloDe } from '../src/andamentos/esaj.js';
import { calcular, mesesEntre, seriesNecessarias } from '../src/calculos/calculo.js';
import { dividirPdf, imagemParaPdf } from '../src/processos/protocolo.js';

describe('cálculo judicial', () => {
  const meses2024 = Object.fromEntries(mesesEntre('2024-01-01', '2025-01-01').map((m) => [m, 0.5]));

  it('correção por índice mensal e juros simples de 1% ao mês', () => {
    const r = calcular({
      parcelas: [{ descricao: 'Aluguel', valor: 1000, data: '2024-01-10' }], dataCalculo: '2025-01-10',
      correcao: 'ipca', juros: 'simples', taxaJurosMensal: 1, multa523: true, honorariosCumprimento: true, honorariosPercentual: 10,
    }, { ipca: meses2024 });
    const fator = 1.005 ** 12;
    expect(r.linhas[0]!.fatorCorrecao).toBeCloseTo(fator, 6);
    expect(r.linhas[0]!.corrigido).toBeCloseTo(1000 * fator, 2);
    expect(r.linhas[0]!.jurosPercentual).toBeCloseTo(12.2, 4); // 366 dias / 30
    expect(r.subtotal).toBeCloseTo(r.linhas[0]!.total, 2);
    expect(r.multa).toBeCloseTo(r.subtotal * 0.1, 2);
    expect(r.honorariosCumprimento).toBeCloseTo(r.subtotal * 0.1, 2);
    expect(r.total).toBeCloseTo(r.subtotal + r.multa + r.honorariosCumprimento + r.honorarios, 2);
    expect(r.avisos).toEqual([]);
    expect(r.memoria.join(' ')).toMatch(/IPCA/);
  });

  it('SELIC sozinha (já inclui correção) e SELIC menos IPCA (Lei 14.905/2024)', () => {
    const selic = Object.fromEntries(mesesEntre('2024-01-01', '2025-01-01').map((m) => [m, 1]));
    const so = calcular({ parcelas: [{ descricao: 'x', valor: 100, data: '2024-01-01' }], dataCalculo: '2025-01-01', correcao: 'selic', juros: 'simples' }, { selic });
    expect(so.linhas[0]).toMatchObject({ fatorCorrecao: 1.12, jurosPercentual: 0, total: 112 });
    const ipca = Object.fromEntries(mesesEntre('2024-01-01', '2025-01-01').map((m, i) => [m, i === 0 ? 1.5 : 0.4]));
    const menos = calcular({ parcelas: [{ descricao: 'x', valor: 100, data: '2024-01-01' }], dataCalculo: '2025-01-01', correcao: 'ipca', juros: 'selic_menos_ipca' }, { selic, ipca });
    expect(menos.linhas[0]!.jurosPercentual).toBeCloseTo(11 * 0.6, 4); // janeiro: 1 - 1,5 < 0 conta zero
    expect(seriesNecessarias({ correcao: 'ipca', juros: 'selic_menos_ipca' }).sort()).toEqual(['ipca', 'selic']);
  });

  it('índice ainda não publicado vira aviso, não erro', () => {
    const r = calcular({ parcelas: [{ descricao: 'x', valor: 100, data: '2024-11-05' }], dataCalculo: '2025-01-05', correcao: 'inpc', juros: 'nenhum' }, { inpc: { '2024-11': 0.3 } });
    expect(r.avisos).toEqual(['INPC de 12/2024 ainda não publicado: contado como zero.']);
    expect(r.linhas[0]!.fatorCorrecao).toBeCloseTo(1.003, 6);
  });
});

describe('consulta pública do eSAJ', () => {
  const pagina = `<html><body>
    <span id="classeProcesso">Procedimento Comum Cível</span><span id="assuntoProcesso">Indenização por Dano Moral</span>
    <span id="foroProcesso">Foro Central Cível</span><span id="varaProcesso">5ª Vara Cível</span><span id="juizProcesso">Fulana de Tal</span>
    <div id="valorAcaoProcesso">R$         12.345,67</div>
    <table id="tableTodasPartes">
      <tr><td><span class="mensagemExibindo tipoDeParticipacao">Reqte&nbsp;</span></td>
          <td class="nomeParteEAdvogado">Maria da Silva<br><span class="mensagemExibindo">Advogada:</span> Ana Souza</td></tr>
      <tr><td><span class="mensagemExibindo tipoDeParticipacao">Reqdo</span></td>
          <td class="nomeParteEAdvogado">Banco Exemplo S.A.<br><span class="mensagemExibindo">Advogado:</span> João Lima</td></tr>
    </table>
    <tbody id="tabelaTodasMovimentacoes">
      <tr><td class="dataMovimentacao">02/12/2026</td><td></td><td class="descricaoMovimentacao">Conclusos para Despacho</td></tr>
      <tr><td class="dataMovimentacao">01/12/2026</td><td></td><td class="descricaoMovimentacao">Juntada de Petição<br><span style="font-style: italic;">Petição Intermediária</span></td></tr>
    </tbody></body></html>`;

  it('lê classe, vara, juiz, valor, partes com advogados e movimentações', () => {
    const p = lerPaginaEsaj(pagina);
    expect(p).toMatchObject({ classe: 'Procedimento Comum Cível', vara: '5ª Vara Cível', juiz: 'Fulana de Tal', valor: 12345.67 });
    expect(p.partes).toEqual([
      { nome: 'Maria da Silva', tipo: 'Reqte', polo: 'ativo', advogados: ['Ana Souza'] },
      { nome: 'Banco Exemplo S.A.', tipo: 'Reqdo', polo: 'passivo', advogados: ['João Lima'] },
    ]);
    expect(p.movimentos).toEqual([
      { data: '2026-12-02', descricao: 'Conclusos para Despacho', complemento: null },
      { data: '2026-12-01', descricao: 'Juntada de Petição', complemento: 'Petição Intermediária' },
    ]);
  });

  it('polo pelo rótulo e mensagens claras para captcha e processo inexistente', () => {
    expect(['Exeqte', 'Apelado', 'Interessado'].map(poloDe)).toEqual(['ativo', 'passivo', 'terceiro']);
    expect(() => lerPaginaEsaj('<html>Digite o captcha</html>')).toThrow(/captcha/);
    expect(() => lerPaginaEsaj('<html>Não existem informações disponíveis para os parâmetros informados.</html>')).toThrow(/não encontrado/);
  });
});

describe('protocolo: PDFs no limite do sistema', () => {
  it('divide por páginas até caber; imagem vira PDF', async () => {
    const doc = await PDFDocument.create();
    const f = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 12; i++) doc.addPage().drawText(`Página ${i + 1} `.repeat(200), { x: 10, y: 400, size: 8, font: f, maxWidth: 560, lineHeight: 10 });
    const pdf = Buffer.from(await doc.save({ useObjectStreams: false }));
    const limite = Math.ceil(pdf.length / 3);
    const partes = await dividirPdf(pdf, limite);
    expect(partes.length).toBeGreaterThan(2);
    expect(partes.every((p) => p.length <= limite)).toBe(true);
    let total = 0;
    for (const p of partes) total += (await PDFDocument.load(p)).getPageCount();
    expect(total).toBe(12);
    expect(await dividirPdf(pdf, pdf.length + 1)).toEqual([pdf]);
    // PNG mínimo 1x1.
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    expect((await PDFDocument.load(await imagemParaPdf(png, 'image/png'))).getPageCount()).toBe(1);
  });
});
