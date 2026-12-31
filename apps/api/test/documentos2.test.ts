// Unidades do bloco Documentos e IA: comparação de versões (163), campos condicionais (164),
// Word para PDF (168), digitalização (169), assinatura com certificado A1 (170) e a leitura das
// respostas da IA (161, 166 e 167). Sem banco.
import { createHash } from 'node:crypto';
import forge from 'node-forge';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { compararTextos, resumirIguais } from '../src/documentos/comparar.js';
import { assinarPdf, lerCertificado } from '../src/documentos/icp.js';
import { extrairTexto } from '../src/documentos/texto.js';
import { paragrafosDoDocx, pdfDosParagrafos } from '../src/documentos/word-pdf.js';
import { citacoes, lerRevisao, limparRascunho, palavrasDaPergunta } from '../src/ia/respostas.js';
import { gerarDocx } from '../src/modelos/docx.js';
import { preencher, resolverCondicoes } from '../src/modelos/preencher.js';
import { imagensParaPdf } from '../src/processos/protocolo.js';

describe('versões: comparação pelo texto', () => {
  it('acha parágrafos incluídos e removidos e resume os iguais', () => {
    const antes = ['Cláusula 1. Objeto.', 'Cláusula 2. Preço de R$ 1.000.', 'Cláusula 3. Multa de 10%.', 'A', 'B', 'C', 'D', 'E', 'Foro de BH.'].join('\n');
    const depois = ['Cláusula 1. Objeto.', 'Cláusula 2. Preço de R$ 1.200.', 'Cláusula 3. Multa de 10%.', 'A', 'B', 'C', 'D', 'E', 'Foro de BH.', 'Cláusula nova.'].join('\n');
    const r = compararTextos(antes, depois);
    expect(r).toMatchObject({ incluidos: 2, removidos: 1, simplificado: false });
    expect(r.trechos.filter((t) => t.tipo !== 'igual')).toEqual([
      { tipo: 'removido', texto: 'Cláusula 2. Preço de R$ 1.000.' },
      { tipo: 'incluido', texto: 'Cláusula 2. Preço de R$ 1.200.' },
      { tipo: 'incluido', texto: 'Cláusula nova.' },
    ]);
    const resumo = resumirIguais(r.trechos, 1);
    expect(resumo.some((t) => t.tipo === 'omitido' && t.quantidade >= 3)).toBe(true);
    expect(compararTextos('igual\n\n  igual  ', 'igual\nigual')).toMatchObject({ incluidos: 0, removidos: 0 });
  });
});

