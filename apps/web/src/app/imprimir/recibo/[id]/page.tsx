import type { Metadata } from "next";
import { Suspense } from "react";
import { BotaoImprimir } from "@/components/imprimir";
import { api, ErroApi } from "@/lib/api";
import { dataLonga, dinheiro, documentoBr, formaPagamento } from "@/lib/formato";

export const metadata: Metadata = { title: "Recibo" };

export default function PaginaRecibo({ params }: PageProps<"/imprimir/recibo/[id]">) {
  return (
    <div className="min-h-screen bg-white px-6 py-10 text-[#1b1b1a] print:p-0">
      <Suspense fallback={<p className="text-center text-sm">Preparando o recibo…</p>}>
        <Recibo params={params} />
      </Suspense>
    </div>
  );
}

async function Recibo({ params }: { params: PageProps<"/imprimir/recibo/[id]">["params"] }) {
  const { id } = await params;
  let r;
  try {
    r = await api.recibo(id);
  } catch (erro) {
    if (erro instanceof ErroApi) return <p className="text-center text-sm text-[#c62828]">{erro.message}</p>;
    throw erro;
  }
  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-6 flex justify-end"><BotaoImprimir /></div>
      <article className="rounded-lg border border-[#d8d8d4] p-10 print:border-0 print:p-0">
        <header className="flex items-start justify-between gap-6 border-b border-[#d8d8d4] pb-5">
          <div>
            <p className="text-lg font-semibold">{r.escritorio}</p>
            {r.escritorio_cnpj && <p className="text-sm text-[#555]">CNPJ {documentoBr(r.escritorio_cnpj)}</p>}
          </div>
          <div className="text-right">
            <p className="text-2xl font-bold tracking-wide">RECIBO</p>
            <p className="font-mono text-lg">{dinheiro(r.valor_pago)}</p>
          </div>
        </header>
        <p className="mt-8 text-[15px] leading-8">
          Recebemos de <strong>{r.pagador ?? "—"}</strong>
          {r.pagador_documento && <>, {r.pagador_documento.length === 14 ? "CNPJ" : "CPF"} {documentoBr(r.pagador_documento)}</>},
          a importância de <strong>{dinheiro(r.valor_pago)}</strong> ({r.valor_extenso}), referente a <strong>{r.descricao}</strong>
          {r.numero_cnj && <>, processo nº <span className="font-mono">{r.numero_cnj}</span></>}
          {r.forma_pagamento && <>, pago via {formaPagamento(r.forma_pagamento)}</>}.
        </p>
        <p className="mt-6 text-[15px]">Para clareza, firmamos o presente.</p>
        <p className="mt-10 text-[15px] first-letter:uppercase">{dataLonga(r.pago_em)} de {r.pago_em.slice(0, 4)}.</p>
        <div className="mt-20 w-72 border-t border-[#1b1b1a] pt-2 text-sm">
          <p>{r.escritorio}</p>
          {r.emitido_por && <p className="text-[#555]">{r.emitido_por}</p>}
        </div>
      </article>
    </div>
  );
}
