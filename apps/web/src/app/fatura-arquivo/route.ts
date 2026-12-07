import { baixarFatura, repassarDownload } from "@/lib/api";

// Baixa a fatura do cliente corporativo em LEDES 1998B ou em planilha (backlog 388). O arquivo vem
// da API; aqui só a sessão é posta no pedido, para o navegador receber o download direto.
export async function GET(req: Request) {
  const u = new URL(req.url);
  const pessoaId = u.searchParams.get("pessoaId") ?? "";
  const de = u.searchParams.get("de") ?? "";
  const ate = u.searchParams.get("ate") ?? "";
  const formato = u.searchParams.get("formato") === "planilha" ? "planilha" : "ledes";
  if (!/^[0-9a-f-]{36}$/i.test(pessoaId) || !/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate)) {
    return new Response("Escolha o cliente e o período.", { status: 400 });
  }
  return repassarDownload(await baixarFatura(new URLSearchParams({ pessoaId, de, ate, formato }).toString()));
}
