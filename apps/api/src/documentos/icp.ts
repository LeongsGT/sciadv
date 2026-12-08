import { createHash, createVerify } from 'node:crypto';
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib';
import { P12Signer } from '@signpdf/signer-p12';
import { SignPdf } from '@signpdf/signpdf';
import forge from 'node-forge';
import { PDFDocument } from 'pdf-lib';

// Assinatura e verificação de PDF com certificado digital A1 (arquivo .pfx/.p12) do advogado
// (backlog 170 e 419). O certificado e a senha só passam pela memória durante a assinatura: nada é
// guardado. Assinatura PAdES básica (ETSI.CAdES.detached) com carimbo do tempo RFC 3161 opcional
// e verificação criptográfica local de integridade e assinatura. Certificado A3 (token/smartcard
// físico na máquina da pessoa) não pode ser assinado pelo servidor.

export class ErroCertificado extends Error {}

export interface DadosCertificado {
  titular: string;
  documento: string | null; // CPF (e-CPF) ou CNPJ (e-CNPJ), quando o certificado traz
  emissor: string;
  validoDe: string;
  validoAte: string;
  icpBrasil: boolean;
}

export interface CarimboTempo {
  autoridade: string;
  em: string;
  sha256: string;
}

export interface AssinaturaVerificada {
  titular: string;
  documento: string | null;
  emissor: string;
  validoDe: string;
  validoAte: string;
  icpBrasil: boolean;
  assinadoEm: string | null;
  integridadeOk: boolean;
  assinaturaOk: boolean;
  cobreTodoArquivo: boolean;
  possuiCarimboTempo: boolean;
  problemas: string[];
}

export interface VerificacaoPdf {
  assinado: boolean;
  integra: boolean;
  assinaturas: AssinaturaVerificada[];
  observacao: string;
}

function abrirPfx(pfx: Buffer, senha: string) {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.createBuffer(pfx.toString('binary'))), false, senha);
  } catch (erro) {
    if (/MAC|password|senha/i.test((erro as Error).message)) throw new ErroCertificado('Senha do certificado incorreta.');
    throw new ErroCertificado('O arquivo não é um certificado A1 válido (.pfx ou .p12).');
  }
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag! })[forge.pki.oids.certBag!] ?? []).map((b) => b.cert).filter((c): c is forge.pki.Certificate => !!c);
  const chaves = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag! })[forge.pki.oids.pkcs8ShroudedKeyBag!] ?? []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag! })[forge.pki.oids.keyBag!] ?? []),
  ];
  if (!chaves.length || !certs.length) throw new ErroCertificado('O arquivo não tem o certificado com a chave privada. Exporte o A1 com a chave.');
  // O certificado do titular é o que não emitiu nenhum outro da cadeia.
  const titular = certs.find((c) => !certs.some((o) => o !== c && o.issuer.hash === c.subject.hash)) ?? certs[0]!;
  return { titular, cadeia: certs };
}

const atributo = (nome: forge.pki.Certificate['subject'], campo: string) => nome.getField(campo)?.value as string | undefined;

function dadosDoCertificado(titular: forge.pki.Certificate, cadeia: forge.pki.Certificate[]): DadosCertificado {
  const cn = atributo(titular.subject, 'CN') ?? 'Sem nome';
  // Padrão ICP-Brasil: "NOME DA PESSOA:12345678900" (e-CPF) ou "EMPRESA:12345678000199" (e-CNPJ).
  const [nome, doc] = cn.split(':');
  const icpBrasil = cadeia.some((c) => /ICP-Brasil/i.test(`${atributo(c.issuer, 'O') ?? ''} ${atributo(c.subject, 'O') ?? ''}`));
  return {
    titular: nome!.trim(),
    documento: doc && /^\d{11}$|^\d{14}$/.test(doc.trim()) ? doc.trim() : null,
    emissor: atributo(titular.issuer, 'CN') ?? atributo(titular.issuer, 'O') ?? 'desconhecido',
    validoDe: titular.validity.notBefore.toISOString(),
    validoAte: titular.validity.notAfter.toISOString(),
    icpBrasil,
  };
}

