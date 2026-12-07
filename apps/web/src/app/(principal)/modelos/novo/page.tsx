import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { EditorModelo } from "@/components/editor-modelo";
import { Carregando, ErroCarga } from "@/components/estado";
import { api, ErroApi } from "@/lib/api";

export const metadata: Metadata = { title: "Novo modelo" };

export default function NovoModelo() {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div>
        <Link href="/modelos" className="text-sm text-destaque hover:underline">← Modelos</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Novo modelo</h1>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

async function Conteudo() {
  let campos, condicoes, blocos;
  try {
    [campos, condicoes, blocos] = await Promise.all([api.camposModelo(), api.condicoesModelo(), api.blocosModelo()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return <EditorModelo modelo={null} campos={campos} condicoes={condicoes} blocos={blocos} />;
}
