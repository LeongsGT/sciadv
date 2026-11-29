import { baixarDaApi } from "@/lib/api";

// Word (.docx) do modelo preenchido, para baixar sem guardar nos documentos.
export async function GET(req: Request, { params }: RouteContext<"/modelos-arquivo/[id]">) {
  const { id } = await params;
  const entrada = new URL(req.url).searchParams;
  const consulta = new URLSearchParams();
  for (const k of ["pessoaId", "processoId", "contratoId"]) {
    const v = entrada.get(k);
    if (v) consulta.set(k, v);
  }
  const r = await baixarDaApi(`/modelos/${encodeURIComponent(id)}/docx?${consulta}`);
  if (!r.ok) {
    const json = (await r.json().catch(() => null)) as { message?: string } | null;
    return new Response(json?.message ?? `Não foi possível gerar o documento (erro ${r.status}).`, { status: r.status, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  const cabecalhos = new Headers({ "cache-control": "private, no-store" });
  for (const h of ["content-type", "content-length", "content-disposition"]) {
    const v = r.headers.get(h);
    if (v) cabecalhos.set(h, v);
  }
  return new Response(r.body, { status: 200, headers: cabecalhos });
}
