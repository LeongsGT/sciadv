import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormContrato, FormLancamento, ListaLancamentos } from "@/components/financeiro";
import { FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import type { OpcaoParticipante } from "@/components/rateio";
import { atualizarCobrancas, desfazerRepasse, pagarRepasse } from "@/app/acoes";
import { ListaContratos } from "@/components/contratos";
import { Adiantamentos, CobrancaContador, Conciliacao, Horas, Previstos, Resultados } from "./_abas";
import { Aprovacoes, Cartao as AbaCartao, Fechamento, Impostos, Inadimplencia, Orcamento, Socios } from "./_abas3";
import { api, type ContratoHonorarios, ErroApi, type Lancamento, type NotaFiscal, type Repasses, type ResumoFinanceiro } from "@/lib/api";
import { categoriaFinanceira, dataBr, dinheiro, documentoBr, FORMAS_PAGAMENTO, formaPagamento, situacaoNota } from "@/lib/formato";

export const metadata: Metadata = { title: "Financeiro" };

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const ABAS = [
  { id: "receber", rotulo: "A receber" },
  { id: "pagar", rotulo: "A pagar" },
  { id: "pagos", rotulo: "Recebidos e pagos" },
  { id: "conciliacao", rotulo: "Conciliação bancária" },
  { id: "contratos", rotulo: "Contratos de honorários" },
  { id: "previstos", rotulo: "Êxito previsto" },
  { id: "horas", rotulo: "Faturar horas" },
  { id: "adiantamentos", rotulo: "Adiantamentos" },
  { id: "repasses", rotulo: "Repasses" },
  { id: "notas", rotulo: "Notas fiscais" },
  { id: "resultados", rotulo: "DRE, fluxo e metas" },
  { id: "cobranca", rotulo: "Régua e contador" },
  { id: "impostos", rotulo: "Impostos" },
  { id: "fechamento", rotulo: "Fechamento e relatório" },
  { id: "orcamento", rotulo: "Orçamento" },
  { id: "inadimplencia", rotulo: "Inadimplência" },
  { id: "socios", rotulo: "Distribuição de lucros" },
  { id: "cartao", rotulo: "Cartão de crédito" },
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
  let clientes: { id: string; nome: string }[], processos: { id: string; nome: string }[], usuarios: { id: string; nome: string }[];
  try {
    const [resumo, cl, pr, us] = await Promise.all([api.resumoFinanceiro(mesPedido), api.clientes(), api.processos(), api.usuarios()]);
    usuarios = us.map((u) => ({ id: u.id, nome: u.nome }));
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
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/financeiro-avancado" className="text-sm underline">Caixa, previsão e imposto</Link>
          <FormAcao acao={atualizarCobrancas} rotulo="Consultar pagamentos no Asaas" pendente="Consultando…" variante="secundario" className="flex items-center gap-2 text-sm">{null}</FormAcao>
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

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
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
        {aba === "impostos" ? <Impostos ano={typeof sp.ano === "string" && /^\d{4}$/.test(sp.ano) ? sp.ano : String(ano)} />
          : aba === "fechamento" ? <Fechamento mesAnterior={mudarMes(hoje.slice(0, 7), -1)} />
          : aba === "orcamento" ? <Orcamento ano={typeof sp.ano === "string" && /^\d{4}$/.test(sp.ano) ? sp.ano : String(ano)} />
          : aba === "inadimplencia" ? <Inadimplencia />
          : aba === "socios" ? <Socios de={typeof sp.de === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.de) ? sp.de : `${hoje.slice(0, 4)}-01-01`}
              ate={typeof sp.ate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.ate) ? sp.ate : hoje} reserva={typeof sp.reserva === "string" && /^\d{1,3}([.,]\d{1,2})?$/.test(sp.reserva) ? sp.reserva : "0"} />
          : aba === "cartao" ? <AbaCartao cartaoId={typeof sp.cartao === "string" && /^[0-9a-f-]{36}$/.test(sp.cartao) ? sp.cartao : undefined}
              mes={typeof sp.fatura === "string" && /^\d{4}-\d{2}$/.test(sp.fatura) ? sp.fatura : undefined} />
          : aba === "conciliacao" ? <Conciliacao situacao={["pendente", "conciliado", "ignorado"].includes(String(sp.situacao)) ? String(sp.situacao) : "pendente"} />
          : aba === "previstos" ? <Previstos processos={processos} hoje={hoje} />
          : aba === "horas" ? <Horas mes={mes} hoje={hoje} />
          : aba === "adiantamentos" ? <Adiantamentos clientes={clientes} hoje={hoje} pessoaId={typeof sp.pessoaId === "string" && /^[0-9a-f-]{36}$/.test(sp.pessoaId) ? sp.pessoaId : undefined} />
          : aba === "resultados" ? <Resultados mes={mes} usuarios={usuarios} ano={typeof sp.ano === "string" && /^\d{4}$/.test(sp.ano) ? sp.ano : String(ano)} saldo={typeof sp.saldo === "string" ? sp.saldo : undefined} />
          : aba === "cobranca" ? <CobrancaContador hoje={hoje} />
          : aba === "contratos" ? <Contratos clientes={clientes} processos={processos} hoje={hoje} />
          : aba === "repasses" ? <ListaRepasses hoje={hoje} />
            : aba === "notas" ? <Notas mes={mes} />
              : aba === "pagar" ? <div className="flex flex-col gap-5"><Aprovacoes /><Lancamentos aba={aba} mes={mes} clientes={clientes} processos={processos} hoje={hoje} /></div>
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
  let contratos: { id: string; nome: string }[] = [];
  try {
    const [l, ct] = await Promise.all([
      aba === "pagos"
        ? api.lancamentos({ situacao: "pago", de: `${mes}-01`, ate: fim })
        : api.lancamentos({ natureza: aba === "receber" ? "receita" : "despesa", situacao: "pendente" }),
      aba === "receber" ? api.contratos() : Promise.resolve([]),
    ]);
    lista = l;
    contratos = ct.filter((c) => c.status === "ativo").map((c) => ({ id: c.id, nome: `${c.pessoa} · ${c.descricao}` }));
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
            <FormLancamento natureza={aba === "receber" ? "receita" : "despesa"} clientes={clientes} processos={processos} hoje={hoje} contratos={contratos} />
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
  let participantes: OpcaoParticipante[];
  try {
    const [ct, us, co] = await Promise.all([api.contratos(), api.usuarios(), api.contatos(undefined, "correspondente")]);
    contratos = ct;
    participantes = [
      ...us.map((u): OpcaoParticipante => ({ chave: `u:${u.id}`, nome: u.nome, grupo: "Equipe do escritório" })),
      ...co.map((c): OpcaoParticipante => ({ chave: `p:${c.id}`, nome: c.oab ? `${c.nome} (OAB ${c.oab})` : c.nome, grupo: "Correspondentes e parceiros" })),
    ];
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
      <ListaContratos contratos={contratos} participantes={participantes} />
      <p className="border-t border-borda px-4 py-2 text-xs text-texto-suave">
        Correspondentes aparecem na divisão quando cadastrados em Contatos com a categoria &quot;Correspondente&quot;.
      </p>
    </Secao>
  );
}

/** Repasses da divisão de honorários: quanto cada sócio e correspondente tem a receber. */
async function ListaRepasses({ hoje }: { hoje: string }) {
  let r: Repasses;
  try {
    r = await api.repasses("todos");
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const pendentes = r.itens.filter((i) => !i.pago_em);
  const pagos = r.itens.filter((i) => i.pago_em).slice(0, 50);
  return (
    <div className="flex flex-col gap-5">
      <Secao titulo="Por participante" contagem={r.totais.length}>
        {r.totais.length === 0 ? <Vazio texto="Nenhum repasse ainda. Defina a divisão em Contratos de honorários: cada recebimento do contrato gera os repasses." /> : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-texto-suave">
                <th className="px-4 py-2 font-normal">Participante</th>
                <th className="px-4 py-2 text-right font-normal">A repassar</th>
                <th className="px-4 py-2 text-right font-normal">Já repassado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borda">
              {r.totais.map((t) => (
                <tr key={t.beneficiario + t.tipo}>
                  <td className="px-4 py-1.5">{t.beneficiario}<span className="text-xs text-texto-suave"> · {t.tipo === "escritorio" ? "equipe" : "correspondente"}</span></td>
                  <td className={`px-4 py-1.5 text-right font-mono ${t.pendente ? "text-atencao" : ""}`}>{dinheiro(t.pendente)}</td>
                  <td className="px-4 py-1.5 text-right font-mono">{dinheiro(t.pago)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Secao>
      <Secao titulo="A repassar" contagem={pendentes.length}>
        {pendentes.length === 0 ? <Vazio texto="Nada a repassar." /> : (
          <ul className="divide-y divide-borda">
            {pendentes.map((i) => (
              <li key={i.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 text-sm">
                  <p><span className="font-medium">{i.beneficiario}</span> · {Number(i.percentual).toLocaleString("pt-BR")}% de {dinheiro(i.recebido)}</p>
                  <p className="text-xs text-texto-suave">{[i.descricao, i.cliente, `recebido em ${dataBr(i.recebido_em)}`, i.numero_cnj].filter(Boolean).join(" · ")}</p>
                </div>
                <div className="flex shrink-0 flex-col items-start gap-1.5 sm:items-end">
                  <span className="font-mono text-sm font-semibold">{dinheiro(i.valor)}</span>
                  <details className="text-xs">
                    <summary className="cursor-pointer rounded-md border border-borda px-2 py-1 font-medium text-destaque hover:bg-fundo">Pagar</summary>
                    <div className="mt-2 w-64">
                      <FormAcao acao={pagarRepasse} rotulo="Confirmar pagamento" pendente="Salvando…">
                        <input type="hidden" name="id" value={i.id} />
                        <div>
                          <label className={rotuloCampo} htmlFor={`rp-${i.id}`}>Pago em</label>
                          <input id={`rp-${i.id}`} name="pagoEm" type="date" required defaultValue={hoje} className={campo} />
                        </div>
                        <select name="formaPagamento" defaultValue="pix" aria-label="Forma de pagamento" className={campo}>
                          {FORMAS_PAGAMENTO.map((f) => <option key={f} value={f}>{formaPagamento(f)}</option>)}
                        </select>
                        <p className="text-texto-suave">Lança a despesa &quot;Repasse de honorários&quot; no caixa.</p>
                      </FormAcao>
                    </div>
                  </details>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Secao>
      {pagos.length > 0 && (
        <Secao titulo="Repasses pagos (últimos)" contagem={pagos.length}>
          <ul className="divide-y divide-borda">
            {pagos.map((i) => (
              <li key={i.id} className="flex items-start justify-between gap-3 px-4 py-2 text-sm">
                <span className="min-w-0">{i.beneficiario}<span className="text-xs text-texto-suave"> · {i.descricao} · pago em {dataBr(i.pago_em)}</span></span>
                <span className="flex shrink-0 items-center gap-3">
                  <span className="font-mono">{dinheiro(i.valor)}</span>
                  <details className="text-xs">
                    <summary className="cursor-pointer text-texto-suave hover:text-texto">Desfazer</summary>
                    <div className="mt-2">
                      <FormAcao acao={desfazerRepasse} rotulo="Desfazer o pagamento" variante="secundario" pendente="Desfazendo…">
                        <input type="hidden" name="id" value={i.id} />
                      </FormAcao>
                    </div>
                  </details>
                </span>
              </li>
            ))}
          </ul>
        </Secao>
      )}
    </div>
  );
}

/** Notas fiscais de serviço do mês (para a contabilidade). */
async function Notas({ mes }: { mes: string }) {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  const fim = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
  let notas: NotaFiscal[];
  try {
    notas = await api.notas(`${mes}-01`, fim);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const validas = notas.filter((n) => n.status === "emitida");
  const total = validas.reduce((s, n) => s + Math.round(Number(n.valor) * 100), 0) / 100;
  return (
    <Secao titulo="Notas fiscais de serviço no mês" contagem={notas.length}>
      {notas.length === 0 ? <Vazio texto="Nenhuma nota no mês. Emita pela receita (botão Nota fiscal) em A receber ou em Recebidos e pagos." /> : (
        <>
          <ul className="divide-y divide-borda">
            {notas.map((n) => (
              <li key={n.id} className={`flex items-start justify-between gap-3 px-4 py-2 text-sm ${n.status === "cancelada" ? "opacity-60" : ""}`}>
                <div className="min-w-0">
                  <p>
                    <span className="font-medium">{n.numero ? `Nº ${n.numero}` : "Sem número"}</span>
                    <span className={`ml-2 rounded px-1.5 py-0.5 text-[11px] ${n.status === "erro" ? "bg-critico-fundo text-critico" : "text-texto-suave"}`}>{situacaoNota(n.status)}</span>
                  </p>
                  <p className="text-xs text-texto-suave">
                    {[n.cliente, n.cliente_documento ? documentoBr(n.cliente_documento) : null, n.lancamento, n.emitida_em ? `emitida em ${dataBr(n.emitida_em)}` : null,
                      n.provedor ? "pelo Asaas" : "registrada à mão"].filter(Boolean).join(" · ")}
                  </p>
                  {n.mensagem && <p className="text-xs text-critico">{n.mensagem}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="font-mono">{dinheiro(n.valor)}</span>
                  {n.link_pdf && <a href={n.link_pdf} target="_blank" rel="noreferrer" className="text-xs text-destaque hover:underline">PDF</a>}
                  {n.link_xml && <a href={n.link_xml} target="_blank" rel="noreferrer" className="text-xs text-destaque hover:underline">XML</a>}
                </div>
              </li>
            ))}
          </ul>
          <p className="border-t border-borda px-4 py-2 text-right text-sm">Total emitido: <span className="font-mono font-semibold">{dinheiro(total)}</span></p>
        </>
      )}
    </Secao>
  );
}
