import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { config } from '../config.js';

const scrypt = promisify(scryptCb) as (senha: string, sal: Buffer, tam: number, opcoes: object) => Promise<Buffer>;

// ---------------------------------------------------------------------------
// Senhas: scrypt$N$r$p$sal(base64)$hash(base64)
// ---------------------------------------------------------------------------

export async function gerarHashSenha(senha: string): Promise<string> {
  const sal = randomBytes(16);
  const hash = await scrypt(senha, sal, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${sal.toString('base64')}$${hash.toString('base64')}`;
}

export async function conferirSenha(senha: string, armazenado: string | null): Promise<boolean> {
  if (!armazenado) return false;
  const [alg, n, r, p, salB64, hashB64] = armazenado.split('$');
  if (alg !== 'scrypt' || !salB64 || !hashB64) return false;
  const esperado = Buffer.from(hashB64, 'base64');
  const obtido = await scrypt(senha, Buffer.from(salB64, 'base64'), esperado.length, {
    N: Number(n), r: Number(r), p: Number(p),
  });
  return obtido.length === esperado.length && timingSafeEqual(obtido, esperado);
}

// ---------------------------------------------------------------------------
// Sessão: token assinado com HMAC-SHA256 (sem estado no servidor).
// carga.assinatura, ambos em base64url. Validade de 12 horas.
// ---------------------------------------------------------------------------

export interface Sessao {
  u: string; // usuário
  e: string; // escritório
  exp: number; // epoch em segundos
  i?: number; // emitido em (epoch em ms): sessões anteriores a um "encerrar sessões" deixam de valer
  s?: string; // sessão (auth.sessoes): pode ser encerrada sozinha, de outro aparelho
}

export const VALIDADE_S = 12 * 60 * 60;

function assinar(carga: string): string {
  return createHmac('sha256', config.segredoSessao).update(carga).digest('base64url');
}

/** Use abrirSessao (auth/sessoes.ts), que registra a sessão; este só monta o token. */
export function emitirToken(usuarioId: string, escritorioId: string, sessaoId?: string): string {
  const sessao: Sessao = { u: usuarioId, e: escritorioId, exp: Math.floor(Date.now() / 1000) + VALIDADE_S, i: Date.now(), ...(sessaoId ? { s: sessaoId } : {}) };
  const carga = Buffer.from(JSON.stringify(sessao)).toString('base64url');
  return `${carga}.${assinar(carga)}`;
}

export function lerToken(token: string): Sessao | null {
  const [carga, assinatura] = token.split('.');
  if (!carga || !assinatura) return null;
  const esperada = Buffer.from(assinar(carga));
  const recebida = Buffer.from(assinatura);
  if (esperada.length !== recebida.length || !timingSafeEqual(esperada, recebida)) return null;
  try {
    const sessao = JSON.parse(Buffer.from(carga, 'base64url').toString('utf8')) as Sessao;
    if (typeof sessao.u !== 'string' || typeof sessao.e !== 'string' || sessao.exp < Date.now() / 1000) return null;
    return sessao;
  } catch {
    return null;
  }
}
