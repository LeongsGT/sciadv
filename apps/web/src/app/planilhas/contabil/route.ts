import { baixarDaApi } from "@/lib/api";

// CSV dos lançamentos pagos no período para o contador (backlog 178). A API confere a sessão e a permissão.
export async function GET(req: Request) {
  const entrada = new URL(req.url).searchParams;
  const consulta = new URLSearchParams();
  for (const k of ["de", "ate"]) {
    const v = entrada.get(k);
    if (v && /^\d{4}-\d{2}-\d{2}$/.test(v)) consulta.set(k, v);
  }
  const r = await baixarDaApi(`/financeiro/contabil.csv?${consulta}`);
  if (!r.ok) {
    const json = (await r.json().catch(() => null)) as { message?: string } | null;
    return new Response(json?.message ?? `Não foi possível gerar o arquivo (erro ${r.status}).`, { status: r.status, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  const cabecalhos = new Headers({ "cache-control": "private, no-store" });
  for (const h of ["content-type", "content-disposition"]) {
    const v = r.headers.get(h);
    if (v) cabecalhos.set(h, v);
  }
  return new Response(r.body, { status: 200, headers: cabecalhos });
}
