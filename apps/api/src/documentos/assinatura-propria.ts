import { randomBytes } from 'node:crypto';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

// Assinatura eletrônica própria do SciAdv e validação pública (backlog 420).
// Puro: sem NestJS e sem banco. Gera o código de validação legível ao telefone e anexa a folha de
// assinaturas eletrônicas ao PDF quando todos os signatários concluem o aceite.

/** Alfabeto sem 0/O, 1/I/L: legível no rodapé e ditável ao telefone sem ambiguidade. */
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODIGO_RE = /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const SHA256_RE = /^[a-f0-9]{64}$/i;

/** Sorteia um código público no formato XXXX-XXXX-XXXX. */
export function gerarCodigoValidacao(sorteio: (n: number) => Buffer = randomBytes): string {
  const bytes = sorteio(12);
  let chars = '';
  for (let i = 0; i < 12; i++) chars += ALFABETO[bytes[i]! % ALFABETO.length];
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

/** Normaliza e valida o código público XXXX-XXXX-XXXX. Devolve null se fora do formato. */
export function normalizarCodigoValidacao(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const limpo = valor.trim().toUpperCase();
  return CODIGO_RE.test(limpo) ? limpo : null;
}

/** Normaliza CPF (11 dígitos) ou CNPJ (14 dígitos). */
export function normalizarDocumento(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const digitos = valor.replace(/\D/g, '');
  if (!digitos) return null;
  if (digitos.length !== 11 && digitos.length !== 14) return null;
  return digitos;
}

/** Valida um hash SHA-256 em hexadecimal (64 caracteres). */
export function normalizarSha256(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const limpo = valor.trim().toLowerCase();
  return SHA256_RE.test(limpo) ? limpo : null;
}

export interface SignatarioFolha {
  nome: string;
  assinadoEm: string;
  ip: string | null;
  sha256: string;
  rubrica?: string | null;
}

/** Remove caracteres fora do WinAnsi para o pdf-lib (StandardFonts) não falhar. */
const seguroPdf = (texto: string) => texto.replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');

const dataHoraBr = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'medium' });

/**
 * Anexa uma página de "Termo de Assinatura Eletrônica" ao final do PDF original com a prova de cada
 * signatário (nome, data/hora, IP, SHA-256 do PDF assinado e rubrica opcional) e o código público
 * de validação.
 */
export async function gerarFolhaAssinaturasPdf(
  pdfOriginal: Buffer,
  dados: {
    titulo: string;
    escritorio: string;
    codigoValidacao: string;
    sha256Original: string;
    signatarios: SignatarioFolha[];
  },
): Promise<Buffer> {
  const doc = await PDFDocument.load(pdfOriginal);
  const fonte = await doc.embedFont(StandardFonts.Helvetica);
  const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);

  let pagina = doc.addPage([595.28, 841.89]); // A4
  const margem = 48;
  const largura = 595.28 - margem * 2;
  let y = 790;

  const novaPagina = () => {
    pagina = doc.addPage([595.28, 841.89]);
    y = 790;
  };

  pagina.drawText('TERMO DE ASSINATURA ELETRONICA — SCIADV', {
    x: margem, y, size: 13, font: negrito, color: rgb(0.12, 0.16, 0.28),
  });
  y -= 20;
  pagina.drawText(seguroPdf(`Escritório: ${dados.escritorio}`), { x: margem, y, size: 10, font: fonte, color: rgb(0.2, 0.2, 0.2) });
  y -= 14;
  pagina.drawText(seguroPdf(`Documento: ${dados.titulo.slice(0, 90)}`), { x: margem, y, size: 10, font: fonte, color: rgb(0.2, 0.2, 0.2) });
  y -= 14;
  pagina.drawText(seguroPdf(`Código de validação pública: ${dados.codigoValidacao}`), { x: margem, y, size: 10, font: negrito, color: rgb(0.12, 0.16, 0.28) });
  y -= 14;
  pagina.drawText(`SHA-256 original: ${dados.sha256Original}`, { x: margem, y, size: 7.5, font: mono, color: rgb(0.35, 0.35, 0.35) });
  y -= 14;
  pagina.drawLine({ start: { x: margem, y }, end: { x: margem + largura, y }, thickness: 0.7, color: rgb(0.75, 0.75, 0.75) });
  y -= 20;

  pagina.drawText('Signatários', { x: margem, y, size: 11, font: negrito, color: rgb(0.12, 0.16, 0.28) });
  y -= 18;

  for (const s of dados.signatarios) {
    if (y < 140) novaPagina();
    pagina.drawText(seguroPdf(s.nome), { x: margem, y, size: 10, font: negrito, color: rgb(0.1, 0.1, 0.1) });
    y -= 13;
    pagina.drawText(seguroPdf(`Assinado em ${dataHoraBr(s.assinadoEm)}${s.ip ? ` · IP ${s.ip}` : ''}`), {
      x: margem, y, size: 8.5, font: fonte, color: rgb(0.3, 0.3, 0.3),
    });
    y -= 11;
    pagina.drawText(`Hash conferido no ato: ${s.sha256}`, { x: margem, y, size: 7, font: mono, color: rgb(0.4, 0.4, 0.4) });
    y -= 10;

    if (s.rubrica && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(s.rubrica)) {
      try {
        const png = Buffer.from(s.rubrica.slice('data:image/png;base64,'.length), 'base64');
        const img = await doc.embedPng(png);
        const escala = Math.min(120 / img.width, 40 / img.height, 1);
        const w = img.width * escala;
        const h = img.height * escala;
        pagina.drawImage(img, { x: margem, y: y - h, width: w, height: h });
        y -= h + 8;
      } catch {
        // Rubrica malformada não derruba a geração da folha de assinaturas.
      }
    }
    y -= 12;
  }

  if (y < 90) novaPagina();
  pagina.drawLine({ start: { x: margem, y }, end: { x: margem + largura, y }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) });
  y -= 16;
  pagina.drawText(
    seguroPdf(`Para conferir a integridade deste documento, acesse /validar/${dados.codigoValidacao} e compare o arquivo PDF.`),
    { x: margem, y, size: 8.5, font: fonte, color: rgb(0.3, 0.3, 0.3) },
  );
  y -= 12;
  pagina.drawText(
    'Assinatura eletrônica simples (Lei 14.063/2020): não substitui certificado ICP-Brasil quando o tribunal o exige.',
    { x: margem, y, size: 8, font: fonte, color: rgb(0.4, 0.4, 0.4) },
  );

  return Buffer.from(await doc.save());
}
