import { logoDoPortal } from "@/lib/api";

/** Logo do escritório no portal do cliente (backlog 455, sem login: vale o link). */
export async function GET(_req: Request, ctx: RouteContext<"/portal/[token]/logo">) {
  const { token } = await ctx.params;
  const r = await logoDoPortal(token);
  if (!r.ok) {
    return new Response("Logo não encontrado.", {
      status: r.status === 429 ? 429 : 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  const cabecalhos = new Headers({
    "cache-control": "private, max-age=300",
    "x-content-type-options": "nosniff",
    // O logo pode ser um SVG, e SVG é documento: aberto direto nesta origem, um script dentro dele
    // roda no contexto do SciAdv. `nosniff` não impede isso — ele só evita que o navegador adivinhe
    // outro tipo. Aqui o risco é maior que no logo do timbre, porque este endereço é público: quem
    // tem o link do portal abre sem entrar. O sandbox não atrapalha o <img> da tela do portal.
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  });
  const tipo = r.headers.get("content-type");
  if (tipo) cabecalhos.set("content-type", tipo);
  return new Response(r.body, { status: 200, headers: cabecalhos });
}