/** Lê os dados do certificado (para conferir antes de assinar). */
export function lerCertificado(pfx: Buffer, senha: string, agora = new Date()): DadosCertificado {
  const { titular, cadeia } = abrirPfx(pfx, senha);
  const dados = dadosDoCertificado(titular, cadeia);
  if (agora > titular.validity.notAfter) throw new ErroCertificado(`O certificado venceu em ${titular.validity.notAfter.toLocaleDateString('pt-BR')}.`);
  if (agora < titular.validity.notBefore) throw new ErroCertificado('O certificado ainda não está valendo.');
  return dados;
}

/** Assina o PDF. Um PDF já assinado não é assinado de novo aqui (regravar invalidaria a assinatura anterior). */
export async function assinarPdf(pdf: Buffer, pfx: Buffer, senha: string, o: { motivo: string; local?: string | null }, agora = new Date()): Promise<{ pdf: Buffer; certificado: DadosCertificado }> {
  const certificado = lerCertificado(pfx, senha, agora);
  if (/\/ByteRange\s*\[/.test(pdf.toString('latin1'))) {
    throw new ErroCertificado('Este PDF já tem uma assinatura digital; assinar de novo aqui invalidaria a anterior. Assine o original antes.');
  }
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(pdf);
  } catch {
    throw new ErroCertificado('Não foi possível abrir o PDF para assinar.');
  }
  pdflibAddPlaceholder({
    pdfDoc: doc, reason: o.motivo, contactInfo: '', name: certificado.titular, location: o.local ?? '',
    signingTime: agora, signatureLength: 16384, subFilter: 'ETSI.CAdES.detached', appName: 'SciAdv',
  });
  const comEspaco = Buffer.from(await doc.save({ useObjectStreams: false }));
  const assinado = await new SignPdf().sign(comEspaco, new P12Signer(pfx, { passphrase: senha }), agora);
  return { pdf: Buffer.from(assinado), certificado };
}

// --- Verificação criptográfica de PDF assinado (backlog 419) ----------------------------------

const ALGORITMO_HASH: Record<string, string> = {
  '1.3.14.3.2.26': 'sha1',
  '2.16.840.1.101.3.4.2.1': 'sha256',
  '2.16.840.1.101.3.4.2.2': 'sha384',
  '2.16.840.1.101.3.4.2.3': 'sha512',
};

const OID_MESSAGE_DIGEST = '1.2.840.113549.1.9.4';
const OID_SIGNING_TIME = '1.2.840.113549.1.9.5';
const OID_TIMESTAMP_TOKEN = '1.2.840.113549.1.9.16.2.14';

function extrairAssinaturasBrutas(pdf: Buffer): { byteRange: [number, number, number, number]; cms: Buffer }[] {
  const texto = pdf.toString('latin1');
  const achadas: { byteRange: [number, number, number, number]; cms: Buffer }[] = [];
  const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(texto)) !== null) {
    const br: [number, number, number, number] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    // O /Contents <hex> fica exatamente entre o fim da primeira faixa e o início da segunda.
    const inicioConteudo = br[0] + br[1];
    const fimConteudo = br[2];
    if (inicioConteudo < 0 || fimConteudo > pdf.length || fimConteudo <= inicioConteudo) continue;
    const trecho = pdf.subarray(inicioConteudo, fimConteudo).toString('latin1').trim();
    const hexMatch = /^<([0-9A-Fa-f\s]+)>$/.exec(trecho);
    if (!hexMatch) continue;
    const hex = hexMatch[1]!.replace(/\s+/g, '');
    // Retira o preenchimento de zeros à direita do espaço reservado no PDF.
    const bruto = Buffer.from(hex, 'hex');
    const tamanhoDer = tamanhoDerRaiz(bruto);
    achadas.push({ byteRange: br, cms: tamanhoDer > 0 && tamanhoDer <= bruto.length ? bruto.subarray(0, tamanhoDer) : bruto });
  }
  return achadas;
}

