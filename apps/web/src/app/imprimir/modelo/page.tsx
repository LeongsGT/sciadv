import type { Metadata } from "next";
import { Suspense } from "react";
import { BotaoImprimir } from "@/components/imprimir";
import { RodapeTimbre, Timbre } from "@/components/timbre";
import { TextoModelo } from "@/components/texto-modelo";
import { api, ErroApi, type ModeloGerado } from "@/lib/api";

export const metadata: Metadata = { title: "Documento" };

export default function ImprimirModelo({ searchParams }: PageProps<"/imprimir/modelo">) {
  return (
    <div className="min-h-screen bg-white px-6 py-10 text-[#1b1b1a] print:p-0">
      <Suspense fallback={<p className="text-center text-sm">Preparando o documento…</p>}>
        <Documento searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Documento({ searchParams }: { searchParams: PageProps<"/imprimir/modelo">["searchParams"] }) {
  const sp = await searchParams;
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
  const modeloId = um(sp.modeloId);
  if (!modeloId) return <p className="text-center text-sm">Escolha um modelo.</p>;
  let g: ModeloGerado;
  try {
    g = await api.gerarModelo(modeloId, { pessoaId: um(sp.pessoaId), processoId: um(sp.processoId) });
  } catch (erro) {
    if (erro instanceof ErroApi) return <p className="text-center text-sm text-[#c62828]">{erro.message}</p>;
    throw erro;
  }
  return (
      <div className="mx-auto max-w-[21cm]">
        <div className="mb-6 flex justify-end print:hidden"><BotaoImprimir /></div>
        <Timbre onde="impressao" />
        <TextoModelo texto={g.texto} className="print:[&_mark]:bg-transparent" />
        <RodapeTimbre onde="impressao" />
      </div>
  );
}
