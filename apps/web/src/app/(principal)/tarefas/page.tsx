import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { criarTarefa, editarTarefa } from "@/app/acoes";
import { campo, FormAcao, rotuloCampo, SelectSalva } from "@/components/formularios";
import { Carregando, ErroCarga } from "@/components/estado";
import { api, ErroApi, type TarefaQuadro, type Usuario } from "@/lib/api";
import { dataCurta, diasAte, hojeLocal, prioridade, STATUS_TAREFA, statusTarefa, tomDias } from "@/lib/formato";

export const metadata: Metadata = { title: "Tarefas" };

const COLUNAS = [
  { chave: "a_fazer", titulo: "A fazer", inclui: ["a_fazer", "bloqueada"] },
  { chave: "em_elaboracao", titulo: "Em elaboração", inclui: ["em_elaboracao"] },
  { chave: "em_revisao", titulo: "Em revisão", inclui: ["em_revisao"] },
  { chave: "aguardando_protocolo", titulo: "Aguardando protocolo", inclui: ["aguardando_protocolo"] },
  { chave: "concluida", titulo: "Concluídas (7 dias)", inclui: ["concluida"] },
];

export default function Tarefas({ searchParams }: PageProps<"/tarefas">) {
  return (
    <div className="mx-auto flex max-w-[1400px] flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Quadro searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Quadro({ searchParams }: { searchParams: PageProps<"/tarefas">["searchParams"] }) {
  const { escopo, nova } = await searchParams;
  const todas = escopo === "todas";
  let tarefas: TarefaQuadro[], usuarios: Usuario[];
  try {
    [tarefas, usuarios] = await Promise.all([api.tarefas(todas ? "todas" : "minhas"), api.usuarios()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const eu = usuarios.find((u) => u.eu);
  const hoje = hojeLocal();

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Tarefas</h1>
        <div className="flex overflow-hidden rounded-md border border-borda text-sm">
          <Link href="/tarefas" className={`px-3 py-1.5 ${!todas ? "bg-destaque text-superficie" : "bg-superficie hover:bg-fundo"}`}>Minhas</Link>
          <Link href="/tarefas?escopo=todas" className={`px-3 py-1.5 ${todas ? "bg-destaque text-superficie" : "bg-superficie hover:bg-fundo"}`}>Do escritório</Link>
        </div>
      </div>

      <details className="rounded-lg border border-borda bg-superficie px-4 py-3" open={nova === "1"}>
        <summary className="cursor-pointer text-sm font-medium text-destaque">+ Nova tarefa</summary>
        <div className="mt-3">
          <FormAcao acao={criarTarefa} rotulo="Criar tarefa" limparAoSalvar className="grid gap-3 sm:grid-cols-4">
            <div className="sm:col-span-4">
              <label className={rotuloCampo} htmlFor="titulo">O que precisa ser feito *</label>
              <input id="titulo" name="titulo" required className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="resp">Responsável</label>
              <select id="resp" name="responsavelId" defaultValue={eu?.id} className={campo}>
                {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}{u.eu ? " (você)" : ""}</option>)}
              </select>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="rev">Revisor</label>
              <select id="rev" name="revisorId" defaultValue="" className={campo}>
                <option value="">Sem revisão</option>
                {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
              </select>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="data">Fazer até</label>
              <input id="data" name="dataInterna" type="date" className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="prio">Prioridade</label>
              <select id="prio" name="prioridade" defaultValue="2" className={campo}>
                {["1", "2", "3", "4"].map((p) => <option key={p} value={p}>{prioridade(p)}</option>)}
              </select>
            </div>
          </FormAcao>
        </div>
      </details>

      <div className="grid gap-3 lg:grid-cols-5">
        {COLUNAS.map((col) => {
          const itens = tarefas.filter((t) => col.inclui.includes(t.status));
          return (
            <section key={col.chave} className="flex min-w-0 flex-col rounded-lg border border-borda bg-superficie">
              <header className="flex items-baseline justify-between border-b border-borda px-3 py-2">
                <h2 className="text-sm font-semibold">{col.titulo}</h2>
                <span className="text-xs text-texto-suave">{itens.length}</span>
              </header>
              <ul className="flex flex-col gap-2 p-2">
                {itens.length === 0 && <li className="px-1 py-2 text-xs text-texto-suave">Vazio</li>}
                {itens.map((t) => {
                  const venc = t.data_interna ? diasAte(hoje, t.data_interna.slice(0, 10)) : null;
                  return (
                    <li key={t.id} className="rounded-md border border-borda bg-fundo p-2.5">
                      <p className="text-sm font-medium leading-snug">{t.titulo}</p>
                      {t.numero_cnj && t.processo_id && (
                        <Link href={`/processos/${t.processo_id}`} className="font-mono text-[11px] text-texto-suave hover:underline">{t.numero_cnj}</Link>
                      )}
                      {t.prazo && <p className="text-[11px] text-texto-suave">Prazo: {t.prazo}</p>}
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                        {t.prioridade === 1 && <span className="rounded bg-critico-fundo px-1.5 py-0.5 text-critico">urgente</span>}
                        {venc !== null && t.status !== "concluida" && (
                          <span className={`rounded px-1.5 py-0.5 ${tomDias(venc)}`}>até {dataCurta(t.data_interna!)}</span>
                        )}
                        {t.revisor && <span className="text-texto-suave">revisão: {t.revisor}</span>}
                      </div>
                      {t.status === "bloqueada" ? (
                        <p className="mt-2 text-[11px] text-texto-suave">{statusTarefa("bloqueada")} · {t.responsavel ?? "sem responsável"}</p>
                      ) : (
                        <div className="mt-2 flex flex-col gap-1.5">
                          <SelectSalva acao={editarTarefa} id={t.id} nome="status" rotulo="Mover para" valor={t.status}
                                       opcoes={STATUS_TAREFA.map((s) => ({ valor: s, rotulo: statusTarefa(s) }))} />
                          <SelectSalva acao={editarTarefa} id={t.id} nome="responsavelId" rotulo="Responsável" valor={t.responsavel_id}
                                       opcoes={usuarios.map((u) => ({ valor: u.id, rotulo: u.nome }))} vazio="Sem responsável" />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
