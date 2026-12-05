import { cookies } from "next/headers";
import { COOKIE_SESSAO } from "@/lib/api";
import { guardarCompartilhado } from "./guarda";

// Destino do "Compartilhar" do celular (backlog 295): recebe a foto, o PDF ou o áudio e leva à
// escolha do processo. Sem sessão, manda entrar antes.
const LIMITE = 25 * 1024 * 1024;

export async function POST(req: Request) {
  const sessao = (await cookies()).get(COOKIE_SESSAO)?.value;
  if (!sessao) return Response.redirect(new URL("/entrar", req.url), 303);
  const fd = await req.formData();
  const arquivos: { nome: string; mime: string; base64: string }[] = [];
  let total = 0;
  for (const a of fd.getAll("arquivos")) {
    if (!(a instanceof File) || !a.size) continue;
    total += a.size;
    if (total > LIMITE) break;
    arquivos.push({ nome: a.name || "arquivo", mime: a.type || "application/octet-stream", base64: Buffer.from(await a.arrayBuffer()).toString("base64") });
  }
  const texto = [fd.get("titulo"), fd.get("texto")].filter((x) => typeof x === "string" && x.trim()).join(" · ") || null;
  if (!arquivos.length) return Response.redirect(new URL("/compartilhar/escolher?erro=vazio", req.url), 303);
  const id = guardarCompartilhado({ usuario: sessao.slice(-16), arquivos, texto });
  return Response.redirect(new URL(`/compartilhar/escolher?id=${id}`, req.url), 303);
}