/** Calcula o tamanho exato do elemento ASN.1 DER na raiz (descarta padding de zeros do /Contents). */
function tamanhoDerRaiz(buf: Buffer): number {
  if (buf.length < 2 || buf[0] !== 0x30) return 0;
  const b1 = buf[1]!;
  if (b1 < 0x80) return 2 + b1;
  const nBytes = b1 & 0x7f;
  if (nBytes === 0 || nBytes > 4 || buf.length < 2 + nBytes) return 0;
  let len = 0;
  for (let i = 0; i < nBytes; i++) len = (len << 8) | buf[2 + i]!;
  return 2 + nBytes + len;
}

function derParaIso(node: forge.asn1.Asn1): string | null {
  if (typeof node.value !== 'string') return null;
  try {
    if (node.type === forge.asn1.Type.UTCTIME) return forge.asn1.utcTimeToDate(node.value).toISOString();
    if (node.type === forge.asn1.Type.GENERALIZEDTIME) return forge.asn1.generalizedTimeToDate(node.value).toISOString();
  } catch {
    return null;
  }
  return null;
}

/**
 * Verifica as assinaturas digitais embutidas num PDF (PAdES / PKCS#7).
 * Confere localmente a integridade dos bytes cobertos pelo ByteRange, a assinatura criptográfica
 * contra a chave pública do certificado e a validade temporal. Não consulta LCR/OCSP online.
 */
