import { buscarIcal } from "@/lib/api";

// Agenda pessoal em iCal para o Outlook/Apple/Thunderbird assinarem (backlog 71). Vale pelo token.
export async function GET(_: Request, { params }: RouteContext<"/ical/[token]">) {
  const { token } = await params;
  const r = await buscarIcal(token);
  if (!r.ok) return new Response("Link de agenda inválido ou desativado.", { status: r.status === 404 ? 404 : 502, headers: { "content-type": "text/plain; charset=utf-8" } });
  return new Response(await r.text(), {
    headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'inline; filename="sciadv.ics"', "cache-control": "private, max-age=300" },
  });
}
