import { createHash } from 'node:crypto';
import forge from 'node-forge';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { DEMO } from './ambiente.js';
import { amb, helena, luisa, prepararAmbiente } from './apoio.js';

// Assinatura própria do SciAdv, validação pública e verificação ICP-Brasil (backlog 419 e 420).

prepararAmbiente('assinatura-propria');

async function pdfSimples(texto: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 400]);
  page.drawText(texto, { x: 40, y: 340, size: 12 });
  return Buffer.from(await doc.save());
}

function pfxTeste(): Buffer {
  const chaves = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = chaves.publicKey;
  cert.serialNumber = '02';
  cert.validity.notBefore = new Date('2026-01-01T00:00:00Z');
  cert.validity.notAfter = new Date('2027-12-31T23:59:59Z');
  const attrs = [{ name: 'commonName', value: 'HELENA ANDRADE:12345678909' }, { name: 'organizationName', value: 'ICP-Brasil' }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(chaves.privateKey, forge.md.sha256.create());
  const asn1 = forge.pkcs12.toPkcs12Asn1(chaves.privateKey, [cert], 'segredo', { algorithm: '3des' });
  return Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary');
}

describe('assinatura própria do SciAdv, validação pública e verificação ICP (419 e 420)', () => {

  async function subirPdf(nome: string, texto: string): Promise<{ id: string; bytes: Buffer }> {
    const bytes = await pdfSimples(texto);
    const r = await amb.req('POST', '/documentos', {
      processoId: DEMO.procHorizonte, tipo: 'contrato', arquivoNome: nome,
      mime: 'application/pdf', arquivoBase64: bytes.toString('base64'),
    }, helena);
    expect(r.status).toBe(201);
    return { id: r.corpo.id as string, bytes };
  }

  it('fluxo completo com dois signatários, validação pública íntegra vs adulterada e revogação pela gestão', async () => {
    const doc = await subirPdf('contrato-sciadv.pdf', 'Contrato de honorarios SciAdv');
    const criado = await amb.req('POST', `/documentos/${doc.id}/assinatura/sciadv`, {
      validadeDias: 10,
      mostrarSignatarios: true,
      signatarios: [
        { nome: 'Marcos Pereira', email: 'marcos@exemplo.com', documento: '111.222.333-44' },
        { nome: 'Helena Andrade', email: 'helena@exemplo.com' },
      ],
    }, helena);
    expect(criado.status).toBe(201);
    const { id: assinaturaId, signatarios } = criado.corpo as { id: string; signatarios: { nome: string; token: string }[] };
    expect(signatarios).toHaveLength(2);
    const [t1, t2] = [signatarios[0]!.token, signatarios[1]!.token];

    // Página aberta sem login marca como aberto e entrega o PDF ao portador do link.
    const aberto = await amb.req('GET', `/assinar/${t1}`);
    expect(aberto.status).toBe(200);
    expect(aberto.corpo.signatario).toMatchObject({ nome: 'Marcos Pereira', estado: 'aberto', exige_documento: true });
    const arq = await fetch(`${amb.api}/assinar/${t1}/arquivo`);
    expect(arq.status).toBe(200);
    expect((await arq.arrayBuffer()).byteLength).toBe(doc.bytes.length);

    // CPF errado é recusado; CPF certo registra o aceite com sha-256 do PDF.
    expect((await amb.req('POST', `/assinar/${t1}/aceitar`, { documento: '00000000000' })).status).toBe(400);
    const ass1 = await amb.req('POST', `/assinar/${t1}/aceitar`, { documento: '111.222.333-44' });
    expect(ass1.status).toBe(200);
    expect(ass1.corpo).toEqual({ ok: true, concluida: false, codigoValidacao: null });

    // Segundo signatário conclui: gera PDF final com folha de assinaturas e código XXXX-XXXX-XXXX.
    const ass2 = await amb.req('POST', `/assinar/${t2}/aceitar`, {});
    expect(ass2.status).toBe(200);
    expect(ass2.corpo.concluida).toBe(true);
    const codigo = ass2.corpo.codigoValidacao as string;
    expect(codigo).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    // Detalhe autenticado traz a validação e o documento assinado.
    const det = await amb.req('GET', `/assinaturas/${assinaturaId}/sciadv`, undefined, helena);
    expect(det.status).toBe(200);
    expect(det.corpo.status).toBe('assinado');
    expect(det.corpo.validacao.codigo).toBe(codigo);
    const docAssinadoId = det.corpo.documento_assinado_id as string;
    expect(docAssinadoId).toBeTruthy();

    // Baixa o PDF final assinado e testa a validação pública (íntegro vs alterado).
    const pdfFinal = Buffer.from(await (await fetch(`${amb.api}/documentos/${docAssinadoId}/arquivo`, {
      headers: { authorization: `Bearer ${helena}` },
    })).arrayBuffer());
    const shaFinal = createHash('sha256').update(pdfFinal).digest('hex');

    const val = await amb.req('GET', `/validar/${codigo}`);
    expect(val.status).toBe(200);
    expect(val.corpo.sha256).toBe(shaFinal);
    expect(val.corpo.signatarios.map((s: { nome: string }) => s.nome)).toEqual(['Marcos Pereira', 'Helena Andrade']);
    expect(val.corpo.documento_id).toBeUndefined(); // não vaza acesso ao documento

    const confOk = await amb.req('POST', `/validar/${codigo}/conferir`, { sha256: shaFinal });
    expect(confOk.status).toBe(200);
    expect(confOk.corpo.integro).toBe(true);

    const alterado = Buffer.concat([pdfFinal, Buffer.from(' ')]);
    const confRuim = await amb.req('POST', `/validar/${codigo}/conferir`, { arquivoBase64: alterado.toString('base64') });
    expect(confRuim.status).toBe(200);
    expect(confRuim.corpo.integro).toBe(false);

    // Somente gestão revoga a validação; depois de revogada, a página pública informa o motivo.
    expect((await amb.req('POST', `/validacoes/${det.corpo.validacao.id}/revogar`, { motivo: 'Substituído' }, luisa)).status).toBe(403);
    expect((await amb.req('POST', `/validacoes/${det.corpo.validacao.id}/revogar`, { motivo: 'Substituído por aditivo' }, helena)).status).toBe(200);
    const valRev = await amb.req('GET', `/validar/${codigo}`);
    expect(valRev.corpo.revogado_em).toBeTruthy();
    expect(valRev.corpo.revogado_motivo).toBe('Substituído por aditivo');
  });

  it('recusa de assinatura com motivo e opção de ocultar signatários na validação', async () => {
    const doc1 = await subirPdf('recusa-sciadv.pdf', 'Documento para recusa');
    const c1 = await amb.req('POST', `/documentos/${doc1.id}/assinatura/sciadv`, {
      signatarios: [{ nome: 'Cliente Recusa' }],
    }, helena);
    const token1 = c1.corpo.signatarios[0].token as string;
    const rec = await amb.req('POST', `/assinar/${token1}/recusar`, { motivo: 'Cláusula 3 precisa de ajuste' });
    expect(rec.status).toBe(200);
    const det = await amb.req('GET', `/assinaturas/${c1.corpo.id}/sciadv`, undefined, helena);
    expect(det.corpo.status).toBe('recusado');
    expect(det.corpo.signatarios[0].recusa_motivo).toBe('Cláusula 3 precisa de ajuste');

    // mostrarSignatarios: false oculta os nomes na página pública de validação.
    const doc2 = await subirPdf('sigilo-sciadv.pdf', 'Documento sigiloso');
    const c2 = await amb.req('POST', `/documentos/${doc2.id}/assinatura/sciadv`, {
      mostrarSignatarios: false,
      signatarios: [{ nome: 'Pessoa Reservada' }],
    }, helena);
    const ass = await amb.req('POST', `/assinar/${c2.corpo.signatarios[0].token}/aceitar`, {});
    const val = await amb.req('GET', `/validar/${ass.corpo.codigoValidacao}`);
    expect(val.corpo.signatarios).toBeNull();
  });

  it('verificação de PDF assinado com certificado A1 (GET /documento/:id/verificar-icp)', async () => {
    const doc = await subirPdf('peticao-icp.pdf', 'Peticao para assinar com A1');
    const antes = await amb.req('GET', `/documento/${doc.id}/verificar-icp`, undefined, helena);
    expect(antes.status).toBe(200);
    expect(antes.corpo.assinado).toBe(false);

    const ass = await amb.req('POST', `/documento/${doc.id}/assinar-icp`, {
      certificadoBase64: pfxTeste().toString('base64'), senha: 'segredo', motivo: 'Protocolo',
    }, helena);
    expect(ass.status).toBe(201);

    const depois = await amb.req('GET', `/documento/${ass.corpo.id}/verificar-icp`, undefined, helena);
    expect(depois.status).toBe(200);
    expect(depois.corpo.assinado).toBe(true);
    expect(depois.corpo.integra).toBe(true);
    expect(depois.corpo.assinaturas[0]).toMatchObject({ titular: 'HELENA ANDRADE', icpBrasil: true, integridadeOk: true, assinaturaOk: true });
  });
});
