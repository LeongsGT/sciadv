import { createHmac, randomBytes } from 'node:crypto';

// TOTP (RFC 6238): código de 6 dígitos a cada 30 s, o mesmo dos apps Google Authenticator,
// Microsoft Authenticator, Authy etc. Aceita um passo antes e um depois (relógio fora de hora).
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PASSO_S = 30;

export function novoSegredo(): string {
  const bytes = randomBytes(20);
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  let saida = '';
  for (let i = 0; i + 5 <= bits.length; i += 5) saida += BASE32[parseInt(bits.slice(i, i + 5), 2)];
  return saida;
}

function decodificar(segredo: string): Buffer {
  let bits = '';
  for (const ch of segredo.replace(/=+$/, '').toUpperCase()) {
    const v = BASE32.indexOf(ch);
    if (v < 0) continue;
    bits += v.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export function codigoNoPasso(segredo: string, passo: number): string {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(passo));
  const h = createHmac('sha1', decodificar(segredo)).update(contador).digest();
  const o = h[h.length - 1]! & 0xf;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, '0');
}

export const passoAtual = (agora = Date.now()) => Math.floor(agora / 1000 / PASSO_S);

/** Passo em que o código vale (para impedir reuso) ou null se não confere. */
export function conferirCodigo(segredo: string, codigo: unknown, agora = Date.now()): number | null {
  const c = typeof codigo === 'string' ? codigo.replace(/\s/g, '') : '';
  if (!/^\d{6}$/.test(c)) return null;
  const atual = passoAtual(agora);
  for (const d of [0, -1, 1]) if (codigoNoPasso(segredo, atual + d) === c) return atual + d;
  return null;
}

export const urlOtpauth = (segredo: string, email: string, escritorio: string) =>
  `otpauth://totp/${encodeURIComponent(`SciAdv (${escritorio})`)}:${encodeURIComponent(email)}?secret=${segredo}&issuer=SciAdv&algorithm=SHA1&digits=6&period=30`;
