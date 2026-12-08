import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { EditorModelo } from "@/components/editor-modelo";
import { Carregando, ErroCarga } from "@/components/estado";
import { api, ErroApi, type BlocoModelo, type GrupoCampos, type Modelo, type ProcessoResumo } from "@/lib/api";

export const metadata: Metadata = { title: "Editar modelo" };

export default function EditarModelo({ params }: PageProps<"/modelos/[id]">) {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ params }: { params: PageProps<"/modelos/[id]">["params"] }) {
  const { id } = await params;
  let modelo: Modelo, campos: GrupoCampos[], condicoes: [string, string][], processos: ProcessoResumo[], blocos: BlocoModelo[];
  try {
    [modelo, campos, condicoes, processos, blocos] = await Promise.all([
      api.modelo(id), api.camposModelo(), api.condicoesModelo(), api.processos().catch(() => []), api.blocosModelo().catch(() => []),
    ]);
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 404) notFound();
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
      <>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <Link href="/modelos" className="text-sm text-destaque hover:underline">← Modelos</Link>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{modelo.nome}</h1>
          </div>
          <Link href={`/modelos/gerar?modeloId=${modelo.id}`} className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Usar este modelo</Link>
        </div>
        {modelo.padrao
          ? <p className="text-sm text-texto-suave">Modelo padrão: duplique na lista de modelos para editar.</p>
          : <EditorModelo modelo={modelo} campos={campos} condicoes={condicoes} blocos={blocos}
              exemplos={processos.slice(0, 50).map((p) => ({ id: p.id, rotulo: `${p.numero_cnj}${p.clientes ? ` · ${p.clientes}` : ""}` }))} />}
      </>
  );
}
