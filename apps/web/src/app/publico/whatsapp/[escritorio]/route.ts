// Avisos do WhatsApp Business (backlog 182): a Meta chama este endereço público; a API, que só
// escuta no próprio computador, confere o token (GET) e a assinatura sobre os bytes exatos (POST).
const api = () => process.env.SCIADV_API_URL ?? "http://127.0.0.1:3001";

export async function GET(req: Request, { params }: RouteContext<"/publico/whatsapp/[escritorio]">) {
  const { escritorio } = await params;
  const r = await fetch(`${api()}/publico/whatsapp/${encodeURIComponent(escritorio)}${new URL(req.url).search}`, { cache: "no-store" }).catch(() => null);
  if (!r) return new Response("indisponível", { status: 503 });
  return new Response(await r.text(), { status: r.status, headers: { "content-type": "text/plain" } });
}

export async function POST(req: Request, { params }: RouteContext<"/publico/whatsapp/[escritorio]">) {
  const { escritorio } = await params;
  const corpo = Buffer.from(await req.arrayBuffer());
  const r = await fetch(`${api()}/publico/whatsapp/${encodeURIComponent(escritorio)}`, {
    method: "POST", cache: "no-store", body: corpo,
    headers: { "content-type": "application/json", "x-hub-signature-256": req.headers.get("x-hub-signature-256") ?? "" },
  }).catch(() => null);
  if (!r) return new Response("indisponível", { status: 503 });
  return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json" } });
}
