import { api } from "@/lib/api";

/** Download em um clique do pacote de diagnóstico técnico sem dados pessoais (backlog 488). */
export async function GET() {
  try {
    const pacote = await api.diagnosticoPacote();
    const data = new Date().toISOString().slice(0, 10);
    return new Response(JSON.stringify(pacote, null, 2), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="diagnostico-sciadv-${data}.json"`,
        "cache-control": "private, no-store",
      },
    });
  } catch {
    return new Response("Não foi possível gerar o diagnóstico.", { status: 403 });
  }
}
