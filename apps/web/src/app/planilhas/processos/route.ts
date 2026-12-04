import { baixarPlanilhaProcessos } from "@/lib/api";

// Planilha (.xlsx) do relatório de processos por cliente. A API confere a sessão e o sigilo.
export async function GET(req: Request) {
  const entrada = new URL(req.url).searchParams;
  const consulta = new URLSearchParams();
  for (const k of ["clienteId", "status", "responsavelId", "de", "ate"]) {
    const v = entrada.get(k);
    if (v) consulta.set(k, v);
  }
  const r = await baixarPlanilhaProcessos(consulta.toString());
  if (!r.ok) {
    const json = (await r.json().catch(() => null)) as { message?: string } | null;
    return new Response(json?.message ?? `Não foi possível gerar a planilha (erro ${r.status}).`, {
      status: r.status, headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  const cabecalhos = new Headers();
  for (const h of ["content-type", "content-length", "content-disposition"]) {
    const v = r.headers.get(h);
    if (v) cabecalhos.set(h, v);
  }
  cabecalhos.set("cache-control", "private, no-store");
  return new Response(r.body, { status: 200, headers: cabecalhos });
}
