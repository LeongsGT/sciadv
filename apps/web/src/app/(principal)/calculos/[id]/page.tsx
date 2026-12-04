import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando, ErroCarga } from "@/components/estado";
import { BotaoImprimir } from "@/components/imprimir";
import { api, ErroApi } from "@/lib/api";
import { dataBr, dataLocal } from "@/lib/formato";
import { TabelaCalculo } from "../_resultado";

export const metadata: Metadata = { title: "Cálculo" };

export default function CalculoPagina({ params }: PageProps<"/calculos/[id]">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ params }: { params: PageProps<"/calculos/[id]">["params"] }) {
  const { id } = await params;
  let c;
  try {
    c = await api.calculo(id);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <article className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link href={c.processo_id ? `/calculos?processoId=${c.processo_id}` : "/calculos"} className="text-sm text-destaque hover:underline">← Cálculos</Link>
        <BotaoImprimir />
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">{c.titulo}</h1>
      <p className="text-sm text-texto-suave">{c.numero_cnj ? `Processo ${c.numero_cnj} · ` : ""}feito por {c.criado_por_nome} em {dataBr(dataLocal(c.criado_em))}</p>
      <TabelaCalculo r={c.resultado} />
    </article>
  );
}
