import { postarNaApi } from "@/lib/api";

/** Tarefas anotadas no modo offline do app de desktop, enviadas quando o servidor volta. */
export async function POST(req: Request) {
  const corpo = await req.json().catch(() => null);
  if (!corpo) return Response.json({ message: "Pedido inválido." }, { status: 400 });
  return postarNaApi("/offline/sincronizar", corpo);
}
