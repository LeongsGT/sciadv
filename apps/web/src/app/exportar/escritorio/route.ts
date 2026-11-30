import { baixarDaApi, repassarDownload } from "@/lib/api";

// Exportação completa dos dados do escritório (backlog 11). A API confere que é o sócio administrador.
export async function GET() {
  return repassarDownload(await baixarDaApi("/exportacao"));
}
