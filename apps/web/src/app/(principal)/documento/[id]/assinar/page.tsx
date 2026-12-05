import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AssinaturaNaTela } from "@/components/assinatura-tela";
import { Carregando, ErroCarga } from "@/components/estado";
import { api, ErroApi } from "@/lib/api";

export const metadata: Metadata = { title: "Assinatura na tela" };

export default function Assinar({ params }: PageProps<"/documento/[id]/assinar">) {
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

/** Assinatura do cliente presente, na tela do celular ou do tablet (backlog 296). */
async function Conteudo({ params }: { params: PageProps<"/documento/[id]/assinar">["params"] }) {
  const { id } = await params;
  let d;
  try {
    d = await api.fichaDocumento(id);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <div>
        <Link href={`/documento/${id}`} className="text-sm text-destaque hover:underline">← {d.nome_arquivo}</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Assinatura na tela</h1>
        <p className="text-sm text-texto-suave">
          Mostre o documento ao cliente (<a href={`/documentos/${id}`} target="_blank" rel="noreferrer" className="text-destaque underline">abrir</a>) e passe o aparelho para ele assinar.
          Sai um PDF novo com uma página de assinatura (nome, CPF, data e hora, hash do original). Assinatura eletrônica simples: para o que exige certificado, use a assinatura digital.
        </p>
      </div>
      <AssinaturaNaTela documentoId={id} nomeCliente={d.pessoa ?? ""} />
    </>
  );
}
