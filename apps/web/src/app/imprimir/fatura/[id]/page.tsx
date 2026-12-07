import type { Metadata } from "next";
import { Suspense } from "react";
import { BotaoImprimir } from "@/components/imprimir";
import { RodapeTimbre, Timbre } from "@/components/timbre";
import { api, ErroApi, type FaturaHoras } from "@/lib/api";
import { dataBr, dinheiro, documentoBr } from "@/lib/formato";

export const metadata: Metadata = { title: "Fatura de horas" };

const horas = (min: number) => `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;

export default function PaginaFatura({ params }: PageProps<"/imprimir/fatura/[id]">) {
  return (
    <div className="min-h-screen bg-white px-6 py-10 text-[#1b1b1a] print:p-0">
      <Suspense fallback={<p className="text-center text-sm">Preparando a fatura…</p>}>
        <Fatura params={params} />
      </Suspense>
    </div>
  );
}

async function Fatura({ params }: { params: PageProps<"/imprimir/fatura/[id]">["params"] }) {
  const { id } = await params;
  let f: FaturaHoras;
  try {
    f = await api.fatura(id);
  } catch (erro) {
    if (erro instanceof ErroApi) return <p className="text-center text-sm text-[#c62828]">{erro.message}</p>;
    throw erro;
  }
  const minutos = f.itens.reduce((s, i) => s + i.minutos, 0);
  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 flex justify-end print:hidden"><BotaoImprimir /></div>
      <Timbre onde="impressao" subtitulo={`Fatura · vencimento ${dataBr(f.vencimento)}`} />
      <header className="border-b border-[#d8d8d4] pb-4">
        <h1 className="mt-1 text-2xl font-semibold">Fatura de honorários por hora</h1>
        <p className="text-sm">
          Cliente: <strong>{f.cliente}</strong>{f.documento ? ` · ${documentoBr(f.documento)}` : ""} · {f.descricao} · vencimento {dataBr(f.vencimento)}
          {f.pago_em ? ` · paga em ${dataBr(f.pago_em)}` : ""}{f.cancelado_em ? " · CANCELADA" : ""}
        </p>
      </header>
      <table className="mt-6 w-full text-sm">
        <thead>
          <tr className="border-b border-[#d8d8d4] text-left text-xs text-[#555]">
            <th scope="col" className="py-1">Data</th><th scope="col" className="py-1">Quem</th><th scope="col" className="py-1">Atividade</th>
            <th scope="col" className="py-1 text-right">Tempo</th><th scope="col" className="py-1 text-right">R$/h</th><th scope="col" className="py-1 text-right">Valor</th>
          </tr>
        </thead>
        <tbody>
          {f.itens.map((i, n) => (
            <tr key={n} className="border-b border-[#eee] align-top">
              <td className="py-1 pr-2">{dataBr(i.data)}</td><td className="py-1 pr-2">{i.usuario}</td>
              <td className="py-1 pr-2">{i.descricao ?? "—"}{i.numero_cnj ? <span className="block text-xs text-[#555]">{i.numero_cnj}</span> : null}</td>
              <td className="py-1 text-right font-mono">{horas(i.minutos)}</td><td className="py-1 text-right font-mono">{dinheiro(i.valor_hora)}</td>
              <td className="py-1 text-right font-mono">{dinheiro(i.valor)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold"><td colSpan={3} className="py-2">Total</td><td className="py-2 text-right font-mono">{horas(minutos)}</td><td /><td className="py-2 text-right font-mono">{dinheiro(f.valor)}</td></tr>
        </tfoot>
      </table>
      <RodapeTimbre onde="impressao" />
    </div>
  );
}
