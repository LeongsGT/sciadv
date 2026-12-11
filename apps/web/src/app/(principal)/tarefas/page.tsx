import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { criarTarefa } from "@/app/acoes";
import { QuadroTarefas } from "@/components/quadro-tarefas";
import { FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { Carregando, ErroCarga } from "@/components/estado";
import { api, ErroApi, type TarefaQuadro, type Usuario } from "@/lib/api";
import { hojeLocal, prioridade } from "@/lib/formato";

export const metadata: Metadata = { title: "Tarefas" };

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
          <FormAcao acao={criarTarefa} rotulo="Criar tarefa" limparAoSalvar rascunho="nova-tarefa" className="grid gap-3 sm:grid-cols-6">
            <div className="sm:col-span-6">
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
              <label className={rotuloCampo} htmlFor="rec">Repetir</label>
              <select id="rec" name="recorrencia" defaultValue="" className={campo}>
                <option value="">Não repete</option>
                <option value="diaria">Todo dia</option>
                <option value="semanal">Toda semana</option>
                <option value="quinzenal">A cada 15 dias</option>
                <option value="mensal">Todo mês</option>
              </select>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="rec-ate">Repetir até</label>
              <input id="rec-ate" name="recorrenciaAte" type="date" className={campo} />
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

      <QuadroTarefas tarefas={tarefas as Parameters<typeof QuadroTarefas>[0]["tarefas"]} usuarios={usuarios} hoje={hoje} />
    </>
  );
}
