import type { Metadata } from "next";
import { Suspense } from "react";
import { api, ErroApi, type ProcessoResumo } from "@/lib/api";
import { dataCurta } from "@/lib/formato";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";

export const metadata: Metadata = { title: "Processos" };

export default function Processos({ searchParams }: PageProps<"/processos">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">Processos</h1>
      <Suspense fallback={<Carregando />}>
        <Lista searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Lista({ searchParams }: { searchParams: PageProps<"/processos">["searchParams"] }) {
  const { busca } = await searchParams;
  const termo = typeof busca === "string" ? busca : undefined;

  let processos: ProcessoResumo[];
  try {
    processos = await api.processos(termo);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Erro inesperado."} />;
  }

  return (
    <>
      <form className="flex gap-2" role="search">
        <label htmlFor="busca" className="sr-only">
          Buscar por número CNJ, classe ou parte
        </label>
        <input
          id="busca"
          name="busca"
          defaultValue={termo}
          placeholder="Número CNJ, classe ou nome da parte"
          className="min-w-0 flex-1 rounded-md border border-borda bg-superficie px-3 py-2 text-sm outline-none focus:border-destaque"
        />
        <button className="rounded-md bg-destaque px-4 py-2 text-sm font-medium text-superficie">Buscar</button>
      </form>

      <div className="overflow-hidden rounded-lg border border-borda bg-superficie">
        {processos.length === 0 ? (
          <Vazio texto={termo ? `Nenhum processo encontrado para "${termo}".` : "Nenhum processo cadastrado."} />
        ) : (
          <ul className="divide-y divide-borda">
            {processos.map((p) => (
              <li key={p.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-mono text-sm">{p.numero_cnj}</p>
                  <p className="truncate text-xs text-texto-suave">
                    {[p.tribunal, p.classe, p.fase, p.responsavel].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <p className="shrink-0 text-xs text-texto-suave">
                  {p.prazos_abertos > 0 && p.proximo_vencimento
                    ? `${p.prazos_abertos} prazo${p.prazos_abertos > 1 ? "s" : ""} · próximo ${dataCurta(p.proximo_vencimento)}`
                    : "sem prazos abertos"}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
