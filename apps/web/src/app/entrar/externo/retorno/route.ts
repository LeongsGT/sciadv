import { cookies, headers } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { apiPublica, COOKIE_PASSE, COOKIE_SESSAO, ErroApi } from "@/lib/api";

/** Volta do Google ou da Microsoft (backlog 21): entra, ou pede o código de verificação. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const h = await headers();
  const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim() || "http";
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const base = `${proto}://${host}`;
  const https = proto === "https";
  const voltar = (mensagem: string) => NextResponse.redirect(`${base}/entrar?erroExterno=${encodeURIComponent(mensagem)}`, 303);

  if (q.get("error")) return voltar(q.get("error") === "access_denied" ? "Login cancelado." : `O provedor recusou o login (${q.get("error")}).`);
  let r: { token?: string; precisaCodigo?: boolean; passe?: string; codigo?: boolean; chave?: boolean };
  try {
    r = await apiPublica.loginExternoRetorno({ state: q.get("state"), code: q.get("code") });
  } catch (erro) {
    return voltar(erro instanceof ErroApi ? erro.message : "Não foi possível entrar.");
  }
  const c = await cookies();
  if (r.precisaCodigo && r.passe) {
    c.set(COOKIE_PASSE, r.passe, { httpOnly: true, sameSite: "lax", path: "/entrar", maxAge: 5 * 60, secure: https });
    return NextResponse.redirect(`${base}/entrar/externo/codigo?codigo=${r.codigo === false ? 0 : 1}&chave=${r.chave ? 1 : 0}`, 303);
  }
  if (!r.token) return voltar("Não foi possível entrar.");
  c.set(COOKIE_SESSAO, r.token, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 12 * 60 * 60, secure: https });
  return NextResponse.redirect(`${base}/`, 303);
}
