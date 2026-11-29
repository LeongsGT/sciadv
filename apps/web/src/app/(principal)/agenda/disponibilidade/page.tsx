import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { campo, rotuloCampo } from "@/components/formularios";
import { api, ErroApi, type Disponibilidade, type Sala, type Usuario } from "@/lib/api";
import { dataPorExtenso } from "@/lib/calendario";
import { hojeLocal } from "@/lib/formato";

export const metadata: Metadata = { title: "Horário livre" };

const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export default function PaginaDisponibilidade({ searchParams }: PageProps<"/agenda/disponibilidade">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div>
        <Link href="/agenda" className="text-sm text-destaque hover:underline">← Agenda</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Achar horário livre</h1>
        <p className="text-sm text-texto-suave">Escolha as pessoas (e a sala, se precisar) e veja os horários em que todos estão livres. Clique num horário para marcar.</p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/agenda/disponibilidade">["searchParams"] }) {
  const sp = await searchParams;
  await connection();
  const lista = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
  const pessoas = lista(sp.pessoa);
  // Hoje, só horários que ainda não passaram.
  const hoje = hojeLocal();
  const agora = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
  const de = um(sp.de) ?? hoje;
  const dias = um(sp.dias) ?? "5";
  const duracao = um(sp.duracao) ?? "60";
  const salaId = um(sp.salaId);
  let usuarios: Usuario[], salas: Sala[], r: Disponibilidade | null = null, erro = "";
  try {
    [usuarios, salas] = await Promise.all([api.usuarios(), api.salas()]);
  } catch (e) {
    if (e instanceof ErroApi) return <ErroCarga mensagem={e.message} />;
    throw e;
  }
  if (pessoas.length || salaId) {
    try {
      r = await api.disponibilidade({ de, dias, duracao, participantes: pessoas.join(","), salaId });
    } catch (e) {
      if (!(e instanceof ErroApi)) throw e;
      erro = e.message;
    }
  }

  return (
    <>
      <form className="grid gap-3 rounded-lg border border-borda bg-superficie p-4 sm:grid-cols-4">
        <fieldset className="sm:col-span-4">
          <legend className={rotuloCampo}>Pessoas</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {usuarios.map((u) => (
              <label key={u.id} className="flex items-center gap-1.5">
                <input type="checkbox" name="pessoa" value={u.id} defaultChecked={pessoas.includes(u.id)} /> {u.nome}
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label className={rotuloCampo} htmlFor="d-de">A partir de</label>
          <input id="d-de" name="de" type="date" defaultValue={de} className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="d-dias">Quantos dias</label>
          <select id="d-dias" name="dias" defaultValue={dias} className={campo}>
            {["1", "3", "5", "7"].map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="d-dur">Duração</label>
          <select id="d-dur" name="duracao" defaultValue={duracao} className={campo}>
            {[["30", "30 min"], ["60", "1 hora"], ["90", "1h30"], ["120", "2 horas"], ["180", "3 horas"]].map(([v, r]) => <option key={v} value={v}>{r}</option>)}
          </select>
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="d-sala">Sala</label>
          <select id="d-sala" name="salaId" defaultValue={salaId ?? ""} className={campo}>
            <option value="">Qualquer / nenhuma</option>
            {salas.filter((s) => s.ativa).map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
          </select>
        </div>
        <div className="sm:col-span-4">
          <button className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Ver horários livres</button>
        </div>
      </form>

      {erro && <p role="alert" className="text-sm text-critico">{erro}</p>}
      {r && (
        <Secao titulo={`Horários livres (expediente das 8h às 19h)`}>
          <ul className="divide-y divide-borda">
            {r.dias.map((d) => (
              <li key={d.dia} className={`px-4 py-3 ${d.fimDeSemana ? "opacity-60" : ""}`}>
                <p className="text-sm font-medium first-letter:uppercase">{dataPorExtenso(d.dia)}{d.fimDeSemana ? " · fim de semana" : ""}</p>
                {d.livres.length === 0 ? (
                  <p className="mt-1 text-sm text-texto-suave">Nenhum horário livre em comum.</p>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {d.livres.flatMap((l) => {
                      // Sugere inícios a cada 30 minutos dentro de cada janela livre.
                      const inicios: number[] = [];
                      for (let m = minutos(l.inicio); m + r.duracao <= minutos(l.fim); m += 30) if (d.dia !== hoje || m > minutos(agora)) inicios.push(m);
                      return inicios.map((m) => {
                        const q = new URLSearchParams({ v: "dia", d: d.dia, novo: `${hhmm(m)}-${hhmm(m + r.duracao)}`, p: pessoas.join(",") });
                        return (
                          <Link key={`${d.dia}${m}`} href={`/agenda?${q}`} className="rounded-md border border-borda px-2.5 py-1 font-mono text-sm hover:border-destaque hover:bg-fundo">
                            {hhmm(m)}
                          </Link>
                        );
                      });
                    })}
                  </div>
                )}
                {d.ocupados.length > 0 && (
                  <p className="mt-2 text-xs text-texto-suave">
                    Ocupado: {d.ocupados.map((o) => `${o.inicio}–${o.fim} ${o.titulo}${o.quem ? ` (${o.quem})` : ""}`).join(" · ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </Secao>
      )}
    </>
  );
}
