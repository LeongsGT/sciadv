import { baixarDaApi, repassarDownload } from "@/lib/api";

// Dados de um cliente para atender pedido do titular (LGPD, art. 18).
export async function GET(_: Request, { params }: RouteContext<"/exportar/cliente/[id]">) {
  const { id } = await params;
  return repassarDownload(await baixarDaApi(`/clientes/${encodeURIComponent(id)}/exportacao`));
}
