import type { Metadata } from "next";
import { Suspense } from "react";
import { BotaoImprimir } from "@/components/imprimir";
import { RodapeTimbre, Timbre } from "@/components/timbre";
import { api, ErroApi, type RelatorioProcessos, type ResumoCarteira } from "@/lib/api";
import { area, dataBr, dinheiro, documentoBr } from "@/lib/formato";

export const metadata: Metadata = { title: "Relatório de processos" };

const STATUS: Record<string, string> = { ativo: "Em andamento", suspenso: "Suspenso", arquivado: "Encerrado" };
const RISCO: Record<string, string> = { provavel: "provável", possivel: "possível", remoto: "remoto" };
const RESULTADO: Record<string, string> = {
  procedente: "procedente", parcialmente_procedente: "parcialmente procedente", improcedente: "improcedente", acordo: "acordo",
  extinto_sem_merito: "extinto sem mérito", desistencia: "desistência", outro: "outro",
};

export default function PaginaRelatorioProcessos({ searchParams }: PageProps<"/imprimir/processos">) {
  return (
    <div className="min-h-screen bg-white px-6 py-10 text-[#1b1b1a] print:p-0">
      <Suspense fallback={<p className="text-center text-sm">Preparando o relatório…</p>}>
        <Relatorio searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Relatorio({ searchParams }: { searchParams: PageProps<"/imprimir/processos">["searchParams"] }) {
  const sp = await searchParams;
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
  const filtro = { clienteId: um(sp.clienteId), status: um(sp.status), responsavelId: um(sp.responsavelId), de: um(sp.de), ate: um(sp.ate) };
  let r: RelatorioProcessos;
  try {
    r = await api.relatorioProcessos(filtro);
  } catch (erro) {
    if (erro instanceof ErroApi) return <p className="text-center text-sm text-[#c62828]">{erro.message}</p>;
    throw erro;
  }
  const grupos = new Map<string, RelatorioProcessos["linhas"]>();
  for (const l of r.linhas) grupos.set(l.cliente, [...(grupos.get(l.cliente) ?? []), l]);
  const planilha = `/planilhas/processos?${new URLSearchParams(Object.entries(filtro).filter((x): x is [string, string] => !!x[1]))}`;
  const situacao = filtro.status === "em_andamento" ? "em andamento" : filtro.status === "arquivado" ? "encerrados" : "todos";

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-6 flex flex-wrap items-center justify-end gap-3 print:hidden">
        <a href={planilha} className="rounded-md border border-[#ccc] px-3 py-1.5 text-sm">Baixar em Excel</a>
        <BotaoImprimir />
      </div>
      <Timbre onde="relatorio" />
      <header className="border-b border-[#d8d8d4] pb-4">
        <h1 className="mt-1 text-2xl font-semibold">Relatório de processos</h1>
        <p className="text-sm">
          {r.cliente ? <>Cliente: <strong>{r.cliente.nome}</strong>{r.cliente.documento ? ` · ${documentoBr(r.cliente.documento)}` : ""} · </> : "Todos os clientes · "}
          Processos {situacao} · {r.linhas.length} processo(s) · Emitido em {dataBr(r.hoje)}
        </p>
      </header>
      {r.resumo && r.linhas.length > 0 && <Resumo r={r.resumo} />}
      {r.linhas.length === 0 && <p className="mt-6 text-sm text-[#555]">Nenhum processo com esses filtros.</p>}
      {[...grupos.entries()].map(([cliente, linhas]) => (
        <section key={cliente} className="mt-6 break-inside-avoid-page">
          {!r.cliente && <h2 className="mb-2 border-b border-[#eee] pb-1 text-base font-semibold">{cliente} <span className="text-sm font-normal text-[#555]">· {linhas.length}</span></h2>}
          <ol className="flex flex-col gap-3">
            {linhas.map((l) => (
              <li key={`${cliente}-${l.id}`} className="break-inside-avoid rounded border border-[#e4e4e0] px-3 py-2 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-mono font-medium">{l.numero_cnj}</p>
                  <p className="text-xs text-[#555]">
                    {STATUS[l.status] ?? l.status}{l.resultado ? ` · ${RESULTADO[l.resultado] ?? l.resultado}` : ""}{l.encerrado_em ? ` em ${dataBr(l.encerrado_em)}` : ""}
                  </p>
                </div>
                <p>{[l.classe, l.area ? area(l.area) : null, l.fase].filter(Boolean).join(" · ") || "—"}</p>
                <p className="text-xs text-[#555]">
                  {l.parte_contraria ? `Parte contrária: ${l.parte_contraria} · ` : ""}
                  {[l.tribunal, l.orgao_julgador].filter(Boolean).join(" · ") || "Órgão não informado"}
                  {l.responsavel ? ` · Responsável: ${l.responsavel}` : ""}
                  {l.valor_causa ? ` · Valor da causa: ${dinheiro(l.valor_causa)}` : ""}
                </p>
                {(l.risco || l.valor_provisionado || l.chance_exito != null) && (
                  <p className="text-xs"><span className="text-[#555]">Risco:</span> {l.risco ? RISCO[l.risco] ?? l.risco : "não avaliado"}
                    {l.chance_exito != null ? ` · chance de êxito ${l.chance_exito}%` : ""}{Number(l.valor_provisionado) > 0 ? ` · provisão ${dinheiro(l.valor_provisionado)}` : ""}</p>
                )}
                {l.ultimo_andamento && (
                  <p className="mt-1 text-xs"><span className="text-[#555]">Último andamento ({dataBr(l.ultimo_andamento_em)}):</span> {l.ultimo_andamento}</p>
                )}
                {l.proximo_prazo && (
                  <p className="text-xs"><span className="text-[#555]">Próximo prazo:</span> {l.proximo_prazo} · vence {dataBr(l.proximo_prazo_em)}</p>
                )}
              </li>
            ))}
          </ol>
        </section>
      ))}
      <RodapeTimbre onde="relatorio" />
    </div>
  );
}

// Resumo da carteira (backlog 155): números para o cliente empresa antes da lista.
function Resumo({ r }: { r: ResumoCarteira }) {
  const caixa = "rounded border border-[#e4e4e0] px-3 py-2";
  return (
    <section className="mt-6 break-inside-avoid" aria-labelledby="resumo-carteira">
      <h2 id="resumo-carteira" className="mb-2 text-base font-semibold">Resumo da carteira</h2>
      <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <div className={caixa}><dt className="text-xs text-[#555]">Processos</dt><dd className="text-lg font-semibold">{r.total}</dd></div>
        <div className={caixa}><dt className="text-xs text-[#555]">Em andamento</dt><dd className="text-lg font-semibold">{r.emAndamento}</dd></div>
        <div className={caixa}><dt className="text-xs text-[#555]">Soma dos valores da causa</dt><dd className="text-lg font-semibold">{dinheiro(r.valorCausas)}</dd></div>
        <div className={caixa}><dt className="text-xs text-[#555]">Provisão (em andamento)</dt><dd className="text-lg font-semibold">{dinheiro(r.provisaoTotal)}</dd></div>
      </dl>
      {r.periodo && (
        <p className="mt-2 text-sm">De {dataBr(r.periodo.de)} a {dataBr(r.periodo.ate)}: {r.periodo.novos} processo(s) novo(s) e {r.periodo.encerrados} encerrado(s).</p>
      )}
      <div className="mt-3 grid gap-4 text-sm sm:grid-cols-3">
        <table className="w-full"><caption className="text-left text-xs font-semibold text-[#555]">Por risco</caption><tbody>
          {r.porRisco.map((x) => <tr key={x.risco ?? "-"}><td>{x.risco ? RISCO[x.risco] ?? x.risco : "não avaliado"}</td><td className="text-right">{x.processos}</td><td className="text-right">{dinheiro(x.provisao)}</td></tr>)}
        </tbody></table>
        <table className="w-full"><caption className="text-left text-xs font-semibold text-[#555]">Por área</caption><tbody>
          {r.porArea.map((x) => <tr key={x.nome ?? "-"}><td>{x.nome ? area(x.nome) : "sem área"}</td><td className="text-right">{x.processos}</td></tr>)}
        </tbody></table>
        <table className="w-full"><caption className="text-left text-xs font-semibold text-[#555]">Por tribunal</caption><tbody>
          {r.porTribunal.map((x) => <tr key={x.nome ?? "-"}><td>{x.nome ?? "não informado"}</td><td className="text-right">{x.processos}</td></tr>)}
        </tbody></table>
      </div>
    </section>
  );
}
