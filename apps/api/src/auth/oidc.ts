import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify, type JsonWebKey } from 'node:crypto';
import { config } from '../config.js';

// Login com Google ou Microsoft (OpenID Connect, fluxo "authorization code" com PKCE), backlog 21.
// SCIADV_OIDC_GOOGLE e SCIADV_OIDC_MICROSOFT trocam o endereço de descoberta (testes).

export type Provedor = 'google' | 'microsoft';
export class ErroOidc extends Error {}

type Descoberta = { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string };
const CACHE_MS = 60 * 60 * 1000;
const descobertas = new Map<string, { d: Descoberta; ate: number }>();
const chaves = new Map<string, { k: (JsonWebKey & { kid?: string })[]; ate: number }>();

export function urlDescoberta(provedor: Provedor, tenant: string): string {
  if (provedor === 'google') return process.env.SCIADV_OIDC_GOOGLE ?? 'https://accounts.google.com/.well-known/openid-configuration';
  return (process.env.SCIADV_OIDC_MICROSOFT ?? 'https://login.microsoftonline.com/{tenant}/v2.0/.well-known/openid-configuration').replace('{tenant}', tenant);
}

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new ErroOidc('Não foi possível falar com o Google/Microsoft. Confira a internet.');
  }
  const corpo = await r.json().catch(() => ({})) as Record<string, unknown>;
  if (!r.ok) {
    const motivo = String(corpo.error_description ?? corpo.error ?? `erro ${r.status}`).split('\n')[0];
    throw new ErroOidc(`O provedor recusou o login: ${motivo}`);
  }
  return corpo as T;
}

export async function descobrir(url: string): Promise<Descoberta> {
  const c = descobertas.get(url);
  if (c && c.ate > Date.now()) return c.d;
  const d = await json<Descoberta>(url);
  if (!d.authorization_endpoint || !d.token_endpoint || !d.jwks_uri || !d.issuer) throw new ErroOidc('Configuração do provedor incompleta.');
  descobertas.set(url, { d, ate: Date.now() + CACHE_MS });
  return d;
}

async function chavesDe(uri: string, forcar = false) {
  const c = chaves.get(uri);
  if (c && c.ate > Date.now() && !forcar) return c.k;
  const { keys } = await json<{ keys: (JsonWebKey & { kid?: string })[] }>(uri);
  chaves.set(uri, { k: keys ?? [], ate: Date.now() + CACHE_MS });
  return keys ?? [];
}

const b64url = (b: Buffer) => b.toString('base64url');

/** Verificador e desafio do PKCE, state e nonce. */
export function novoPedido() {
  const verificador = b64url(randomBytes(32));
  return {
    verificador, desafio: b64url(createHash('sha256').update(verificador).digest()),
    state: b64url(randomBytes(24)), nonce: b64url(randomBytes(24)),
  };
}

export function urlAutorizacao(d: Descoberta, p: { clientId: string; redirectUri: string; state: string; nonce: string; desafio: string }) {
  const q = new URLSearchParams({
    client_id: p.clientId, response_type: 'code', scope: 'openid email profile', redirect_uri: p.redirectUri,
    state: p.state, nonce: p.nonce, code_challenge: p.desafio, code_challenge_method: 'S256', prompt: 'select_account',
  });
  return `${d.authorization_endpoint}?${q}`;
}

export type Declaracoes = Record<string, unknown> & { iss: string; aud: string | string[]; exp: number; nonce?: string; tid?: string };

/** Troca o código pelo id_token e confere assinatura (RS256, chaves do provedor), emissor, público, validade e nonce. */
export async function trocarCodigo(d: Descoberta, p: { clientId: string; segredo: string; redirectUri: string; codigo: string; verificador: string; nonce: string }): Promise<Declaracoes> {
  const r = await json<{ id_token?: string }>(d.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code: p.codigo, redirect_uri: p.redirectUri, client_id: p.clientId,
      client_secret: p.segredo, code_verifier: p.verificador,
    }),
  });
  if (!r.id_token) throw new ErroOidc('O provedor não devolveu a identificação da conta.');
  const [h, c, s] = r.id_token.split('.');
  if (!h || !c || !s) throw new ErroOidc('Identificação da conta inválida.');
  const cabecalho = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as { alg?: string; kid?: string };
  if (cabecalho.alg !== 'RS256') throw new ErroOidc('Assinatura da identificação não suportada.');
  let jwk = (await chavesDe(d.jwks_uri)).find((k) => k.kid === cabecalho.kid);
  if (!jwk) jwk = (await chavesDe(d.jwks_uri, true)).find((k) => k.kid === cabecalho.kid);
  if (!jwk) throw new ErroOidc('Chave de assinatura do provedor não encontrada.');
  const ok = verify('RSA-SHA256', Buffer.from(`${h}.${c}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(s, 'base64url'));
  if (!ok) throw new ErroOidc('Assinatura da identificação inválida.');
  const dec = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')) as Declaracoes;
  // Microsoft (tenant "organizations"/"common"): o emissor da descoberta tem {tenantid} no lugar do tenant.
  const emissor = d.issuer.replace('{tenantid}', String(dec.tid ?? ''));
  if (dec.iss !== emissor && `https://${dec.iss}` !== emissor) throw new ErroOidc('Emissor da identificação inesperado.');
  if (!(Array.isArray(dec.aud) ? dec.aud.includes(p.clientId) : dec.aud === p.clientId)) throw new ErroOidc('Identificação emitida para outro aplicativo.');
  if (typeof dec.exp !== 'number' || dec.exp * 1000 < Date.now() - 60_000) throw new ErroOidc('Identificação vencida. Tente de novo.');
  if (dec.nonce !== p.nonce) throw new ErroOidc('Identificação não corresponde a este login. Tente de novo.');
  return dec;
}

/** E-mail confiável da conta: no Google, só verificado; na Microsoft, o nome de login (domínio verificado do tenant). */
export function emailDaConta(provedor: Provedor, d: Declaracoes): string {
  const email = provedor === 'google'
    ? (d.email_verified === true || d.email_verified === 'true' ? d.email : null)
    : d.preferred_username;
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(email)) {
    throw new ErroOidc(provedor === 'google' ? 'A conta Google não tem e-mail verificado.' : 'A conta Microsoft não informou o e-mail de login.');
  }
  return email.toLowerCase();
}

// Passe curto (5 min) entre a volta do provedor e o código de verificação em duas etapas.
const assinar = (carga: string) => createHmac('sha256', `${config.segredoSessao}|oidc-2fa`).update(carga).digest('base64url');

export function emitirPasse(usuarioId: string, escritorioId: string, provedor: Provedor): string {
  const carga = b64url(Buffer.from(JSON.stringify({ u: usuarioId, e: escritorioId, p: provedor, exp: Date.now() + 5 * 60_000 })));
  return `${carga}.${assinar(carga)}`;
}

export function lerPasse(passe: string): { u: string; e: string; p: Provedor } | null {
  const [carga, assinatura] = passe.split('.');
  if (!carga || !assinatura) return null;
  const a = Buffer.from(assinar(carga));
  const b = Buffer.from(assinatura);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const dados = JSON.parse(Buffer.from(carga, 'base64url').toString('utf8')) as { u: string; e: string; p: Provedor; exp: number };
  return dados.exp > Date.now() ? dados : null;
}
