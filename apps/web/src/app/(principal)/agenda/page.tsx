import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { cancelarEvento, criarEvento } from "@/app/acoes";
import { campo, FormAcao, rotuloCampo } from "@/components/formularios";
import { Carregando, ErroCarga } from "@/components/estado";
import { api, ErroApi, type Agenda, type ProcessoResumo, type Usuario } from "@/lib/api";
import { dataLocal, dataLonga, hojeLocal, hora } from "@/lib/formato";

export const metadata: Metadata = { title: "Agenda" };

const TIPOS: Record<string, string> = {
  audiencia: "Audiência", reuniao: "Reunião", pericia: "Perícia", diligencia: "Diligência",
  sustentacao_oral: "Sustentação oral", outro: "Outro",
};
const MODALIDADES: Record<string, string> = { presencial: "Presencial", virtual: "Virtual", hibrida: "Híbrida" };

const somar = (d: string, dias: number) => new Date(Date.parse(`${d}T12:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
/** Segunda-feira da semana de d. */
const segunda = (d: string) => somar(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
const br = (d: string) => d.split("-").reverse().join("/");

export default function PaginaAgenda({ searchParams }: PageProps<"/agenda">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/agenda">["searchParams"] }) {
  const sp = await searchParams;
  await connection(); // "hoje" é do momento da requisição, não do build
  const hoje = hojeLocal();
  const inicio = segunda(typeof sp.de === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.de) ? sp.de : hoje);
  const minha = sp.escopo === "minha";
  let agenda: Agenda, usuarios: Usuario[], processos: ProcessoResumo[];
  try {
    [agenda, usuarios, processos] = await Promise.all([
      api.agenda(inicio, minha ? "minha" : "todos"), api.usuarios(), api.processos(),
    ]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const eu = usuarios.find((u) => u.eu);
  const dias = Array.from({ length: 14 }, (_, i) => somar(inicio, i));
  const q = (de: string) => `/agenda?de=${de}${minha ? "&escopo=minha" : ""}`;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Agenda</h1>
          <p className="text-sm text-texto-suave">{br(inicio)} a {br(somar(inicio, 13))}</p>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          <Link href={q(somar(inicio, -14))} className="rounded-md border border-borda bg-superficie px-3 py-1.5 hover:bg-fundo">← Anterior</Link>
          <Link href={q(segunda(hoje))} className="rounded-md border border-borda bg-superficie px-3 py-1.5 hover:bg-fundo">Hoje</Link>
          <Link href={q(somar(inicio, 14))} className="rounded-md border border-borda bg-superficie px-3 py-1.5 hover:bg-fundo">Próxima →</Link>
          <div className="flex overflow-hidden rounded-md border border-borda">
            <Link href={`/agenda?de=${inicio}`} className={`px-3 py-1.5 ${!minha ? "bg-destaque text-superficie" : "bg-superficie hover:bg-fundo"}`}>Escritório</Link>
            <Link href={`/agenda?de=${inicio}&escopo=minha`} className={`px-3 py-1.5 ${minha ? "bg-destaque text-superficie" : "bg-superficie hover:bg-fundo"}`}>Minha</Link>
          </div>
        </div>
      </div>

      <details className="rounded-lg border border-borda bg-superficie px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-destaque">+ Novo compromisso</summary>
        <div className="mt-3">
          <FormAcao acao={criarEvento} rotulo="Agendar" limparAoSalvar className="grid gap-3 sm:grid-cols-4">
            <div>
              <label className={rotuloCampo} htmlFor="tipo">Tipo</label>
              <select id="tipo" name="tipo" defaultValue="audiencia" className={campo}>
                {Object.entries(TIPOS).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <div className="sm:col-span-3">
              <label className={rotuloCampo} htmlFor="titulo">Título *</label>
              <input id="titulo" name="titulo" required placeholder="Ex.: Audiência de conciliação" className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="data">Data *</label>
              <input id="data" name="data" type="date" required defaultValue={hoje} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="horaInicio">Início *</label>
              <input id="horaInicio" name="horaInicio" type="time" required defaultValue="14:00" className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="horaFim">Término</label>
              <input id="horaFim" name="horaFim" type="time" className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="modalidade">Modalidade</label>
              <select id="modalidade" name="modalidade" defaultValue="virtual" className={campo}>
                {Object.entries(MODALIDADES).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="processoId">Processo</label>
              <select id="processoId" name="processoId" defaultValue="" className={campo}>
                <option value="">Sem processo</option>
                {processos.map((p) => <option key={p.id} value={p.id}>{p.numero_cnj} · {p.clientes ?? p.classe ?? ""}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="linkSala">Link da sala (virtual)</label>
              <input id="linkSala" name="linkSala" type="url" placeholder="https://" className={campo} />
            </div>
            <div className="sm:col-span-4">
              <label className={rotuloCampo} htmlFor="endereco">Endereço (presencial)</label>
              <input id="endereco" name="endereco" className={campo} />
            </div>
            <fieldset className="sm:col-span-4">
              <legend className={rotuloCampo}>Participantes</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {usuarios.map((u) => (
                  <label key={u.id} className="flex items-center gap-1.5">
                    <input type="checkbox" name="participantes" value={u.id} defaultChecked={u.id === eu?.id} /> {u.nome}
                  </label>
                ))}
              </div>
            </fieldset>
          </FormAcao>
        </div>
      </details>

      <div className="flex flex-col gap-3">
        {dias.map((dia) => {
          const eventos = agenda.eventos.filter((e) => dataLocal(e.inicio) === dia);
          const prazos = agenda.prazos.filter((p) => p.data_vencimento.slice(0, 10) === dia);
          const fimDeSemana = [0, 6].includes(new Date(`${dia}T12:00:00Z`).getUTCDay());
          if (eventos.length === 0 && prazos.length === 0 && fimDeSemana) return null;
          return (
            <section key={dia} className={`rounded-lg border bg-superficie ${dia === hoje ? "border-destaque" : "border-borda"}`}>
              <header className="flex items-baseline justify-between border-b border-borda px-4 py-2">
                <h2 className="text-sm font-semibold first-letter:uppercase">{dataLonga(dia)}{dia === hoje && " · hoje"}</h2>
                <span className="text-xs text-texto-suave">{eventos.length + prazos.length || ""}</span>
              </header>
              {eventos.length === 0 && prazos.length === 0 ? (
                <p className="px-4 py-2 text-xs text-texto-suave">Livre</p>
              ) : (
                <ul className="divide-y divide-borda">
                  {prazos.map((p) => (
                    <li key={p.id}>
                      <Link href={`/processos/${p.processo_id}`} className="flex items-center justify-between gap-3 px-4 py-2 hover:bg-fundo">
                        <span className="text-sm"><span className="mr-2 rounded bg-critico-fundo px-1.5 py-0.5 text-[11px] text-critico">prazo fatal</span>{p.descricao}</span>
                        <span className="shrink-0 text-xs text-texto-suave"><span className="font-mono">{p.numero_cnj}</span> · {p.responsavel}</span>
                      </Link>
                    </li>
                  ))}
                  {eventos.map((e) => (
                    <li key={e.id} className="flex flex-col gap-2 px-4 py-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{hora(e.inicio)}–{hora(e.fim)} · {e.titulo}</p>
                        <p className="text-xs text-texto-suave">
                          {[TIPOS[e.tipo], e.modalidade ? MODALIDADES[e.modalidade] : null, e.participantes?.map((x) => x.nome).join(", ")].filter(Boolean).join(" · ")}
                        </p>
                        {e.numero_cnj && e.processo_id && (
                          <Link href={`/processos/${e.processo_id}`} className="font-mono text-xs text-texto-suave hover:underline">{e.numero_cnj}</Link>
                        )}
                        {e.endereco && <p className="text-xs text-texto-suave">{e.endereco}</p>}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {e.link_sala && (
                          <a href={e.link_sala} target="_blank" rel="noreferrer" className="rounded-md bg-destaque px-3 py-1.5 text-xs font-medium text-superficie">Entrar na sala</a>
                        )}
                        <details>
                          <summary className="cursor-pointer text-xs text-texto-suave">Cancelar</summary>
                          <div className="mt-1">
                            <FormAcao acao={cancelarEvento} rotulo="Confirmar cancelamento" variante="perigo" pendente="Cancelando…">
                              <input type="hidden" name="id" value={e.id} />
                            </FormAcao>
                          </div>
                        </details>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
