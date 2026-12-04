import { postarNaApi } from "@/lib/api";

/**
 * Pacote para o protocolo eletrônico (backlog 160): recebe o formulário da tela "Preparar protocolo"
 * (documentos marcados, na ordem escolhida, e o sistema) e devolve o zip montado pela API.
 */
export async function POST(req: Request, { params }: RouteContext<"/processos-pacote/[id]">) {
  const { id } = await params;
  const fd = await req.formData();
  const marcados = fd.getAll("documentos").map(String);
  const ordem = (d: string) => Number(fd.get(`ordem_${d}`)) || 999;
  const documentos = [...marcados].sort((a, b) => ordem(a) - ordem(b));
  const r = await postarNaApi(`/processos/${id}/protocolo`, { documentos, sistema: String(fd.get("sistema") ?? "pje") });
  if (!r.ok) {
    const j = (await r.json().catch(() => null)) as { message?: string } | null;
    return new Response(`Não foi possível montar o pacote: ${j?.message ?? r.status}`, { status: r.status, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  return new Response(r.body, {
    headers: { "content-type": "application/zip", "content-disposition": r.headers.get("content-disposition") ?? 'attachment; filename="protocolo.zip"' },
  });
}
