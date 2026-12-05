import { baixarBoleto, repassarDownload } from "@/lib/api";

// Abre o boleto anexado a uma conta a pagar (backlog 251). A API confere a sessão e a permissão.
export async function GET(_: Request, { params }: RouteContext<"/financeiro-boleto/[id]">) {
  const { id } = await params;
  return repassarDownload(await baixarBoleto(id));
}
