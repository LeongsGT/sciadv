import type { Metadata } from "next";
import { Suspense } from "react";
import { BotaoImprimir } from "@/components/imprimir";
import { RodapeTimbre, Timbre } from "@/components/timbre";
import { api, ErroApi, type PautaSemana } from "@/lib/api";
import { dataBr } from "@/lib/formato";

export const metadata: Metadata = { title: "Pauta da semana" };

const SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

/** Pauta semanal por advogado, para imprimir (backlog 238): compromissos, prazos fatais e tarefas. */
export default function PaginaPauta({ searchParams }: PageProps<"/imprimir/pauta">) {
  return (
    <div className="min-h-screen bg-white px-6 py-10 text-[#1b1b1a] print:p-0">
      <Suspense fallback={<p className="text-center text-sm">Preparando a pauta…</p>}>
        <Pauta searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Pauta({ searchParams }: { searchParams: PageProps<"/imprimir/pauta">["searchParams"] }) {
  const sp = await searchParams;
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
  let p: PautaSemana;
  let pessoas: { id: string; nome: string }[];
  try {
    [p, pessoas] = await Promise.all([api.pauta(um(sp.inicio), um(sp.pessoa)), api.usuarios()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <p className="text-center text-sm">{erro.message}</p>;
    throw erro;
  }
  const semana = (d: string) => SEMANA[new Date(`${d}T12:00:00Z`).getUTCDay()];
  const fim = p.dias.at(-1)!.dia;
  const anterior = new Date(`${p.inicio}T12:00:00Z`); anterior.setUTCDate(anterior.getUTCDate() - 7);
  const proxima = new Date(`${p.inicio}T12:00:00Z`); proxima.setUTCDate(proxima.getUTCDate() + 7);
  return (
    <div className="mx-auto max-w-3xl">
      <form method="get" className="mb-6 flex flex-wrap items-end gap-3 text-sm print:hidden">
        <label className="flex flex-col">Pessoa
          <select name="pessoa" defaultValue={p.pessoa.id} className="rounded border border-gray-300 px-2 py-1">
            {pessoas.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
          </select>
        </label>
        <input type="hidden" name="inicio" value={p.inicio} />
        <button className="rounded border border-gray-300 px-3 py-1">Ver</button>
        <a href={`?pessoa=${p.pessoa.id}&inicio=${anterior.toISOString().slice(0, 10)}`} className="underline">‹ semana anterior</a>
        <a href={`?pessoa=${p.pessoa.id}&inicio=${proxima.toISOString().slice(0, 10)}`} className="underline">próxima semana ›</a>
        <BotaoImprimir />
      </form>
      <Timbre onde="impressao" subtitulo={`Pauta de ${dataBr(p.inicio)} a ${dataBr(fim)}`} />
      <h1 className="text-xl font-semibold">Pauta de {p.pessoa.nome}</h1>
      <p className="text-sm text-gray-600">Semana de {dataBr(p.inicio)} a {dataBr(fim)}</p>
      {p.dias.map((d) => {
        const vazio = !d.eventos.length && !d.prazos.length && !d.tarefas.length;
        return (
          <section key={d.dia} className="mt-5 break-inside-avoid">
            <h2 className="border-b border-gray-300 pb-1 font-semibold">{semana(d.dia)}, {dataBr(d.dia)}</h2>
            {vazio ? <p className="mt-1 text-sm text-gray-500">Nada marcado.</p> : (
              <ul className="mt-1 space-y-1 text-sm">
                {d.eventos.map((e, k) => (
                  <li key={`e${k}`}><strong>{e.hora}{e.fim ? `–${e.fim}` : ""}</strong> · {e.tipoRotulo}: {e.titulo}
                    {e.numero_cnj ? ` · ${e.numero_cnj}` : ""}{e.cliente ? ` · ${e.cliente}` : ""}
                    {[e.sala && `sala ${e.sala}`, e.endereco, e.link_sala].filter(Boolean).length ? <span className="text-gray-600"> · {[e.sala && `sala ${e.sala}`, e.endereco, e.link_sala].filter(Boolean).join(" · ")}</span> : null}
                  </li>
                ))}
                {d.prazos.map((x, k) => (
                  <li key={`p${k}`}><strong>Prazo fatal{x.hora ? ` ${x.hora.slice(0, 5)}` : ""}</strong> · {x.descricao} · {x.numero_cnj}{x.conferido ? "" : <span className="text-gray-600"> · sem conferência</span>}</li>
                ))}
                {d.tarefas.map((t, k) => <li key={`t${k}`}>Tarefa · {t.titulo}{t.numero_cnj ? ` · ${t.numero_cnj}` : ""}</li>)}
              </ul>
            )}
          </section>
        );
      })}
      <RodapeTimbre onde="impressao" />
    </div>
  );
}
