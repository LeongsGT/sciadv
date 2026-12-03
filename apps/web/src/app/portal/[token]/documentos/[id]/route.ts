import { documentoDoPortal } from "@/lib/api";

/** Documento que o escritório marcou para o cliente ver (portal, sem login: vale o link). */
export async function GET(_req: Request, ctx: RouteContext<"/portal/[token]/documentos/[id]">) {
  const { token, id } = await ctx.params;
  const r = await documentoDoPortal(token, id);
  if (!r.ok) return new Response("Documento não encontrado ou link vencido.", { status: r.status === 429 ? 429 : 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  const cabecalhos = new Headers({ "cache-control": "private, no-store", "x-content-type-options": "nosniff" });
  for (const h of ["content-type", "content-length", "content-disposition"]) {
    const v = r.headers.get(h);
    if (v) cabecalhos.set(h, v);
  }
  return new Response(r.body, { status: 200, headers: cabecalhos });
}
