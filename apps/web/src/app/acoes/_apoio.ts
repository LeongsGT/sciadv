import 'server-only';
import { cookies, headers } from 'next/headers';
import { COOKIE_SESSAO, ErroApi } from '@/lib/api';

// Apoio das ações dos formulários (app/acoes/*). Cada ação devolve { erro } ou { ok } para a tela,
// ou redireciona. A autorização é sempre conferida pela API (sessão) e pelo banco (RLS e travas).

export type Estado = { erro?: string; ok?: string; precisaCodigo?: boolean } | null;

export const txt = (fd: FormData, campo: string) => {
  const v = fd.get(campo);
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
};

export async function tentar(fn: () => Promise<Estado | void>): Promise<Estado> {
  try {
    return (await fn()) ?? null;
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro; // inclui o redirect do Next
  }
}

/** Pelo túnel (https), o cookie da sessão só viaja cifrado. */
const pedidoHttps = async () => (await headers()).get('x-forwarded-proto')?.split(',')[0]?.trim() === 'https';

/** Guarda a sessão no cookie (só para as ações: não é uma ação que o navegador possa chamar). */
export const guardarSessao = async (token: string) =>
  (await cookies()).set(COOKIE_SESSAO, token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 12 * 60 * 60, secure: await pedidoHttps() });