export function verificarPdfAssinado(pdf: Buffer, agora = new Date()): VerificacaoPdf {
  const observacao = 'Conferência criptográfica local de integridade e certificado; a revogação (LCR/OCSP) e a cadeia raiz ICP-Brasil devem ser conferidas no Verificador de Conformidade do ITI.';
  const brutas = extrairAssinaturasBrutas(pdf);
  if (!brutas.length) {
    return { assinado: false, integra: false, assinaturas: [], observacao: 'Este PDF não contém assinatura digital embutida.' };
  }

  const assinaturas: AssinaturaVerificada[] = [];
  for (const { byteRange, cms } of brutas) {
    const problemas: string[] = [];
    const [a, b, c, d] = byteRange;
    const cobreTodoArquivo = c + d === pdf.length;
    if (!cobreTodoArquivo) problemas.push('Há bytes acrescentados ao PDF depois da assinatura.');

    const faixaAssinada = Buffer.concat([pdf.subarray(a, a + b), pdf.subarray(c, c + d)]);
    let asn1: forge.asn1.Asn1;
    let p7: forge.pkcs7.PkcsSignedData;
    try {
      asn1 = forge.asn1.fromDer(forge.util.createBuffer(cms.toString('binary')));
      p7 = forge.pkcs7.messageFromAsn1(asn1) as forge.pkcs7.PkcsSignedData;
    } catch {
      assinaturas.push({
        titular: 'Desconhecido', documento: null, emissor: 'Desconhecido',
        validoDe: '', validoAte: '', icpBrasil: false, assinadoEm: null,
        integridadeOk: false, assinaturaOk: false, cobreTodoArquivo, possuiCarimboTempo: false,
        problemas: ['Estrutura PKCS#7 da assinatura inválida ou corrompida.'],
      });
      continue;
    }

    const certs = (p7.certificates ?? []) as forge.pki.Certificate[];
    const titularCert = certs.find((x) => !certs.some((o) => o !== x && o.issuer.hash === x.subject.hash)) ?? certs[0];
    const dadosCert: DadosCertificado = titularCert
      ? dadosDoCertificado(titularCert, certs)
      : { titular: 'Desconhecido', documento: null, emissor: 'Desconhecido', validoDe: '', validoAte: '', icpBrasil: false };

    // Extrai o primeiro SignerInfo da estrutura SignedData.
    const filhosRaiz = Array.isArray(asn1.value) ? asn1.value : [];
    const contentWrap = filhosRaiz[1];
    const signedData = contentWrap && Array.isArray(contentWrap.value) ? contentWrap.value[0] : null;
    const camposSigned = signedData && Array.isArray(signedData.value) ? signedData.value : [];
    const signerInfosSet = camposSigned[camposSigned.length - 1];
    const signerInfo = signerInfosSet && Array.isArray(signerInfosSet.value) ? signerInfosSet.value[0] : null;
    const camposSigner = signerInfo && Array.isArray(signerInfo.value) ? signerInfo.value : [];

    // SignerInfo: [version, sid, digestAlgorithm, [0] signedAttrs?, signatureAlgorithm, signature, [1] unsignedAttrs?]
    const digestAlgNode = camposSigner[2];
    const digestOid = digestAlgNode && Array.isArray(digestAlgNode.value) && typeof digestAlgNode.value[0]?.value === 'string'
      ? forge.asn1.derToOid(digestAlgNode.value[0].value)
      : '2.16.840.1.101.3.4.2.1';
    const algHash = ALGORITMO_HASH[digestOid] ?? 'sha256';

    let signedAttrsNode: forge.asn1.Asn1 | null = null;
    let unsignedAttrsNode: forge.asn1.Asn1 | null = null;
    let signatureBytes: Buffer | null = null;
    for (let i = 3; i < camposSigner.length; i++) {
      const n = camposSigner[i]!;
      if (n.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC && n.type === 0) signedAttrsNode = n;
      else if (n.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC && n.type === 1) unsignedAttrsNode = n;
      else if (n.tagClass === forge.asn1.Class.UNIVERSAL && n.type === forge.asn1.Type.OCTETSTRING && typeof n.value === 'string') {
        signatureBytes = Buffer.from(n.value, 'binary');
      }
    }

    let messageDigestEsperado: Buffer | null = null;
    let assinadoEm: string | null = null;
    if (signedAttrsNode && Array.isArray(signedAttrsNode.value)) {
      for (const attr of signedAttrsNode.value) {
        if (!Array.isArray(attr.value) || attr.value.length < 2) continue;
        const oid = typeof attr.value[0]?.value === 'string' ? forge.asn1.derToOid(attr.value[0].value) : '';
        const valSet = attr.value[1];
        const primeiroVal = valSet && Array.isArray(valSet.value) ? valSet.value[0] : null;
        if (oid === OID_MESSAGE_DIGEST && primeiroVal && typeof primeiroVal.value === 'string') {
          messageDigestEsperado = Buffer.from(primeiroVal.value, 'binary');
        } else if (oid === OID_SIGNING_TIME && primeiroVal) {
          assinadoEm = derParaIso(primeiroVal);
        }
      }
    }

    let possuiCarimboTempo = false;
    if (unsignedAttrsNode && Array.isArray(unsignedAttrsNode.value)) {
      for (const attr of unsignedAttrsNode.value) {
        if (!Array.isArray(attr.value) || !attr.value[0]) continue;
        const oid = typeof attr.value[0].value === 'string' ? forge.asn1.derToOid(attr.value[0].value) : '';
        if (oid === OID_TIMESTAMP_TOKEN) possuiCarimboTempo = true;
      }
    }

    const digestCalculado = createHash(algHash).update(faixaAssinada).digest();
    const integridadeOk = messageDigestEsperado ? digestCalculado.equals(messageDigestEsperado) : false;
    if (!integridadeOk) problemas.push('O conteúdo do PDF foi alterado depois da assinatura.');

    let assinaturaOk = false;
    if (titularCert && signatureBytes) {
      try {
        const pem = forge.pki.certificateToPem(titularCert);
        const verificador = createVerify(algHash);
        if (signedAttrsNode) {
          // RFC 5652 §5.4: a assinatura é calculada sobre o DER dos signedAttrs com tag SET (0x31).
          const comoSet = forge.asn1.create(
            forge.asn1.Class.UNIVERSAL,
            forge.asn1.Type.SET,
            true,
            signedAttrsNode.value as forge.asn1.Asn1[],
          );
          const derSet = Buffer.from(forge.asn1.toDer(comoSet).getBytes(), 'binary');
          verificador.update(derSet);
        } else {
          verificador.update(faixaAssinada);
        }
        assinaturaOk = verificador.verify(pem, signatureBytes);
      } catch {
        assinaturaOk = false;
      }
    }
    if (!assinaturaOk) problemas.push('A assinatura criptográfica não confere com o certificado.');

    const refData = assinadoEm ? new Date(assinadoEm) : agora;
    if (titularCert && (refData < titularCert.validity.notBefore || refData > titularCert.validity.notAfter)) {
      problemas.push('O certificado estava fora da validade na data da assinatura.');
    }

    assinaturas.push({
      ...dadosCert, assinadoEm, integridadeOk, assinaturaOk, cobreTodoArquivo, possuiCarimboTempo, problemas,
    });
  }

  const integra = assinaturas.length > 0 && assinaturas.every((s) => s.integridadeOk && s.assinaturaOk && s.cobreTodoArquivo);
  return { assinado: true, integra, assinaturas, observacao };
}

