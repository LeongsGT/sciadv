import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormContrato, FormLancamento, ListaLancamentos } from "@/components/financeiro";
import { ListaContratos } from "@/components/contratos";
import { api, type ContratoHonorarios, ErroApi, type Lancamento, type ResumoFinanceiro } from "@/lib/api";
import { categoriaFinanceira, dataBr, dinheiro } from "@/lib/formato";

export const metadata: Metadata = { title: "Financeiro" };

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const ABAS = [
  { id: "receber", rotulo: "A receber" },
  { id: "pagar", rotulo: "A pagar" },
  { id: "pagos", rotulo: "Recebidos e pagos" },
  { id: "contratos", rotulo: "Contratos de honorários" },
] as const;

const mudarMes = (mes: string, delta: number) => {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(a, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

export default function Financeiro({ searchParams }: PageProps<"/financeiro">) {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <Suspense fallback={<Carregando texto="Abrindo o financeiro…" />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function Cartao({ titulo, valor, detalhe, tom = "" }: { titulo: string; valor: string; detalhe?: React.ReactNode; tom?: string }) {
  return (
    <div className="rounded-lg border border-borda bg-superficie px-4 py-3">
      <p className="text-xs text-texto-suave">{titulo}</p>
      <p className={`mt-1 whitespace-nowrap font-mono text-lg font-semibold ${tom}`}>{valor}</p>
      {detalhe && <p className="mt-0.5 text-xs text-texto-suave">{detalhe}</p>}
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/financeiro">["searchParams"] }) {
  const sp = await searchParams;
  const mesPedido = typeof sp.mes === "string" && /^\d{4}-\d{2}$/.test(sp.mes) ? sp.mes : undefined;
  const aba = ABAS.some((a) => a.id === sp.aba) ? (sp.aba as (typeof ABAS)[number]["id"]) : "receber";

  let r: ResumoFinanceiro;
  let clientes: { id: string; nome: string }[], processos: { id: string; nome: string }[];
  try {
    const [resumo, cl, pr] = await Promise.all([api.resumoFinanceiro(mesPedido), api.clientes(), api.processos()]);
    r = resumo;
    clientes = cl.map((c) => ({ id: c.id, nome: c.nome }));
    processos = pr.map((p) => ({ id: p.id, nome: `${p.numero_cnj}${p.clientes ? ` · ${p.clientes}` : ""}` }));
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 403) return <ErroCarga mensagem="O financeiro é restrito a sócios e coordenação." />;
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const mes = r.periodo.de.slice(0, 7);
  const [ano, m] = mes.split("-").map(Number) as [number, number];
  const hoje = r.periodo.hoje;
  const link = (extra: Record<string, string>) => `/financeiro?${new URLSearchParams({ mes, aba, ...extra })}`;

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">Financeiro</h1>
          <div className="ml-2 flex items-center rounded-md border border-borda bg-superficie">
            <Link href={link({ mes: mudarMes(mes, -1) })} aria-label="Mês anterior" className="px-2.5 py-1.5 hover:bg-fundo">‹</Link>
            <span className="min-w-36 text-center text-sm font-medium first-letter:uppercase">{MESES[m - 1]} de {ano}</span>
            <Link href={link({ mes: mudarMes(mes, 1) })} aria-label="Próximo mês" className="px-2.5 py-1.5 hover:bg-fundo">›</Link>
          </div>
        </div>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        <Cartao titulo="Recebido no mês" valor={dinheiro(r.receitas.realizado)} tom="text-ok" detalhe={`previsto ${dinheiro(r.receitas.previsto)}`} />
        <Cartao titulo="Pago no mês" valor={dinheiro(r.despesas.realizado)} tom="text-critico" detalhe={`previsto ${dinheiro(r.despesas.previsto)}`} />
        <Cartao titulo="Saldo do mês" valor={dinheiro(r.saldo)} tom={r.saldo >= 0 ? "text-ok" : "text-critico"} detalhe="recebido − pago" />
        <Cartao titulo="Em atraso a receber" valor={dinheiro(r.atrasado.receber.total)} tom={Number(r.atrasado.receber.total) ? "text-critico" : ""}
                detalhe={`${r.atrasado.receber.quantidade} lançamento(s)`} />
        <Cartao titulo="Em atraso a pagar" valor={dinheiro(r.atrasado.pagar.total)} tom={Number(r.atrasado.pagar.total) ? "text-atencao" : ""}
                detalhe={`${r.atrasado.pagar.quantidade} lançamento(s)`} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Secao titulo={`Por categoria em ${MESES[m - 1]}`}>
          {r.categorias.length === 0 ? <Vazio texto="Nada lançado neste mês." /> : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-texto-suave">
                  <th className="px-4 py-2 font-normal">Categoria</th>
                  <th className="px-4 py-2 text-right font-normal">Previsto</th>
                  <th className="px-4 py-2 text-right font-normal">Realizado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borda">
                {r.categorias.map((c) => (
                  <tr key={`${c.natureza}-${c.categoria}`}>
                    <td className="px-4 py-1.5">
                      <span className={c.natureza === "receita" ? "text-ok" : "text-critico"}>{c.natureza === "receita" ? "+" : "−"}</span> {categoriaFinanceira(c.categoria)}
                    </td>
                    <td className="px-4 py-1.5 text-right font-mono">{dinheiro(c.previsto)}</td>
                    <td className="px-4 py-1.5 text-right font-mono">{dinheiro(c.realizado)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Secao>
        <Secao titulo="Clientes com pagamento em atraso" contagem={r.devedores.length}>
          {r.devedores.length === 0 ? <Vazio texto="Ninguém em atraso." /> : (
            <ul className="divide-y divide-borda">
              {r.devedores.map((d) => (
                <li key={d.pessoa_id}>
                  <Link href={`/clientes/${d.pessoa_id}`} className="flex items-center justify-between gap-3 px-4 py-2 hover:bg-fundo">
                    <span className="min-w-0 truncate text-sm">{d.nome}<span className="text-xs text-texto-suave"> · {d.quantidade} parcela(s), desde {dataBr(d.mais_antigo)}</span></span>
                    <span className="shrink-0 font-mono text-sm text-critico">{dinheiro(d.total)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Secao>
      </div>

      {r.proximos.length > 0 && (
        <Secao titulo="Vencem nos próximos 15 dias" contagem={r.proximos.length}>
          <ListaLancamentos lancamentos={r.proximos} hoje={hoje} />
        </Secao>
      )}

      <nav className="flex flex-wrap gap-1 border-b border-borda" aria-label="Seções do financeiro">
        {ABAS.map((a) => (
          <Link key={a.id} href={`/financeiro?${new URLSearchParams({ mes, aba: a.id })}`} aria-current={aba === a.id ? "page" : undefined}
                className={`-mb-px border-b-2 px-3 py-2 text-sm ${aba === a.id ? "border-destaque font-medium" : "border-transparent text-texto-suave hover:text-texto"}`}>
            {a.rotulo}
          </Link>
        ))}
      </nav>

      <Suspense fallback={<Carregando />}>
        {aba === "contratos"
          ? <Contratos clientes={clientes} processos={processos} hoje={hoje} />
          : <Lancamentos aba={aba} mes={mes} clientes={clientes} processos={processos} hoje={hoje} />}
      </Suspense>
    </>
  );
}

async function Lancamentos({ aba, mes, clientes, processos, hoje }: {
  aba: "receber" | "pagar" | "pagos"; mes: string; clientes: { id: string; nome: string }[]; processos: { id: string; nome: string }[]; hoje: string;
}) {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  const fim = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
  let lista: Lancamento[];
  try {
    lista = aba === "pagos"
      ? await api.lancamentos({ situacao: "pago", de: `${mes}-01`, ate: fim })
      : await api.lancamentos({ natureza: aba === "receber" ? "receita" : "despesa", situacao: "pendente" });
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  if (aba !== "pagos") lista.sort((x, y) => x.vencimento.localeCompare(y.vencimento));
  const total = lista.reduce((s, l) => s + Number(aba === "pagos" ? l.valor_pago : l.valor) * (l.natureza === "despesa" ? -1 : 1), 0);
  return (
    <Secao titulo={aba === "receber" ? "Contas a receber em aberto" : aba === "pagar" ? "Contas a pagar em aberto" : `Recebidos e pagos no mês`}
           contagem={lista.length}>
      {aba !== "pagos" && (
        <details className="border-b border-borda px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium text-destaque">+ {aba === "receber" ? "Nova receita" : "Nova despesa"}</summary>
          <div className="mt-3">
            <FormLancamento natureza={aba === "receber" ? "receita" : "despesa"} clientes={clientes} processos={processos} hoje={hoje} />
          </div>
        </details>
      )}
      <ListaLancamentos lancamentos={lista} hoje={hoje} />
      {lista.length > 0 && (
        <p className="border-t border-borda px-4 py-2 text-right text-sm">
          Total: <span className="font-mono font-semibold">{dinheiro(Math.abs(total))}</span>
          {aba === "pagos" && <span className="text-texto-suave"> ({total >= 0 ? "saldo positivo" : "saldo negativo"})</span>}
        </p>
      )}
    </Secao>
  );
}

async function Contratos({ clientes, processos, hoje }: { clientes: { id: string; nome: string }[]; processos: { id: string; nome: string }[]; hoje: string }) {
  let contratos: ContratoHonorarios[];
  try {
    contratos = await api.contratos();
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <Secao titulo="Contratos de honorários" contagem={contratos.length}>
      <details className="border-b border-borda px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-destaque">+ Novo contrato</summary>
        <div className="mt-3"><FormContrato clientes={clientes} processos={processos} hoje={hoje} /></div>
      </details>
      <ListaContratos contratos={contratos} />
    </Secao>
  );
}
