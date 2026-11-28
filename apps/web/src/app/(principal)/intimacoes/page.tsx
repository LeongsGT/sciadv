import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { api, ErroApi, type IntimacaoResumo } from "@/lib/api";
import { acaoTriagem, dataBr } from "@/lib/formato";

export const metadata: Metadata = { title: "Intimações" };

export default function Intimacoes({ searchParams }: PageProps<"/intimacoes">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Caixa searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Caixa({ searchParams }: { searchParams: PageProps<"/intimacoes">["searchParams"] }) {
  const { caixa } = await searchParams;
  const triadas = caixa === "triadas";
  let itens: IntimacaoResumo[];
  try {
    itens = await api.intimacoes(triadas ? "triadas" : "pendentes");
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Intimações</h1>
        <div className="flex overflow-hidden rounded-md border border-borda text-sm">
          <Link href="/intimacoes" className={`px-3 py-1.5 ${!triadas ? "bg-destaque text-superficie" : "bg-superficie hover:bg-fundo"}`}>Para triar</Link>
          <Link href="/intimacoes?caixa=triadas" className={`px-3 py-1.5 ${triadas ? "bg-destaque text-superficie" : "bg-superficie hover:bg-fundo"}`}>Triadas</Link>
        </div>
      </div>
      {!triadas && <p className="text-sm text-texto-suave">Abra cada intimação para criar o prazo, vincular ao processo ou arquivar como ciência. A meta é zerar a caixa todo dia.</p>}

      <div className="overflow-hidden rounded-lg border border-borda bg-superficie">
        {itens.length === 0 ? (
          <Vazio texto={triadas ? "Nenhuma intimação triada ainda." : "Caixa zerada. Nenhuma intimação para triar."} />
        ) : (
          <ul className="divide-y divide-borda">
            {itens.map((i) => (
              <li key={i.id}>
                <Link href={`/intimacoes/${i.id}`} className="block px-4 py-3 hover:bg-fundo">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-texto-suave">
                    <span>{dataBr(i.data_disponibilizacao)}</span>
                    {i.numero_cnj && <span className="font-mono">{i.numero_cnj}</span>}
                    {i.status === "verificar" && <span className="rounded bg-atencao-fundo px-1.5 py-0.5 text-atencao">verificar: possível homônimo</span>}
                    {!i.processo_id && i.status !== "verificar" && !triadas && <span className="rounded bg-atencao-fundo px-1.5 py-0.5 text-atencao">fora da carteira</span>}
                    {triadas && <span>{acaoTriagem(i.acao)} · {i.triada_por}</span>}
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm">{i.resumo}</p>
                  {i.orgao && <p className="mt-0.5 text-xs text-texto-suave">{i.orgao}</p>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
