import { baixarDocumento } from "@/lib/api";

// Abre (PDF e imagem) ou baixa o arquivo de um documento. A API confere a sessão e a RLS.
export async function GET(_: Request, { params }: RouteContext<"/documentos/[id]">) {
  const { id } = await params;
  const r = await baixarDocumento(id);
  if (!r.ok) {
    const json = (await r.json().catch(() => null)) as { message?: string } | null;
    return new Response(json?.message ?? `Não foi possível abrir o documento (erro ${r.status}).`, {
      status: r.status, headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  const cabecalhos = new Headers();
  for (const h of ["content-type", "content-length", "content-disposition", "x-content-type-options"]) {
    const v = r.headers.get(h);
    if (v) cabecalhos.set(h, v);
  }
  cabecalhos.set("cache-control", "private, no-store");
  return new Response(r.body, { status: 200, headers: cabecalhos });
}
