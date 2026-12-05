import { api, ErroApi } from "@/lib/api";

// Entrega o certificado do cofre com o motivo registrado (backlog 276). Formulário com POST: o
// motivo não vai no endereço.
export async function POST(req: Request, { params }: RouteContext<"/cofre-certificado/[id]">) {
  const { id } = await params;
  const motivo = String((await req.formData()).get("motivo") ?? "");
  try {
    const r = await api.usarCofre(id, "baixar_certificado", motivo);
    const nome = (r.arquivoNome ?? "certificado.pfx").replace(/[^\w.\- ]/g, "_");
    return new Response(Buffer.from(r.arquivoBase64 ?? "", "base64"), {
      headers: { "content-type": "application/x-pkcs12", "content-disposition": `attachment; filename="${nome}"`, "cache-control": "private, no-store" },
    });
  } catch (erro) {
    if (erro instanceof ErroApi) return new Response(erro.message, { status: erro.status, headers: { "content-type": "text/plain; charset=utf-8" } });
    throw erro;
  }
}
