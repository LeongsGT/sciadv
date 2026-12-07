import type { Metadata } from "next";
import { Suspense } from "react";
import { BotaoImprimir } from "@/components/imprimir";
import { RodapeTimbre, Timbre } from "@/components/timbre";
import { api, type Contingencias, ErroApi } from "@/lib/api";
import { dataBr, dinheiro, documentoBr } from "@/lib/formato";

export const metadata: Metadata = { title: "Contingências" };

const RISCO: Record<string, string> = { provavel: "Provável", possivel: "Possível", remoto: "Remota" };

export default function PaginaContingencias({ searchParams }: PageProps<"/imprimir/contingencias">) {
  return (
    <div className="min-h-screen bg-white px-6 py-10 text-[#1b1b1a] print:p-0">
      <Suspense fallback={<p className="text-center text-sm">Preparando o relatório…</p>}>
        <Relatorio searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function Quadro({ titulo, s, linhas }: { titulo: string; s: Contingencias["passivo"]; linhas: [keyof Contingencias["passivo"], string, string][] }) {
  return (
    <table className="mt-2 w-full border-collapse text-sm">
      <caption className="text-left font-semibold">{titulo}</caption>
      <thead><tr className="border-b border-[#ccc] text-left text-xs text-[#555]"><th className="py-1 font-normal">Classificação</th><th className="py-1 font-normal">Tratamento (CPC 25)</th><th className="py-1 text-right font-normal">Processos</th><th className="py-1 text-right font-normal">Valor</th></tr></thead>
      <tbody>
        {linhas.map(([k, rotulo, tratamento]) => (
          <tr key={k} className="border-b border-[#eee]"><td className="py-1">{rotulo}</td><td className="py-1">{tratamento}</td><td className="py-1 text-right">{s[k].processos}</td><td className="py-1 text-right font-mono">{dinheiro(s[k].valor)}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

/** Contingências do cliente empresa para o balanço (backlog 264). */
async function Relatorio({ searchParams }: { searchParams: PageProps<"/imprimir/contingencias">["searchParams"] }) {
  const sp = await searchParams;
  const clienteId = typeof sp.clienteId === "string" ? sp.clienteId : "";
  let c: Contingencias;
  try {
    c = await api.contingencias(clienteId);
  } catch (erro) {
    if (erro instanceof ErroApi) return <p className="text-center text-sm text-[#c62828]">{erro.message}</p>;
    throw erro;
  }
  return (
    <main className="mx-auto max-w-4xl">
      <div className="mb-4 flex items-start justify-between gap-4 print:hidden"><p className="text-sm text-[#555]">Confira os valores antes de enviar ao contador do cliente.</p><BotaoImprimir /></div>
      <Timbre onde="relatorio" />
      <h1 className="text-xl font-semibold">Contingências judiciais de {c.cliente.nome}</h1>
      <p className="text-sm text-[#555]">{c.cliente.documento ? `${c.cliente.tipo === "juridica" ? "CNPJ" : "CPF"} ${documentoBr(c.cliente.documento)} · ` : ""}posição em {dataBr(c.hoje)}</p>
      <Quadro titulo="Passivo contingente (a empresa é ré)" s={c.passivo} linhas={[
        ["provavel", "Perda provável", "Provisionar no balanço"], ["possivel", "Perda possível", "Divulgar em nota explicativa"],
        ["remoto", "Perda remota", "Não divulgar"], ["semAvaliacao", "Sem avaliação", "Avaliar o risco"]]} />
      <Quadro titulo="Ativo contingente (a empresa é autora)" s={c.ativo} linhas={[
        ["provavel", "Ganho provável", "Divulgar em nota explicativa"], ["possivel", "Ganho possível", "Não divulgar"],
        ["remoto", "Ganho remoto", "Não divulgar"], ["semAvaliacao", "Sem avaliação", "Avaliar o risco"]]} />
      <h2 className="mt-6 font-semibold">Processos</h2>
      <table className="mt-1 w-full border-collapse text-xs">
        <thead><tr className="border-b border-[#ccc] text-left text-[#555]"><th className="py-1 font-normal">Processo</th><th className="py-1 font-normal">Parte contrária</th><th className="py-1 font-normal">Tipo</th><th className="py-1 font-normal">Risco</th><th className="py-1 font-normal">Tratamento</th><th className="py-1 text-right font-normal">Valor</th></tr></thead>
        <tbody>
          {c.itens.map((i) => (
            <tr key={i.numero_cnj} className="border-b border-[#eee] align-top">
              <td className="py-1 font-mono">{i.numero_cnj}<br /><span className="font-sans text-[#555]">{[i.classe, i.vara].filter(Boolean).join(" · ")}</span></td>
              <td className="py-1">{i.parte_contraria ?? "—"}</td>
              <td className="py-1">{i.tipo === "passivo" ? "Passivo" : "Ativo"}</td>
              <td className="py-1">{i.risco ? RISCO[i.risco] : "—"}</td>
              <td className="py-1">{i.tratamento}</td>
              <td className="py-1 text-right font-mono">{dinheiro(i.valor)}{i.estimado ? "*" : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-[#555]">* Sem provisão informada pelo advogado: usado o valor da causa, como estimativa. Classificação pelo CPC 25 (NBC TG 25), feita pelo advogado responsável em cada processo.</p>
      <RodapeTimbre onde="relatorio" />
    </main>
  );
}
