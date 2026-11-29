import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { ImportarPlanilha, ImportarPorOab } from "@/components/importar";
import { api, ErroApi } from "@/lib/api";

export const metadata: Metadata = { title: "Importar processos" };

export default function Importar({ searchParams }: PageProps<"/processos/importar">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <Link href="/processos" className="text-sm text-texto-suave hover:underline">← Processos</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Importar processos</h1>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/processos/importar">["searchParams"] }) {
  const { oab } = await searchParams;
  let oabs, usuarios;
  try {
    [oabs, usuarios] = await Promise.all([api.oabs(), api.usuarios()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const eu = usuarios.find((u) => u.eu)!;
  return (
    <>
      <Secao titulo="Pela OAB (publicações no DJEN)">
        <div className="px-4 py-3">
          <ImportarPorOab oabs={oabs} usuarios={usuarios.map((u) => ({ id: u.id, nome: u.nome }))} euId={eu.id}
                          oabInicial={typeof oab === "string" ? oab : undefined} />
        </div>
      </Secao>
      <Secao titulo="De uma planilha">
        <div className="px-4 py-3"><ImportarPlanilha /></div>
      </Secao>
    </>
  );
}