describe('modelos: blocos condicionais', () => {
  const valores = new Map<string, string | null>([['cliente.nome', 'ACME Ltda'], ['cliente.pessoa_juridica', 'sim'], ['cliente.pessoa_fisica', null], ['cliente.rg', null]]);

  it('escolhe o trecho certo, aceita "!" e blocos dentro de blocos', () => {
    const modelo = '{{cliente.nome}}{{#se cliente.pessoa_juridica}}, pessoa jurídica{{#se cliente.rg}}, RG {{cliente.rg}}{{/se}}{{#senao}}, pessoa física{{/se}}.\n{{#se !cliente.rg}}\nSem RG.\n{{/se}}';
    expect(preencher(modelo, valores)).toEqual({ texto: 'ACME Ltda, pessoa jurídica.\nSem RG.\n', faltando: [], desconhecidos: [], erros: [] });
  });

  it('aponta condição desconhecida e bloco sem fechar', () => {
    const r = resolverCondicoes('{{#se cliente.inexistente}}x{{/se}} {{#se cliente.nome}}aberto', valores);
    expect(r.desconhecidos).toEqual(['cliente.inexistente']);
    expect(r.erros).toEqual(['Há um {{#se ...}} sem o {{/se}} que o fecha.']);
    expect(r.texto).not.toMatch(/\{\{/);
  });

  it('resolve blocos reutilizáveis antes das condições e dos campos (backlog 430)', () => {
    const v = new Map<string, string | null>([
      ['cliente.nome', 'ACME Ltda'], ['cliente.pessoa_juridica', 'sim'],
      ['escritorio.endereco', 'Av. Afonso Pena, 1500'],
    ]);
    const blocos = [{ nome: 'rodape', conteudo: '{{#se cliente.pessoa_juridica}}PJ: {{/se}}{{cliente.nome}} — {{escritorio.endereco}}' }];
    const ok = preencher('Petição.\n{{bloco.rodape}}', v, blocos);
    expect(ok).toEqual({ texto: 'Petição.\nPJ: ACME Ltda — Av. Afonso Pena, 1500', faltando: [], desconhecidos: [], erros: [] });

    const falta = preencher('{{bloco.nao_cadastrado}}', v, blocos);
    expect(falta.texto).toBe('[[bloco não encontrado: nao_cadastrado]]');
    expect(falta.faltando).toEqual(['bloco.nao_cadastrado']);
    expect(falta.desconhecidos).toEqual([]);

    const ciclo = preencher('{{bloco.a}}', v, [{ nome: 'a', conteudo: '{{bloco.b}}' }, { nome: 'b', conteudo: '{{bloco.a}}' }]);
    expect(ciclo.erros[0]).toContain('Ciclo entre blocos');
  });
});

describe('Word para PDF (conversão própria)', () => {
  it('mantém título, negrito, alinhamento e o texto pesquisável', async () => {
    const docx = gerarDocx('# PROCURAÇÃO\n\n**OUTORGANTE:** Maria da Silva, brasileira, com ação contra o Banco — conforme “contrato”.\n\n' + 'Texto longo para quebrar linha. '.repeat(40), 'Procuração');
    const ps = paragrafosDoDocx(docx);
    expect(ps.some((p) => p.titulo || p.alinhamento === 'centro')).toBe(true);
    expect(ps.flatMap((p) => p.runs).some((r) => r.negrito && r.texto.includes('OUTORGANTE'))).toBe(true);
    const pdf = await pdfDosParagrafos(ps, 'Procuração');
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThanOrEqual(1);
    const t = await extrairTexto(pdf, 'application/pdf', 'p.pdf');
    expect(t.texto).toMatch(/PROCURAÇÃO/);
    expect(t.texto).toMatch(/Maria da Silva/);
    expect(t.texto).toMatch(/“contrato”/);
    expect(() => paragrafosDoDocx(Buffer.from('não é zip'))).toThrow();
  });
});

describe('digitalização: fotos viram um PDF', () => {
  it('uma página por foto; recusa o que não é imagem', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const pdf = await imagensParaPdf([{ dados: png }, { dados: png }, { dados: png }], 'Fotos');
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(3);
    await expect(imagensParaPdf([{ dados: Buffer.from('GIF89a') }])).rejects.toThrow(/JPG ou PNG/);
    // JPEG pequeno: o Buffer do Node fica num bloco compartilhado (byteOffset > 0).
    const jpg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
    expect(jpg.byteOffset).toBeGreaterThan(0);
    expect((await PDFDocument.load(await imagensParaPdf([{ dados: jpg }]))).getPageCount()).toBe(1);
  });
});

/** Certificado A1 de teste (autoassinado, no padrão de nome do e-CPF). */
function certificadoTeste(o: { senha: string; inicio: Date; fim: Date }) {
  const chaves = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = chaves.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = o.inicio;
  cert.validity.notAfter = o.fim;
  const nome = [{ name: 'commonName', value: 'MARIA ADVOGADA:12345678909' }, { name: 'organizationName', value: 'ICP-Brasil' }, { name: 'countryName', value: 'BR' }];
  cert.setSubject(nome);
  cert.setIssuer(nome);
  cert.sign(chaves.privateKey, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(chaves.privateKey, [cert], o.senha, { algorithm: '3des' });
  return { pfx: Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary'), cert };
}

describe('assinatura com certificado A1', () => {
  const agora = new Date('2026-12-03T12:00:00Z');
  const { pfx, cert } = certificadoTeste({ senha: 'segredo', inicio: new Date('2026-01-01'), fim: new Date('2027-01-01') });

  it('lê o titular e o CPF e recusa senha errada e certificado vencido', () => {
    expect(lerCertificado(pfx, 'segredo', agora)).toMatchObject({ titular: 'MARIA ADVOGADA', documento: '12345678909', icpBrasil: true });
    expect(() => lerCertificado(pfx, 'errada', agora)).toThrow('Senha do certificado incorreta.');
    expect(() => lerCertificado(pfx, 'segredo', new Date('2027-02-01'))).toThrow(/venceu/);
    expect(() => lerCertificado(Buffer.from('lixo'), 'x', agora)).toThrow(/não é um certificado/);
  }, 30_000);

  it('assina: o resumo dos bytes confere com a assinatura e o certificado; não assina de novo', async () => {
    const doc = await PDFDocument.create();
    doc.addPage().drawText('Petição de teste', { x: 50, y: 700, font: await doc.embedFont(StandardFonts.Helvetica), size: 14 });
    const original = Buffer.from(await doc.save());
    const { pdf } = await assinarPdf(original, pfx, 'segredo', { motivo: 'Petição', local: 'Belo Horizonte/MG' }, agora);
    const latin = pdf.toString('latin1');
    const faixa = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(latin)!.slice(1).map(Number);
    const [a, b, c, d] = faixa as [number, number, number, number];
    expect(a + b + d).toBeLessThanOrEqual(pdf.length);
    expect(c + d).toBe(pdf.length);
    const assinado = Buffer.concat([pdf.subarray(a, a + b), pdf.subarray(c, c + d)]);
    // O espaço da assinatura vem completado com zeros. Cortar os zeros do fim com uma expressão
    // regular falhava 1 vez em 256: quando a própria assinatura termina no byte 00. O tamanho certo
    // está no cabeçalho DER (tipo, tamanho), então a leitura para exatamente onde ele diz.
    const bytes = Buffer.from(pdf.subarray(a + b + 1, c - 1).toString('latin1'), 'hex');
    const n = bytes[1]! & 0x80 ? bytes[1]! & 0x7f : 0;
    const der = bytes.subarray(0, (n ? 2 + n + bytes.readUIntBE(2, n) : 2 + bytes[1]!));
    const p7 = forge.pkcs7.messageFromAsn1(forge.asn1.fromDer(der.toString('binary'))) as forge.pkcs7.PkcsSignedData & { rawCapture: { authenticatedAttributes: forge.asn1.Asn1[]; signature: string } };
    const atributos = p7.rawCapture.authenticatedAttributes;
    const resumo = atributos.find((x) => forge.asn1.derToOid((x.value as forge.asn1.Asn1[])[0]!.value as string) === forge.pki.oids.messageDigest!)!;
    const valor = (((resumo.value as forge.asn1.Asn1[])[1]!.value as forge.asn1.Asn1[])[0]!.value as string);
    expect(Buffer.from(valor, 'binary').toString('hex')).toBe(createHash('sha256').update(assinado).digest('hex'));
    // A assinatura RSA sobre os atributos confere com a chave do certificado.
    const conjunto = forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, atributos);
    const md = forge.md.sha256.create().update(forge.asn1.toDer(conjunto).getBytes());
    expect((cert.publicKey as forge.pki.rsa.PublicKey).verify(md.digest().getBytes(), p7.rawCapture.signature)).toBe(true);
    await expect(assinarPdf(pdf, pfx, 'segredo', { motivo: 'de novo' }, agora)).rejects.toThrow(/já tem uma assinatura/);
  }, 60_000);
});

describe('respostas da IA', () => {
  it('revisão: cada ponto da lista tem situação; o que a IA não analisou fica em atenção', () => {
    const r = lerRevisao('Segue:\n{"pontos": [{"ponto": "Foro de eleição", "situacao": "ok", "trecho": "foro de BH", "comentario": "Ok."}, {"ponto": "Multa", "situacao": "estranho", "comentario": "?"}], "resumo": "Bom."}',
      ['Foro de eleição ou cláusula arbitral', 'Multa por atraso', 'Assinaturas']);
    expect(r.pontos.map((p) => p.situacao)).toEqual(['ok', 'atencao', 'atencao']);
    expect(r.pontos[2]!.comentario).toMatch(/não analisou/);
    expect(r.resumo).toBe('Bom.');
    expect(() => lerRevisao('sem json', ['x'])).toThrow(/formato/);
  }, 90_000); // RSA em JavaScript puro: com os testes em paralelo, a máquina fica ocupada

  it('pergunta ao acervo: palavras úteis e citações válidas', () => {
    expect(palavrasDaPergunta('Quais contratos têm cláusula de multa acima de 10%?')).toEqual(['multa']);
    expect(palavrasDaPergunta('reajuste pelo IGP-M nos aluguéis')).toEqual(['reajuste', 'igp', 'alugueis']);
    expect(citacoes('Veja [2] e [1][2]; o [9] não existe.', 3)).toEqual([1, 2]);
  });

  it('rascunho: tira o texto antes do título e as cercas de código', () => {
    expect(limparRascunho('Claro! Aqui está:\n```\n# CONTESTAÇÃO\n\nTexto\n```')).toBe('# CONTESTAÇÃO\n\nTexto');
  });
});
