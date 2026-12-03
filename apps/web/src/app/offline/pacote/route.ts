import { baixarDaApi } from "@/lib/api";

/** Pacote do modo offline do app de desktop (backlog 13): o essencial da pessoa, para guardar no computador. */
export async function GET() {
  const r = await baixarDaApi("/offline/pacote");
  return new Response(r.body, { status: r.status, headers: { "content-type": r.headers.get("content-type") ?? "application/json", "cache-control": "private, no-store" } });
}
