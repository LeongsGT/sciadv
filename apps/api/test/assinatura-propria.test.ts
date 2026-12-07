import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import forge from 'node-forge';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  gerarCodigoValidacao, gerarFolhaAssinaturasPdf, normalizarCodigoValidacao, normalizarDocumento, normalizarSha256,
} from '../src/documentos/assinatura-propria.js';
import {
  assinarPdf, lerRespostaTsa, montarRequisicaoTsa, solicitarCarimboTempo, verificarPdfAssinado,
} from '../src/documentos/icp.js';

function criarPfxTeste(cn = 'HELENA ANDRADE:12345678909', org = 'ICP-Brasil') {
  const chaves = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = chaves.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date('2026-01-01T00:00:00Z');
  cert.validity.notAfter = new Date('2027-12-31T23:59:59Z');
  const attrs = [{ name: 'commonName', value: cn }, { name: 'organizationName', value: org }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(chaves.privateKey, forge.md.sha256.create());
  const asn1 = forge.pkcs12.toPkcs12Asn1(chaves.privateKey, [cert], 'segredo', { algorithm: '3des' });
  return Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary');
}

async function criarPdfSimples(texto = 'Contrato de honorarios') {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 400]);
  page.drawText(texto, { x: 40, y: 340, size: 12 });
  return Buffer.from(await doc.save());
}

const PNG_1X1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('assinatura própria: código de validação e folha de assinaturas (backlog 420)', () => {
  it('gera código XXXX-XXXX-XXXX sem caracteres ambíguos e normaliza entrada', () => {
    const cod = gerarCodigoValidacao();
    expect(cod).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(cod).not.toMatch(/[01OIL]/);
    expect(normalizarCodigoValidacao(`  ${cod.toLowerCase()}  `)).toBe(cod);
    expect(normalizarCodigoValidacao('invalido')).toBeNull();
    expect(normalizarDocumento('123.456.789-09')).toBe('12345678909');
    expect(normalizarDocumento('12345')).toBeNull();
    expect(normalizarSha256('A'.repeat(64))).toBe('a'.repeat(64));
    expect(normalizarSha256('curto')).toBeNull();
  });

  it('anexa folha de assinaturas ao PDF com rubrica PNG opcional', async () => {
    const original = await criarPdfSimples();
    const sha = createHash('sha256').update(original).digest('hex');
    const final = await gerarFolhaAssinaturasPdf(original, {
      titulo: 'Procuração Ad Judicia',
      escritorio: 'Andrade & Silva Advogados',
      codigoValidacao: 'ABCD-2345-EFGH',
      sha256Original: sha,
      signatarios: [
        { nome: 'Marcos Pereira', assinadoEm: '2026-12-07T15:00:00Z', ip: '127.0.0.1', sha256: sha, rubrica: PNG_1X1 },
      ],
    });
    const doc = await PDFDocument.load(final);
    expect(doc.getPageCount()).toBe(2);
  });
});

describe('ICP-Brasil: verificação criptográfica de PDF assinado e carimbo do tempo (backlog 419)', () => {
  it('verifica PDF não assinado, PDF assinado íntegro e detecta PDF adulterado', async () => {
    const original = await criarPdfSimples('Peticao inicial integra');
    expect(verificarPdfAssinado(original).assinado).toBe(false);

    const pfx = criarPfxTeste();
    const agora = new Date('2026-12-07T15:00:00Z');
    const { pdf } = await assinarPdf(original, pfx, 'segredo', { motivo: 'Protocolo', local: 'Belo Horizonte/MG' }, agora);

    const ok = verificarPdfAssinado(pdf, agora);
    expect(ok.assinado).toBe(true);
    expect(ok.integra).toBe(true);
    expect(ok.assinaturas).toHaveLength(1);
    expect(ok.assinaturas[0]).toMatchObject({
      titular: 'HELENA ANDRADE',
      documento: '12345678909',
      icpBrasil: true,
      integridadeOk: true,
      assinaturaOk: true,
      cobreTodoArquivo: true,
      problemas: [],
    });

    // Alterar 1 byte dentro da faixa assinada quebra a integridade imediatamente.
    const adulterado = Buffer.from(pdf);
    const pos = adulterado.indexOf('Peticao inicial');
    if (pos > 0) adulterado[pos] = 'X'.charCodeAt(0);
    else adulterado[10] = adulterado[10]! ^ 0xff;
    const ruim = verificarPdfAssinado(adulterado, agora);
    expect(ruim.assinado).toBe(true);
    expect(ruim.integra).toBe(false);
    expect(ruim.assinaturas[0]!.integridadeOk).toBe(false);

    // Acrescentar bytes após a assinatura é sinalizado.
    const acrescido = Buffer.concat([pdf, Buffer.from('\n% extra')]);
    const extra = verificarPdfAssinado(acrescido, agora);
    expect(extra.integra).toBe(false);
    expect(extra.assinaturas[0]!.cobreTodoArquivo).toBe(false);
  });

  it('monta requisição RFC 3161 e solicita carimbo do tempo a uma TSA', async () => {
    const sha = createHash('sha256').update('pdf-teste').digest();
    const reqDer = montarRequisicaoTsa(sha);
    expect(reqDer[0]).toBe(0x30); // ASN.1 SEQUENCE

    const respOk = Buffer.from(forge.asn1.toDer(
      forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SEQUENCE, true, [
        forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SEQUENCE, true, [
          forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.INTEGER, false, String.fromCharCode(0)),
        ]),
      ]),
    ).getBytes(), 'binary');
    expect(lerRespostaTsa(respOk)).toEqual({ status: 0, concedido: true });

    const respNegada = Buffer.from(forge.asn1.toDer(
      forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SEQUENCE, true, [
        forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SEQUENCE, true, [
          forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.INTEGER, false, String.fromCharCode(2)),
        ]),
      ]),
    ).getBytes(), 'binary');
    expect(lerRespostaTsa(respNegada)).toEqual({ status: 2, concedido: false });

    const servidor = createServer((req, res) => {
      expect(req.headers['content-type']).toBe('application/timestamp-query');
      res.writeHead(200, { 'content-type': 'application/timestamp-reply' });
      res.end(respOk);
    });
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', () => r()));
    const { port } = servidor.address() as { port: number };
    try {
      const carimbo = await solicitarCarimboTempo(Buffer.from('%PDF-1.4 teste'), `http://127.0.0.1:${port}/tsa`);
      expect(carimbo.autoridade).toBe(`127.0.0.1:${port}`);
      expect(carimbo.sha256).toHaveLength(64);
    } finally {
      await new Promise<void>((r) => servidor.close(() => r()));
    }
  });
});
