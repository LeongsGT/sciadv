import { baixarDaApi } from "@/lib/api";

// Calendário do escritório em arquivo, para importar em outra instalação (backlog 240).
export async function GET(req: Request) {
  const ano = new URL(req.url).searchParams.get("ano");
  const r = await baixarDaApi(`/calendario/escritorio/exportar${ano && /^\d{4}$/.test(ano) ? `?ano=${ano}` : ""}`);
  if (!r.ok) return r;
  return new Response(await r.text(), {
    headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="calendario-sciadv${ano ? `-${ano}` : ""}.json"` },
  });
}
