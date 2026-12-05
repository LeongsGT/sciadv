import { api, ErroApi } from "@/lib/api";

// Botão da notificação do celular (backlog 293): o service worker manda a ação com a sessão do app.
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { alerta?: string; acao?: string };
  if (!b.alerta || !/^[0-9a-f-]{36}$/.test(b.alerta) || !b.acao) return Response.json({ feito: false }, { status: 400 });
  try {
    return Response.json(await api.acaoAlerta(b.alerta, b.acao));
  } catch (erro) {
    if (erro instanceof ErroApi) return Response.json({ feito: false, mensagem: erro.message }, { status: erro.status });
    throw erro;
  }
}