// --- Carimbo do tempo RFC 3161 (TSA) ---------------------------------------------------------

/** Monta uma requisição RFC 3161 TimeStampReq em DER para um hash SHA-256. */
export function montarRequisicaoTsa(sha256: Buffer): Buffer {
  const req = forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SEQUENCE, true, [
    // version INTEGER (v1 = 1)
    forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.INTEGER, false, String.fromCharCode(1)),
    // messageImprint SEQUENCE { hashAlgorithm, hashedMessage }
    forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SEQUENCE, true, [
      forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SEQUENCE, true, [
        forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.OID, false, forge.asn1.oidToDer('2.16.840.1.101.3.4.2.1').getBytes()),
        forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.NULL, false, ''),
      ]),
      forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.OCTETSTRING, false, sha256.toString('binary')),
    ]),
    // certReq BOOLEAN TRUE
    forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.BOOLEAN, false, String.fromCharCode(0xff)),
  ]);
  return Buffer.from(forge.asn1.toDer(req).getBytes(), 'binary');
}

/** Lê o status de uma resposta RFC 3161 TimeStampResp em DER (0 = granted, 1 = grantedWithMods). */
export function lerRespostaTsa(der: Buffer): { status: number; concedido: boolean } {
  const raiz = forge.asn1.fromDer(forge.util.createBuffer(der.toString('binary')));
  const filhos = Array.isArray(raiz.value) ? raiz.value : [];
  const pkiStatusInfo = filhos[0];
  const infoFilhos = pkiStatusInfo && Array.isArray(pkiStatusInfo.value) ? pkiStatusInfo.value : [];
  const statusNode = infoFilhos[0];
  if (!statusNode || typeof statusNode.value !== 'string' || !statusNode.value.length) {
    throw new ErroCertificado('Resposta da autoridade de carimbo do tempo (TSA) inválida.');
  }
  const status = statusNode.value.charCodeAt(0);
  return { status, concedido: status === 0 || status === 1 };
}

/** Solicita um carimbo do tempo RFC 3161 para o PDF assinado a uma autoridade (TSA). */
export async function solicitarCarimboTempo(pdfAssinado: Buffer, tsaUrl: string): Promise<CarimboTempo> {
  const sha256 = createHash('sha256').update(pdfAssinado).digest();
  const reqDer = montarRequisicaoTsa(sha256);
  let resp: Response;
  try {
    resp = await fetch(tsaUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/timestamp-query' },
      body: new Uint8Array(reqDer),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ErroCertificado('A autoridade de carimbo do tempo (TSA) não respondeu.');
  }
  if (!resp.ok) throw new ErroCertificado(`A autoridade de carimbo do tempo recusou o pedido (HTTP ${resp.status}).`);
  const der = Buffer.from(await resp.arrayBuffer());
  const lido = lerRespostaTsa(der);
  if (!lido.concedido) throw new ErroCertificado(`Carimbo do tempo recusado pela autoridade (código ${lido.status}).`);
  return { autoridade: new URL(tsaUrl).host, em: new Date().toISOString(), sha256: sha256.toString('hex') };
}
