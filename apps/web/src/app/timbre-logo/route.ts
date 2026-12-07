import { api, ErroApi } from "@/lib/api";

// O logo do escritório (backlog 423). A API devolve em base64 porque fala JSON; aqui ele volta a ser
// bytes para o navegador e para o <img> das telas de impressão.
//
// É logo de escritório, não documento sigiloso: pode ficar no cache do navegador. Mas o cache é
// privado, e não público, porque cada escritório tem o seu e um cache compartilhado entregaria o
// logo de um para o outro.
export async function GET() {
  try {
    const r = await api.logoDoTimbre();
    return new Response(Buffer.from(r.conteudo, "base64"), {
      headers: {
        "content-type": r.mime,
        // O cache é privado, e não público: cada escritório tem o seu logo, e um cache
        // compartilhado entregaria o de um para o outro. `vary` por sessão porque quem troca de
        // escritório na mesma sessão veria o logo anterior.
        "cache-control": "private, max-age=300",
        vary: "cookie",
        "x-content-type-options": "nosniff",
        // SVG é documento: aberto direto nesta origem, um script embutido nele rodaria no contexto
        // do app. Quem envia o logo é a própria gestão, mas isso não é razão para deixar a porta
        // aberta. O sandbox não atrapalha o <img> das telas de impressão.
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      },
    });
  } catch (erro) {
    return new Response(erro instanceof ErroApi ? erro.message : "Logo não encontrado.", { status: 404 });
  }
}
