import { baixarAuditoria, repassarDownload } from "@/lib/api";

// Baixa a auditoria do período com os hashes encadeados, como prova (backlog 273).
export async function GET(req: Request) {
  const u = new URL(req.url);
  const consulta = new URLSearchParams(Object.entries({ de: u.searchParams.get("de") ?? "", ate: u.searchParams.get("ate") ?? "" }).filter(([, v]) => /^\d{4}-\d{2}-\d{2}$/.test(v)));
  return repassarDownload(await baixarAuditoria(consulta.toString()));
}
