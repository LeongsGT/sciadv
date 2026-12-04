import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib';
import { P12Signer } from '@signpdf/signer-p12';
import { SignPdf } from '@signpdf/signpdf';
import forge from 'node-forge';
import { PDFDocument } from 'pdf-lib';

// Assinatura de PDF com certificado digital A1 (arquivo .pfx/.p12) do advogado (backlog 170).
// O certificado e a senha só passam pela memória durante a assinatura: nada é guardado.
// Assinatura PAdES básica (ETSI.CAdES.detached), que leitores de PDF e os sistemas dos tribunais
// reconhecem; a política AD-RB do ITI e o certificado A3 (token/cartão) ainda não.

export class ErroCertificado extends Error {}

export interface DadosCertificado {
  titular: string;
  documento: string | null; // CPF (e-CPF) ou CNPJ (e-CNPJ), quando o certificado traz
  emissor: string;
  validoDe: string;
  validoAte: string;
  icpBrasil: boolean;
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

/** Lê os dados do certificado (para conferir antes de assinar). */
export function lerCertificado(pfx: Buffer, senha: string, agora = new Date()): DadosCertificado {
  const { titular, cadeia } = abrirPfx(pfx, senha);
  const cn = atributo(titular.subject, 'CN') ?? 'Sem nome';
  // Padrão ICP-Brasil: "NOME DA PESSOA:12345678900" (e-CPF) ou "EMPRESA:12345678000199" (e-CNPJ).
  const [nome, doc] = cn.split(':');
  const icpBrasil = cadeia.some((c) => /ICP-Brasil/i.test(`${atributo(c.issuer, 'O') ?? ''} ${atributo(c.subject, 'O') ?? ''}`));
  const dados: DadosCertificado = {
    titular: nome!.trim(), documento: doc && /^\d{11}$|^\d{14}$/.test(doc.trim()) ? doc.trim() : null,
    emissor: atributo(titular.issuer, 'CN') ?? atributo(titular.issuer, 'O') ?? 'desconhecido',
    validoDe: titular.validity.notBefore.toISOString(), validoAte: titular.validity.notAfter.toISOString(), icpBrasil,
  };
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
