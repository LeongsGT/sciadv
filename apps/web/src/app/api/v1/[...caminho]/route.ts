// API pública (backlog 199): o servidor web repassa /api/v1/... para a API, que só escuta no próprio
// computador. A chave vai no cabeçalho Authorization: Bearer sciadv_...; nada de sessão aqui.
const api = () => process.env.SCIADV_API_URL ?? "http://127.0.0.1:3001";

async function repassar(req: Request, { params }: RouteContext<"/api/v1/[...caminho]">) {
  const { caminho } = await params;
  const url = new URL(req.url);
  const corpo = req.method === "GET" || req.method === "HEAD" ? undefined : await req.text();
  const r = await fetch(`${api()}/v1/${caminho.map(encodeURIComponent).join("/")}${url.search}`, {
    method: req.method, cache: "no-store", body: corpo,
    headers: { authorization: req.headers.get("authorization") ?? "", "content-type": req.headers.get("content-type") ?? "application/json" },
  }).catch(() => null);
  if (!r) return Response.json({ message: "A API do SciAdv não respondeu." }, { status: 503 });
  return new Response(await r.text(), { status: r.status, headers: { "content-type": r.headers.get("content-type") ?? "application/json", "cache-control": "no-store" } });
}

export const GET = repassar;
export const POST = repassar;
export const DELETE = repassar;
