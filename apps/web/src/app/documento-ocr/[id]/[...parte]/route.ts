import { baixarOcr } from "@/lib/api";

// Página endireitada e CSV das tabelas do OCR (backlog 426). A API confere a sessão, a RLS e registra o acesso.
export async function GET(_: Request, { params }: RouteContext<"/documento-ocr/[id]/[...parte]">) {
  const { id, parte } = await params;
  const r = await baixarOcr(id, parte.join("/"));
  if (!r.ok) {
    const json = (await r.json().catch(() => null)) as { message?: string } | null;
    return new Response(json?.message ?? `Não foi possível abrir (erro ${r.status}).`, {
      status: r.status, headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  const cabecalhos = new Headers();
  for (const h of ["content-type", "content-length", "content-disposition", "x-content-type-options", "x-sciadv-inclinacao"]) {
    const v = r.headers.get(h);
    if (v) cabecalhos.set(h, v);
  }
  cabecalhos.set("cache-control", "private, no-store");
  return new Response(r.body, { status: 200, headers: cabecalhos });
}
