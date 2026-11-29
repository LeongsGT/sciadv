import { baixarDaApi } from "@/lib/api";

// Planilha (.xlsx) do timesheet do período. A API confere a sessão e quem vê as horas de quem.
export async function GET(req: Request) {
  const entrada = new URL(req.url).searchParams;
  const consulta = new URLSearchParams();
  for (const k of ["de", "ate", "usuarioId", "clienteId", "processoId"]) {
    const v = entrada.get(k);
    if (v) consulta.set(k, v);
  }
  const r = await baixarDaApi(`/timesheet/planilha?${consulta}`);
  if (!r.ok) return new Response(`Não foi possível gerar a planilha (erro ${r.status}).`, { status: r.status, headers: { "content-type": "text/plain; charset=utf-8" } });
  const cabecalhos = new Headers({ "cache-control": "private, no-store" });
  for (const h of ["content-type", "content-length", "content-disposition"]) {
    const v = r.headers.get(h);
    if (v) cabecalhos.set(h, v);
  }
  return new Response(r.body, { status: 200, headers: cabecalhos });
}
