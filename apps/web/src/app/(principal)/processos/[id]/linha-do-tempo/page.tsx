import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { api, ErroApi } from "@/lib/api";
import { dataBr, dataLocal, hora } from "@/lib/formato";

export const metadata: Metadata = { title: "Linha do tempo do processo" };

const TIPOS: Record<string, { rotulo: string; cor: string }> = {
  andamento: { rotulo: "Andamentos", cor: "bg-texto-suave" }, intimacao: { rotulo: "Intimações", cor: "bg-destaque" },
  prazo: { rotulo: "Prazos", cor: "bg-critico" }, documento: { rotulo: "Documentos", cor: "bg-sky-500" },
  atendimento: { rotulo: "Atendimentos", cor: "bg-emerald-500" }, nota: { rotulo: "Notas", cor: "bg-amber-500" }, evento: { rotulo: "Compromissos", cor: "bg-violet-500" },
};

export default function LinhaDoTempoPagina({ params, searchParams }: PageProps<"/processos/[id]/linha-do-tempo">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** Linha do tempo completa (backlog 158), com filtro por tipo. */
async function Conteudo({ params, searchParams }: { params: PageProps<"/processos/[id]/linha-do-tempo">["params"]; searchParams: PageProps<"/processos/[id]/linha-do-tempo">["searchParams"] }) {
  const { id } = await params;
  const sp = await searchParams;
  const tipos = typeof sp.tipos === "string" ? sp.tipos : "";
  let itens;
  try {
    itens = await api.linhaDoTempo(id, tipos);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <div>
        <Link href={`/processos/${id}`} className="text-sm text-destaque hover:underline">← Processo</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Linha do tempo</h1>
      </div>
      <nav aria-label="Filtrar por tipo" className="flex flex-wrap gap-2 text-sm">
        <Link href={`/processos/${id}/linha-do-tempo`} aria-current={!tipos ? "page" : undefined} className={`rounded-full border px-3 py-1 ${!tipos ? "border-destaque" : "border-borda"}`}>Tudo</Link>
        {Object.entries(TIPOS).map(([k, t]) => (
          <Link key={k} href={`/processos/${id}/linha-do-tempo?tipos=${k}`} aria-current={tipos === k ? "page" : undefined}
                className={`rounded-full border px-3 py-1 ${tipos === k ? "border-destaque" : "border-borda"}`}>{t.rotulo}</Link>
        ))}
      </nav>
      <Secao titulo="Acontecimentos" contagem={itens.length}>
        {itens.length === 0 ? <Vazio texto="Nada registrado." /> : (
          <ol className="relative mx-4 my-3 border-l border-borda">
            {itens.map((it, i) => (
              <li key={i} className="mb-3 ml-4">
                <span className={`absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full border-2 border-superficie ${TIPOS[it.tipo]?.cor ?? "bg-texto-suave"}`} />
                <p className="text-xs text-texto-suave">{dataBr(dataLocal(it.quando))} {hora(it.quando)} · {TIPOS[it.tipo]?.rotulo.replace(/s$/, "") ?? it.tipo}{it.destaque ? " · decisão" : ""}</p>
                <p className={`text-sm ${it.destaque ? "font-medium" : ""}`}>
                  {it.tipo === "intimacao" && it.ref ? <Link href={`/intimacoes/${it.ref}`} className="hover:underline">{it.titulo}</Link>
                    : it.tipo === "documento" && it.ref ? <a href={`/documentos/${it.ref}`} target="_blank" rel="noreferrer" className="hover:underline">{it.titulo}</a> : it.titulo}
                </p>
                {it.detalhe && <p className="whitespace-pre-wrap text-xs text-texto-suave">{it.detalhe}</p>}
              </li>
            ))}
          </ol>
        )}
      </Secao>
    </>
  );
}
