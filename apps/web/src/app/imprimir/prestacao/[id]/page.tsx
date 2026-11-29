import type { Metadata } from "next";
import { Suspense } from "react";
import { BotaoImprimir } from "@/components/imprimir";
import { api, ErroApi } from "@/lib/api";
import { categoriaFinanceira, dataBr, dinheiro, documentoBr, hojeLocal, situacaoLancamento } from "@/lib/formato";

export const metadata: Metadata = { title: "Prestação de contas" };

export default function PaginaPrestacao({ params, searchParams }: PageProps<"/imprimir/prestacao/[id]">) {
  return (
    <div className="min-h-screen bg-white px-6 py-10 text-[#1b1b1a] print:p-0">
      <Suspense fallback={<p className="text-center text-sm">Preparando a prestação de contas…</p>}>
        <Prestacao params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Prestacao({ params, searchParams }: { params: PageProps<"/imprimir/prestacao/[id]">["params"]; searchParams: PageProps<"/imprimir/prestacao/[id]">["searchParams"] }) {
  const { id } = await params;
  const sp = await searchParams;
  const de = typeof sp.de === "string" && sp.de ? sp.de : undefined;
  const ate = typeof sp.ate === "string" && sp.ate ? sp.ate : undefined;
  let p;
  try {
    p = await api.prestacao(id, de, ate);
  } catch (erro) {
    if (erro instanceof ErroApi) return <p className="text-center text-sm text-[#c62828]">{erro.message}</p>;
    throw erro;
  }
  return (
    <div className="mx-auto max-w-4xl">
      <form className="mb-6 flex flex-wrap items-end justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-end gap-2 text-sm">
          <label className="flex flex-col">De <input type="date" name="de" defaultValue={de} className="rounded border border-[#ccc] px-2 py-1" /></label>
          <label className="flex flex-col">Até <input type="date" name="ate" defaultValue={ate} className="rounded border border-[#ccc] px-2 py-1" /></label>
          <button className="rounded-md border border-[#ccc] px-3 py-1.5">Filtrar período</button>
        </div>
        <BotaoImprimir />
      </form>
      <header className="border-b border-[#d8d8d4] pb-4">
        <p className="text-sm text-[#555]">{p.pessoa.escritorio}{p.pessoa.escritorio_cnpj ? ` · CNPJ ${documentoBr(p.pessoa.escritorio_cnpj)}` : ""}</p>
        <h1 className="mt-1 text-2xl font-semibold">Prestação de contas</h1>
        <p className="text-sm">
          Cliente: <strong>{p.pessoa.nome}</strong>{p.pessoa.documento ? ` · ${documentoBr(p.pessoa.documento)}` : ""}
          {" · "}Período: {de ? dataBr(de) : "início"} a {ate ? dataBr(ate) : "hoje"} · Emitido em {dataBr(hojeLocal())}
        </p>
      </header>
      <table className="mt-5 w-full text-sm">
        <thead>
          <tr className="border-b border-[#d8d8d4] text-left text-xs text-[#555]">
            <th className="py-2 font-normal">Data</th><th className="py-2 font-normal">Descrição</th><th className="py-2 font-normal">Situação</th>
            <th className="py-2 text-right font-normal">Valor</th>
          </tr>
        </thead>
        <tbody>
          {p.itens.map((l) => (
            <tr key={l.id} className="border-b border-[#eee] align-top">
              <td className="py-1.5 pr-3 whitespace-nowrap">{dataBr(l.pago_em ?? l.vencimento)}</td>
              <td className="py-1.5 pr-3">
                {l.natureza === "despesa" ? "Despesa paga pelo escritório: " : ""}{l.descricao}
                <span className="block text-xs text-[#777]">{categoriaFinanceira(l.categoria)}{l.numero_cnj ? ` · processo ${l.numero_cnj}` : ""}</span>
              </td>
              <td className="py-1.5 pr-3">{l.natureza === "despesa"
                ? (l.reembolsavel ? (p.itens.some((x) => x.reembolso_de_id === l.id && x.situacao === "pago") ? "reembolsada" : "a reembolsar") : "—")
                : situacaoLancamento(l.situacao)}</td>
              <td className="py-1.5 text-right font-mono whitespace-nowrap">{dinheiro(l.situacao === "pago" ? l.valor_pago : l.valor)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="ml-auto mt-6 grid max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm">
        <dt>Despesas pagas pelo escritório a reembolsar</dt><dd className="text-right font-mono">{dinheiro(p.totais.despesasCobradas)}</dd>
        <dt>Total cobrado do cliente</dt><dd className="text-right font-mono">{dinheiro(p.totais.cobradoCliente)}</dd>
        <dt>Pago pelo cliente</dt><dd className="text-right font-mono">{dinheiro(p.totais.pagoCliente)}</dd>
        <dt className="font-semibold">Saldo em aberto</dt><dd className="text-right font-mono font-semibold">{dinheiro(p.totais.emAberto)}</dd>
      </dl>
    </div>
  );
}
