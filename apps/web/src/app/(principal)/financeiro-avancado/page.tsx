import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  apagarContaBancaria, apagarDoCaixa, apagarTabelaHora, apagarTextoRegua, aplicarCorte,
  assinarConferenciaDoMes, conciliarAutomatico, criarAdiantamentoEquipe, criarContaBancaria,
  criarTabelaHora, decidirPrestacao, desfazerConciliacoesAutomaticas, desfazerCorte, fecharCaixa,
  lancarItemPrestacao, lancarLivroCaixa, lancarNoCaixa, ligarOpenFinance, prestarContas,
  puxarExtratoAgora, reabrirCaixa, salvarConciliacaoAutomatica, salvarConfigNfse, salvarProveito, salvarTextoRegua,
} from "@/app/acoes";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { Bloco } from "../areas/_bloco";
import { campo, rotuloCampo } from "@/lib/estilos";

export const metadata: Metadata = { title: "Caixa, previsão e imposto" };

// Financeiro avançado (backlog 401 a 418). Fica numa tela à parte porque a tela de Financeiro já
// tem dezoito abas: somar dez ali deixaria as duas inúteis.

const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBr = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "—");
const mesBr = (m: string) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;

const ABAS = [
  { id: "previsao", rotulo: "Previsão de caixa" },
  { id: "contas", rotulo: "Contas e extrato" },
  { id: "caixa", rotulo: "Caixa pequeno" },
  { id: "adiantamentos", rotulo: "Adiantamentos da equipe" },
  { id: "codigo", rotulo: "Pagar por foto" },
  { id: "horas", rotulo: "Tabelas de hora" },
  { id: "rentabilidade", rotulo: "Rentabilidade" },
  { id: "inadimplencia", rotulo: "Inadimplência" },
  { id: "conferencia", rotulo: "Conferência do mês" },
  { id: "imposto", rotulo: "Imposto do sócio" },
  { id: "exito", rotulo: "Êxito e conta do caso" },
  { id: "regua", rotulo: "Régua e nota fiscal" },
] as const;

type Sp = Record<string, string | string[] | undefined>;
type Props = { searchParams: Promise<Sp> };

export default function FinanceiroAvancado({ searchParams }: Props) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Caixa, previsão e imposto</h1>
        <p className="text-sm text-texto-suave">
          O que o escritório fazia em papel e em planilha: caixa pequeno, adiantamento com recibo, previsão com o
          provável, rentabilidade de verdade e o imposto do sócio. <Link href="/financeiro" className="underline">O financeiro do dia a dia está aqui</Link>.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: Props) {
  const sp = await searchParams;
  const aba = ABAS.some((a) => a.id === sp.aba) ? (sp.aba as (typeof ABAS)[number]["id"]) : "previsao";
  return (
    <div className="flex flex-col gap-4">
      <nav className="flex flex-wrap gap-2">
        {ABAS.map((a) => (
          <Link
            key={a.id}
            href={`/financeiro-avancado?aba=${a.id}`}
            className={`rounded-md border px-3 py-1.5 text-sm ${
              aba === a.id ? "border-destaque bg-destaque/10 font-medium" : "border-borda bg-superficie hover:bg-fundo"
            }`}
          >
            {a.rotulo}
          </Link>
        ))}
      </nav>
      <Suspense fallback={<Carregando />}>
        <Painel aba={aba} sp={sp} />
      </Suspense>
    </div>
  );
}

const s = (sp: Sp, nome: string) => (typeof sp[nome] === "string" ? (sp[nome] as string) : "");

async function Painel({ aba, sp }: { aba: (typeof ABAS)[number]["id"]; sp: Sp }) {
  // Sem try/catch aqui: o erro de carga sobe para o limite de erro de (principal), que é quem
  // consegue pegar a falha de um componente de servidor.
  if (aba === "previsao") return <PainelPrevisao />;
  if (aba === "contas") return <PainelContas />;
  if (aba === "caixa") return <PainelCaixa dia={s(sp, "dia")} />;
  if (aba === "adiantamentos") return <PainelAdiantamentos id={s(sp, "id")} />;
  if (aba === "codigo") return <PainelCodigo codigo={s(sp, "codigo")} />;
  if (aba === "horas") return <PainelHoras />;
  if (aba === "rentabilidade") return <PainelRentabilidade por={s(sp, "por") || "cliente"} />;
  if (aba === "inadimplencia") return <PainelInadimplencia />;
  if (aba === "conferencia") return <PainelConferencia mes={s(sp, "mes")} />;
  if (aba === "imposto") return <PainelImposto mes={s(sp, "mes")} />;
  if (aba === "exito") return <PainelExito processoId={s(sp, "processoId")} />;
  return <PainelRegua />;
}

async function PainelPrevisao() {
  const r = await api.previsaoCaixa(6);
  return (
    <>
      <Bloco titulo="Previsão de caixa" descricao="O certo e o provável separados: misturar os dois faz o sócio confiar num número que não existe.">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[42rem] text-sm">
            <thead>
              <tr className="border-b border-borda text-left text-xs uppercase tracking-wide text-texto-suave">
                <th className="py-2 pr-3 font-medium">Mês</th>
                <th className="py-2 pr-3 font-medium">Entra (certo)</th>
                <th className="py-2 pr-3 font-medium">Sai</th>
                <th className="py-2 pr-3 font-medium">Provável</th>
                <th className="py-2 pr-3 font-medium">Inadimplência</th>
                <th className="py-2 pr-3 font-medium">Acumulado só com o certo</th>
                <th className="py-2 font-medium">Com o provável</th>
              </tr>
            </thead>
            <tbody>
              {r.meses.map((m) => (
                <tr key={m.mes} className="border-b border-borda/50">
                  <td className="py-1.5 pr-3">{mesBr(m.mes)}</td>
                  <td className="py-1.5 pr-3">{reais(m.certoEntra)}</td>
                  <td className="py-1.5 pr-3">{reais(m.certoSai)}</td>
                  <td className="py-1.5 pr-3 text-texto-suave">{reais(m.provavelEntra)}</td>
                  <td className="py-1.5 pr-3 text-texto-suave">−{reais(m.descontoInadimplencia)}</td>
                  <td className={`py-1.5 pr-3 ${m.acumuladoCerto < 0 ? "font-medium text-critico" : ""}`}>{reais(m.acumuladoCerto)}</td>
                  <td className={`py-1.5 ${m.acumuladoComProvavel < 0 ? "font-medium text-aviso" : ""}`}>{reais(m.acumuladoComProvavel)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-sm">
          Saldo de hoje: <strong>{reais(r.saldoInicial)}</strong>.
        </p>
        {r.avisos.length > 0 && (
          <ul className="mt-2 flex flex-col gap-1 text-sm text-aviso">{r.avisos.map((a) => <li key={a}>{a}</li>)}</ul>
        )}
      </Bloco>
      <Bloco titulo="Como esta conta foi feita">
        <ul className="flex flex-col gap-1 text-xs text-texto-suave">
          {r.memoria.map((m) => <li key={m}>{m}</li>)}
        </ul>
      </Bloco>
    </>
  );
}

async function PainelContas() {
  const [r, cfg] = await Promise.all([api.contasBancarias(), api.configConciliacao()]);
  return (
    <>
      <Bloco titulo="Contas bancárias" descricao={r.aviso ?? "Com consentimento de Open Finance, o extrato chega sozinho; sem ele, por arquivo OFX."}>
        {r.contas.length === 0
          ? <Vazio texto="Nenhuma conta cadastrada." />
          : (
            <ul className="flex flex-col gap-2 text-sm">
              {r.contas.map((c) => (
                <li key={c.id} className="rounded-md border border-borda bg-superficie p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">{c.apelido}</span>
                    <span className="text-xs text-texto-suave">{c.instituicao} · {c.conta} · {c.tipo}</span>
                  </div>
                  <div className="text-xs text-texto-suave">
                    {c.itens} item(ns) no extrato, {c.pendentes} esperando conciliação
                    {c.saldo !== null && <> · saldo {reais(c.saldo)} em {dataBr(c.saldo_em)}</>}
                    {c.ultimo_extrato && <> · puxado até {dataBr(c.ultimo_extrato)}</>}
                  </div>
                  {c.com_consentimento
                    ? <p className="text-xs text-ok">Open Finance ligado até {dataBr(c.consentimento_ate)}.</p>
                    : <p className="text-xs text-texto-suave">Sem Open Finance: o extrato entra por arquivo.</p>}
                  {c.ultimo_erro && <p className="mt-1 text-xs text-critico">Último erro: {c.ultimo_erro}</p>}
                  <div className="mt-2 flex flex-wrap gap-3">
                    <details className="text-xs">
                      <summary className="cursor-pointer">Ligar ou renovar o Open Finance</summary>
                      <div className="mt-2">
                        <FormAcao acao={ligarOpenFinance} rotulo="Guardar consentimento">
                          <input type="hidden" name="id" value={c.id} />
                          <div className="grid gap-2 sm:grid-cols-2">
                            <div>
                              <label htmlFor={`cons-${c.id}`} className={rotuloCampo}>Identificador do consentimento *</label>
                              <input id={`cons-${c.id}`} name="consentimentoId" className={campo} required maxLength={160} />
                            </div>
                            <div>
                              <label htmlFor={`ate-${c.id}`} className={rotuloCampo}>Vale até *</label>
                              <input id={`ate-${c.id}`} name="consentimentoAte" type="date" className={campo} required />
                            </div>
                            <div className="sm:col-span-2">
                              <label htmlFor={`tok-${c.id}`} className={rotuloCampo}>Token de acesso *</label>
                              <input id={`tok-${c.id}`} name="token" className={campo} required maxLength={4000} />
                            </div>
                          </div>
                        </FormAcao>
                      </div>
                    </details>
                    <FormAcao acao={apagarContaBancaria} rotulo="Apagar" variante="perigo" className="flex items-center gap-2">
                      <input type="hidden" name="id" value={c.id} />
                    </FormAcao>
                  </div>
                </li>
              ))}
            </ul>
          )}
        {r.openFinanceDisponivel && (
          <div className="mt-3">
            <FormAcao acao={puxarExtratoAgora} rotulo="Puxar o extrato agora" variante="secundario" className="flex items-center gap-2">{null}</FormAcao>
          </div>
        )}
      </Bloco>

      <Bloco titulo="Nova conta">
        <FormAcao acao={criarContaBancaria} rotulo="Cadastrar" limparAoSalvar>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="apelido" className={rotuloCampo}>Apelido *</label>
              <input id="apelido" name="apelido" className={campo} required maxLength={60} />
            </div>
            <div>
              <label htmlFor="instituicao" className={rotuloCampo}>Instituição *</label>
              <input id="instituicao" name="instituicao" className={campo} required maxLength={120} />
            </div>
            <div>
              <label htmlFor="conta" className={rotuloCampo}>Conta (igual à do arquivo OFX) *</label>
              <input id="conta" name="conta" className={campo} required maxLength={80} />
            </div>
            <div>
              <label htmlFor="tipo" className={rotuloCampo}>Tipo</label>
              <select id="tipo" name="tipo" className={campo} defaultValue="corrente">
                <option value="corrente">Corrente</option>
                <option value="poupanca">Poupança</option>
                <option value="pagamento">Pagamento</option>
                <option value="investimento">Investimento</option>
              </select>
            </div>
          </div>
        </FormAcao>
      </Bloco>

      <Bloco titulo="Conciliação automática" descricao="O que não tem dúvida casa sozinho. O que tem mais de um candidato fica para você: escolher por conta própria seria chute.">
        <FormAcao acao={salvarConciliacaoAutomatica} rotulo="Guardar folga">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="flex items-end gap-2 pb-2 text-sm">
              <input type="checkbox" name="automatica" value="sim" defaultChecked={cfg.automatica} />
              Casar sozinho o que não tem dúvida
            </label>
            <div>
              <label htmlFor="folgaDias" className={rotuloCampo}>Folga de dias</label>
              <input id="folgaDias" name="folgaDias" type="number" min="0" max="30" className={campo} defaultValue={cfg.folga_dias} />
            </div>
            <div>
              <label htmlFor="folgaCentavos" className={rotuloCampo}>Folga de centavos (tarifa)</label>
              <input id="folgaCentavos" name="folgaCentavos" type="number" min="0" max="10000" className={campo} defaultValue={cfg.folga_centavos} />
            </div>
          </div>
        </FormAcao>
        <div className="mt-3 flex flex-wrap gap-3">
          <FormAcao acao={conciliarAutomatico} rotulo="Conciliar agora" className="flex items-center gap-2">{null}</FormAcao>
          <FormAcao acao={desfazerConciliacoesAutomaticas} rotulo="Desfazer as automáticas" variante="secundario" className="flex items-center gap-2">{null}</FormAcao>
        </div>
      </Bloco>
    </>
  );
}

async function PainelCaixa({ dia }: { dia: string }) {
  const r = await api.diaDoCaixa(dia || undefined);
  return (
    <>
      <Bloco titulo={`Caixa de ${dataBr(r.dia)}`} descricao="O dinheiro da gaveta. A diferença do fechamento é o dado que importa — numa gaveta ela some.">
        <form method="get" className="mb-3 flex flex-wrap items-end gap-3">
          <input type="hidden" name="aba" value="caixa" />
          <div>
            <label htmlFor="dia" className={rotuloCampo}>Ver outro dia</label>
            <input id="dia" name="dia" type="date" className={campo} defaultValue={r.dia} />
          </div>
          <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Ver</button>
        </form>
        <dl className="grid gap-3 text-sm sm:grid-cols-4">
          {([["Saldo anterior", r.saldoAnterior], ["Entradas", r.entradas], ["Saídas", r.saidas], ["Saldo pelo sistema", r.saldoSistema]] as const).map(([rotulo, v]) => (
            <div key={rotulo} className="rounded-md border border-borda bg-superficie p-3">
              <dt className="text-xs text-texto-suave">{rotulo}</dt>
              <dd className="text-lg font-semibold">{reais(v)}</dd>
            </div>
          ))}
        </dl>
        {r.movimentos.length === 0
          ? <div className="mt-3"><Vazio texto="Nenhum movimento neste dia." /></div>
          : (
            <ul className="mt-3 flex flex-col gap-1 text-sm">
              {r.movimentos.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-borda/50 py-1">
                  <span>
                    <span className={m.tipo === "entrada" ? "text-ok" : "text-critico"}>{m.tipo === "entrada" ? "+" : "−"}{reais(m.valor)}</span>
                    {" "}· {m.descricao}
                    <span className="text-xs text-texto-suave">{m.categoria ? ` · ${m.categoria}` : ""} · {m.criado_por}</span>
                  </span>
                  {!r.fechamento && (
                    <FormAcao acao={apagarDoCaixa} rotulo="Apagar" variante="perigo" className="flex items-center gap-2">
                      <input type="hidden" name="id" value={m.id} />
                    </FormAcao>
                  )}
                </li>
              ))}
            </ul>
          )}
        {r.fechamento && (
          <div className="mt-3 rounded-md border border-borda bg-fundo p-3 text-sm">
            Fechado por {r.fechamento.fechado_por}: contado {reais(r.fechamento.saldo_contado)}, sistema {reais(r.fechamento.saldo_sistema)},
            diferença <strong className={r.fechamento.diferenca === 0 ? "text-ok" : "text-critico"}>{reais(r.fechamento.diferenca)}</strong>.
            {r.fechamento.observacao && <div className="text-xs text-texto-suave">{r.fechamento.observacao}</div>}
            <div className="mt-2">
              <FormAcao acao={reabrirCaixa} rotulo="Reabrir o dia" variante="secundario" className="flex items-center gap-2">
                <input type="hidden" name="dia" value={r.dia} />
              </FormAcao>
            </div>
          </div>
        )}
      </Bloco>

      {!r.fechamento && (
        <>
          <Bloco titulo="Lançar no caixa">
            <FormAcao acao={lancarNoCaixa} rotulo="Lançar" limparAoSalvar>
              <input type="hidden" name="data" value={r.dia} />
              <div className="grid gap-3 sm:grid-cols-4">
                <div>
                  <label htmlFor="tipoCaixa" className={rotuloCampo}>Tipo *</label>
                  <select id="tipoCaixa" name="tipo" className={campo} defaultValue="saida">
                    <option value="saida">Saída</option>
                    <option value="entrada">Entrada</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="valorCaixa" className={rotuloCampo}>Valor *</label>
                  <input id="valorCaixa" name="valor" type="number" step="0.01" min="0.01" className={campo} required />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="descCaixa" className={rotuloCampo}>Descrição *</label>
                  <input id="descCaixa" name="descricao" className={campo} required maxLength={200} />
                </div>
                <div>
                  <label htmlFor="catCaixa" className={rotuloCampo}>Categoria</label>
                  <input id="catCaixa" name="categoria" className={campo} maxLength={60} placeholder="cartório, correio…" />
                </div>
              </div>
            </FormAcao>
          </Bloco>

          <Bloco titulo="Fechar o dia" descricao="Conte o dinheiro da gaveta e informe aqui. Se houver diferença, ela precisa de explicação.">
            <FormAcao acao={fecharCaixa} rotulo="Fechar o caixa">
              <input type="hidden" name="dia" value={r.dia} />
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="saldoContado" className={rotuloCampo}>Dinheiro na gaveta *</label>
                  <input id="saldoContado" name="saldoContado" type="number" step="0.01" min="0" className={campo} required />
                </div>
                <div>
                  <label htmlFor="obsCaixa" className={rotuloCampo}>O que explica a diferença</label>
                  <input id="obsCaixa" name="observacao" className={campo} maxLength={1000} />
                </div>
              </div>
            </FormAcao>
          </Bloco>
        </>
      )}
    </>
  );
}

async function PainelAdiantamentos({ id }: { id: string }) {
  if (id) {
    const d = await api.adiantamentoEquipe(id);
    return (
      <>
        <Link href="/financeiro-avancado?aba=adiantamentos" className="text-sm underline">Voltar aos adiantamentos</Link>
        <Bloco titulo={`${d.adiantamento.quem}: ${d.adiantamento.finalidade}`} descricao={`${reais(d.adiantamento.valor)} entregues · ${d.adiantamento.estado}`}>
          <dl className="grid gap-3 text-sm sm:grid-cols-4">
            {([["Gasto", d.gasto], ["Sobra a devolver", d.sobra], ["A reembolsar", d.aReembolsar]] as const).map(([rotulo, v]) => (
              <div key={rotulo} className="rounded-md border border-borda bg-superficie p-3">
                <dt className="text-xs text-texto-suave">{rotulo}</dt>
                <dd className="text-lg font-semibold">{reais(v)}</dd>
              </div>
            ))}
            <div className="rounded-md border border-borda bg-superficie p-3">
              <dt className="text-xs text-texto-suave">Itens sem recibo</dt>
              <dd className={`text-lg font-semibold ${d.semRecibo ? "text-aviso" : "text-ok"}`}>{d.semRecibo}</dd>
            </div>
          </dl>
          {d.itens.length === 0
            ? <div className="mt-3"><Vazio texto="Nenhum item lançado." /></div>
            : (
              <ul className="mt-3 flex flex-col gap-1 text-sm">
                {d.itens.map((i) => (
                  <li key={i.id} className="border-b border-borda/50 py-1">
                    {dataBr(i.data)} · {reais(i.valor)} · {i.descricao}
                    <span className={`text-xs ${i.documento_id ? "text-ok" : "text-aviso"}`}>
                      {i.documento_id ? ` · recibo: ${i.recibo ?? "anexado"}` : " · sem recibo"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
        </Bloco>

        {(d.adiantamento.estado === "aberto") && (
          <>
            <Bloco titulo="Lançar um gasto" descricao="Um item por recibo. A foto do recibo é o que faz a prestação de contas valer.">
              <FormAcao acao={lancarItemPrestacao} rotulo="Lançar" limparAoSalvar>
                <input type="hidden" name="id" value={id} />
                <div className="grid gap-3 sm:grid-cols-4">
                  <div className="sm:col-span-2">
                    <label htmlFor="descItem" className={rotuloCampo}>Descrição *</label>
                    <input id="descItem" name="descricao" className={campo} required maxLength={300} />
                  </div>
                  <div>
                    <label htmlFor="valorItem" className={rotuloCampo}>Valor *</label>
                    <input id="valorItem" name="valor" type="number" step="0.01" min="0.01" className={campo} required />
                  </div>
                  <div>
                    <label htmlFor="dataItem" className={rotuloCampo}>Data *</label>
                    <input id="dataItem" name="data" type="date" className={campo} required />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="docItem" className={rotuloCampo}>Recibo (identificador do documento)</label>
                    <input id="docItem" name="documentoId" className={campo} />
                  </div>
                </div>
              </FormAcao>
            </Bloco>
            <Bloco titulo="Prestar contas">
              <FormAcao acao={prestarContas} rotulo="Enviar para o sócio aprovar" className="flex items-center gap-2">
                <input type="hidden" name="id" value={id} />
              </FormAcao>
            </Bloco>
          </>
        )}

        {d.adiantamento.estado === "prestado" && (
          <Bloco titulo="Decidir" descricao="Aprovar sem recibo é possível, mas fica registrado que foi assim.">
            <FormAcao acao={decidirPrestacao} rotulo="Guardar decisão">
              <input type="hidden" name="id" value={id} />
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="estadoPrest" className={rotuloCampo}>Decisão</label>
                  <select id="estadoPrest" name="estado" className={campo} defaultValue="aprovado">
                    <option value="aprovado">Aprovar</option>
                    <option value="recusado">Recusar</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="motivoPrest" className={rotuloCampo}>Motivo (obrigatório na recusa)</label>
                  <input id="motivoPrest" name="motivo" className={campo} maxLength={1000} />
                </div>
              </div>
            </FormAcao>
          </Bloco>
        )}
      </>
    );
  }

  const [lista, usuarios] = await Promise.all([api.adiantamentosEquipe(), api.usuarios()]);
  return (
    <>
      <Bloco titulo="Adiantamentos da equipe" descricao="Dinheiro na mão para custas e diligência, que volta como recibo e passa pelo sócio.">
        {lista.length === 0
          ? <Vazio texto="Nenhum adiantamento." />
          : (
            <ul className="flex flex-col gap-1 text-sm">
              {lista.map((a) => (
                <li key={a.id} className="border-b border-borda/50 py-1">
                  <Link href={`/financeiro-avancado?aba=adiantamentos&id=${a.id}`} className="underline">{a.quem}: {a.finalidade}</Link>
                  <span className="text-xs text-texto-suave">
                    {" "}· {reais(a.valor)} de {dataBr(a.entregue_em)} · {a.estado}
                    {a.itens > 0 && ` · ${a.itens} item(ns), ${reais(a.prestado)} prestados`}
                    {a.sem_recibo > 0 && ` · ${a.sem_recibo} sem recibo`}
                  </span>
                  {a.recusa_motivo && <div className="text-xs text-critico">Recusado: {a.recusa_motivo}</div>}
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      <Bloco titulo="Novo adiantamento">
        <FormAcao acao={criarAdiantamentoEquipe} rotulo="Registrar" limparAoSalvar>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="usuarioId" className={rotuloCampo}>Quem recebe *</label>
              <select id="usuarioId" name="usuarioId" className={campo} required defaultValue="">
                <option value="" disabled>escolha</option>
                {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="valorAd" className={rotuloCampo}>Valor *</label>
              <input id="valorAd" name="valor" type="number" step="0.01" min="0.01" className={campo} required />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="finalidade" className={rotuloCampo}>Finalidade *</label>
              <input id="finalidade" name="finalidade" className={campo} required maxLength={300} />
            </div>
            <div>
              <label htmlFor="entregueEm" className={rotuloCampo}>Entregue em *</label>
              <input id="entregueEm" name="entregueEm" type="date" className={campo} required />
            </div>
            <div>
              <label htmlFor="prazoPrestacao" className={rotuloCampo}>Prestar contas até</label>
              <input id="prazoPrestacao" name="prazoPrestacao" type="date" className={campo} />
            </div>
          </div>
        </FormAcao>
      </Bloco>
    </>
  );
}

async function PainelCodigo({ codigo }: { codigo: string }) {
  return (
    <>
      <Bloco titulo="Pagar por foto" descricao="Cole a linha digitável do boleto ou o código do Pix. O valor e o vencimento saem dele — e o dígito verificador recusa o que foi lido errado.">
        <form method="get" className="flex flex-col gap-3">
          <input type="hidden" name="aba" value="codigo" />
          <div>
            <label htmlFor="codigo" className={rotuloCampo}>Linha digitável, código de barras ou Pix *</label>
            <textarea id="codigo" name="codigo" rows={3} className={`${campo} font-mono`} required defaultValue={codigo} />
          </div>
          <button type="submit" className="self-start rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Ler</button>
        </form>
      </Bloco>
      {codigo && (
        <Suspense fallback={<Carregando texto="Lendo…" />}>
          <Lido codigo={codigo} />
        </Suspense>
      )}
    </>
  );
}

async function Lido({ codigo }: { codigo: string }) {
  let r;
  try {
    r = await api.lerCodigo(codigo);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para ler."} />;
  }
  return (
    <Bloco titulo="O que o código diz" descricao="Confira antes de lançar: o sistema lê, você decide.">
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div className="rounded-md border border-borda bg-superficie p-3">
          <dt className="text-xs text-texto-suave">Tipo</dt>
          <dd className="text-lg font-semibold">{r.tipo}</dd>
        </div>
        <div className="rounded-md border border-borda bg-superficie p-3">
          <dt className="text-xs text-texto-suave">Valor</dt>
          <dd className="text-lg font-semibold">{r.valor === null ? "não vem no código" : reais(r.valor)}</dd>
        </div>
        <div className="rounded-md border border-borda bg-superficie p-3">
          <dt className="text-xs text-texto-suave">Vencimento</dt>
          <dd className="text-lg font-semibold">{r.vencimento ? dataBr(r.vencimento) : "não vem no código"}</dd>
        </div>
      </dl>
      <p className="mt-3 text-sm">{r.descricao}</p>
      {r.avisos.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1 text-sm text-aviso">{r.avisos.map((a) => <li key={a}>{a}</li>)}</ul>
      )}
      <p className="mt-3 text-xs text-texto-suave">
        Para lançar, abra <Link href="/financeiro?aba=pagar" className="underline">A pagar</Link> e use estes dados.
      </p>
    </Bloco>
  );
}

async function PainelHoras() {
  const [tabelas, clientes] = await Promise.all([api.tabelasHora(), api.clientes()]);
  const lista = Array.isArray(clientes) ? clientes : [];
  return (
    <>
      <Bloco titulo="Tabelas de hora" descricao="A tabela do cliente vence a do escritório, e a linha mais específica vence dentro dela.">
        {tabelas.length === 0
          ? <Vazio texto="Nenhuma tabela cadastrada: vale o valor da hora de cada pessoa." />
          : (
            <ul className="flex flex-col gap-2 text-sm">
              {tabelas.map((t) => (
                <li key={t.id} className="rounded-md border border-borda bg-superficie p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">{t.nome}</span>
                    <span className="text-xs text-texto-suave">
                      {t.cliente ?? "todo o escritório"} · desde {dataBr(t.vigente_de)}{t.vigente_ate ? ` até ${dataBr(t.vigente_ate)}` : ""}
                    </span>
                  </div>
                  <ul className="mt-1 flex flex-col gap-0.5 text-xs text-texto-suave">
                    {t.itens.map((i) => (
                      <li key={i.id}>
                        {i.senioridade ?? "qualquer senioridade"} · {i.tipoTrabalho ?? "qualquer trabalho"}: {reais(i.valorHora)}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2">
                    <FormAcao acao={apagarTabelaHora} rotulo="Apagar" variante="perigo" className="flex items-center gap-2">
                      <input type="hidden" name="id" value={t.id} />
                    </FormAcao>
                  </div>
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      <Bloco titulo="Nova tabela" descricao="Uma linha por regra, no formato: senioridade | tipo de trabalho | valor. Deixe em branco o que vale para todos.">
        <FormAcao acao={criarTabelaHora} rotulo="Guardar tabela" limparAoSalvar>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="nomeTab" className={rotuloCampo}>Nome *</label>
              <input id="nomeTab" name="nome" className={campo} required maxLength={120} />
            </div>
            <div>
              <label htmlFor="pessoaTab" className={rotuloCampo}>Cliente (vazio = todo o escritório)</label>
              <select id="pessoaTab" name="pessoaId" className={campo} defaultValue="">
                <option value="">— todo o escritório —</option>
                {lista.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="vigenteDe" className={rotuloCampo}>Vale desde *</label>
              <input id="vigenteDe" name="vigenteDe" type="date" className={campo} required />
            </div>
            <div>
              <label htmlFor="vigenteAte" className={rotuloCampo}>Até</label>
              <input id="vigenteAte" name="vigenteAte" type="date" className={campo} />
            </div>
          </div>
          <div>
            <label htmlFor="linhas" className={rotuloCampo}>Linhas *</label>
            <textarea
              id="linhas" name="linhas" rows={5} className={`${campo} font-mono text-xs`} required
              placeholder={"| | 300\nsocio | | 600\nsocio | audiencia | 900\nestagiario | | 80"}
            />
            <p className="mt-1 text-xs text-texto-suave">
              Senioridade: socio, coordenador, advogado, estagiario, administrativo.
              Trabalho: contencioso, consultivo, audiencia, diligencia, reuniao.
            </p>
          </div>
        </FormAcao>
      </Bloco>
    </>
  );
}

async function PainelRentabilidade({ por }: { por: string }) {
  const r = await api.rentabilidade(por, 12);
  return (
    <Bloco titulo="Rentabilidade" descricao={r.aviso}>
      <nav className="mb-3 flex flex-wrap gap-2">
        {(["cliente", "area", "socio"] as const).map((x) => (
          <Link
            key={x}
            href={`/financeiro-avancado?aba=rentabilidade&por=${x}`}
            className={`rounded-md border px-3 py-1 text-sm ${por === x ? "border-destaque bg-destaque/10 font-medium" : "border-borda bg-superficie hover:bg-fundo"}`}
          >
            Por {x === "area" ? "área" : x === "socio" ? "sócio" : "cliente"}
          </Link>
        ))}
      </nav>
      {r.linhas.length === 0
        ? <Vazio texto="Nada recebido no período." />
        : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead>
                <tr className="border-b border-borda text-left text-xs uppercase tracking-wide text-texto-suave">
                  <th className="py-2 pr-3 font-medium">{por === "area" ? "Área" : por === "socio" ? "Sócio" : "Cliente"}</th>
                  <th className="py-2 pr-3 font-medium">Recebido</th>
                  <th className="py-2 pr-3 font-medium">Despesa direta</th>
                  <th className="py-2 pr-3 font-medium">Custo em pontos</th>
                  <th className="py-2 pr-3 font-medium">Resultado</th>
                  <th className="py-2 font-medium">Margem</th>
                </tr>
              </thead>
              <tbody>
                {r.linhas.map((l) => (
                  <tr key={l.chave} className="border-b border-borda/50">
                    <td className="py-1.5 pr-3">{l.nome}</td>
                    <td className="py-1.5 pr-3">{reais(l.recebido)}</td>
                    <td className="py-1.5 pr-3">{reais(l.despesaDireta)}</td>
                    <td className="py-1.5 pr-3 text-texto-suave">{reais(l.custoDosPontos)}</td>
                    <td className={`py-1.5 pr-3 ${l.resultado < 0 ? "font-medium text-critico" : ""}`}>{reais(l.resultado)}</td>
                    <td className="py-1.5">{l.margem === null ? "—" : `${String(l.margem).replace(".", ",")}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      {r.custoPorPontoCentavos !== null && (
        <p className="mt-3 text-xs text-texto-suave">
          Custo por ponto no período: {reais(r.custoPorPontoCentavos / 100)}.
        </p>
      )}
    </Bloco>
  );
}

async function PainelInadimplencia() {
  const r = await api.inadimplenciaCorte();
  return (
    <>
      <Bloco titulo="O que o combinado já permite" descricao={r.aviso ?? "O sistema avisa; aplicar é ato de gente, e fica registrado com nome e hora."}>
        {r.paraAplicar.length === 0
          ? <Vazio texto="Nada a aplicar agora." />
          : (
            <ul className="flex flex-col gap-2 text-sm">
              {r.paraAplicar.map((p) => (
                <li key={`${p.pessoaId}-${p.politicaId}`} className="rounded-md border border-aviso/50 bg-aviso-fundo p-3">
                  <p>{p.recado}</p>
                  <div className="mt-2">
                    <FormAcao acao={aplicarCorte} rotulo="Aplicar o combinado" className="flex items-center gap-2">
                      <input type="hidden" name="pessoaId" value={p.pessoaId} />
                      <input type="hidden" name="politicaId" value={p.politicaId} />
                    </FormAcao>
                  </div>
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      <Bloco titulo="Quem está em atraso">
        {r.devedores.length === 0
          ? <Vazio texto="Ninguém em atraso." />
          : (
            <ul className="flex flex-col gap-1 text-sm">
              {r.devedores.map((d) => (
                <li key={d.pessoa_id} className="flex flex-wrap items-center justify-between gap-2 border-b border-borda/50 py-1">
                  <span>
                    {d.nome} <span className="text-xs text-texto-suave">· {d.dias} dia(s) · {reais(d.valor)}</span>
                    {d.suspenso && <span className="text-xs text-critico"> · atendimento suspenso</span>}
                  </span>
                  {d.suspenso && (
                    <FormAcao acao={desfazerCorte} rotulo="Liberar" variante="secundario" className="flex items-center gap-2">
                      <input type="hidden" name="pessoaId" value={d.pessoa_id} />
                    </FormAcao>
                  )}
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      <Bloco titulo="As políticas" descricao="Cadastre em Áreas → Política de inadimplência. Sem o que foi combinado por escrito, o sistema não corta nada.">
        {r.politicas.length === 0
          ? <Vazio texto="Nenhuma política cadastrada." />
          : (
            <ul className="flex flex-col gap-1 text-sm">
              {r.politicas.map((p) => (
                <li key={p.id} className="border-b border-borda/50 py-1">
                  A partir de {p.dias_atraso} dia(s): <strong>{p.o_que_acontece.replace(/_/g, " ")}</strong>
                  <span className="text-xs text-texto-suave"> · {p.cliente ?? "todos os clientes"}</span>
                  {p.texto && <div className="text-xs text-texto-suave">{p.texto}</div>}
                </li>
              ))}
            </ul>
          )}
        <p className="mt-2 text-xs">
          <Link href="/areas?registro=politicas-inadimplencia" className="underline">Cadastrar política</Link>
        </p>
      </Bloco>
    </>
  );
}

async function PainelConferencia({ mes }: { mes: string }) {
  const quando = /^\d{4}-\d{2}$/.test(mes) ? mes : new Date().toISOString().slice(0, 7);
  const r = await api.conferenciaDoMes(quando);
  return (
    <>
      <Bloco titulo={`Conferência de ${mesBr(quando)}`} descricao="A assinatura cobre o retrato dos números deste momento. Se alguém mexer depois, ela deixa de fechar.">
        <form method="get" className="mb-3 flex flex-wrap items-end gap-3">
          <input type="hidden" name="aba" value="conferencia" />
          <div>
            <label htmlFor="mes" className={rotuloCampo}>Mês</label>
            <input id="mes" name="mes" type="month" className={campo} defaultValue={quando} />
          </div>
          <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Ver</button>
        </form>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          {([["Recebido", r.numeros.receita], ["Pago", r.numeros.despesa], ["Saldo", r.numeros.saldo],
            ["A receber", r.numeros.aReceber], ["A pagar", r.numeros.aPagar]] as const).map(([rotulo, v]) => (
            <div key={rotulo} className="rounded-md border border-borda bg-superficie p-3">
              <dt className="text-xs text-texto-suave">{rotulo}</dt>
              <dd className="text-lg font-semibold">{reais(v)}</dd>
            </div>
          ))}
          <div className="rounded-md border border-borda bg-superficie p-3">
            <dt className="text-xs text-texto-suave">Lançamentos</dt>
            <dd className="text-lg font-semibold">{r.numeros.lancamentos}</dd>
          </div>
        </dl>
        {r.ja && (
          <div className={`mt-3 rounded-md border p-3 text-sm ${r.ja.aindaFecha ? "border-ok/50" : "border-critico/50 bg-critico-fundo"}`}>
            Conferido por {r.ja.conferido_por} em {dataBr(r.ja.conferido_em)}.
            <div className="font-mono text-xs text-texto-suave">{r.ja.assinatura.slice(0, 32)}…</div>
            {r.ja.aviso && <p className="mt-1 text-critico">{r.ja.aviso}</p>}
            {r.ja.observacao && <p className="mt-1 text-xs">{r.ja.observacao}</p>}
          </div>
        )}
      </Bloco>

      <Bloco titulo="Assinar a conferência" descricao="Uma linha por item conferido, no formato: o que conferiu | sim ou nao | observação.">
        <FormAcao acao={assinarConferenciaDoMes} rotulo="Assinar">
          <input type="hidden" name="mes" value={quando} />
          <div>
            <label htmlFor="itensConf" className={rotuloCampo}>Itens *</label>
            <textarea
              id="itensConf" name="itens" rows={5} className={`${campo} font-mono text-xs`} required
              placeholder={"Extrato bate com o sistema | sim\nNotas fiscais emitidas | sim\nRepasses com comprovante | nao | falta o do correspondente"}
            />
          </div>
          <div>
            <label htmlFor="obsConf" className={rotuloCampo}>Observação (obrigatória se algum item não confere)</label>
            <textarea id="obsConf" name="observacao" rows={2} maxLength={4000} className={campo} />
          </div>
        </FormAcao>
      </Bloco>
    </>
  );
}

async function PainelImposto({ mes }: { mes: string }) {
  const r = await api.livroCaixa(/^\d{4}-\d{2}$/.test(mes) ? mes : undefined);
  return (
    <>
      <Bloco titulo={`Carnê-leão de ${mesBr(r.mes)}`} descricao="Só a receita de pessoa física entra; a de empresa já veio com imposto retido. É estimativa: a guia que vale é a do programa da Receita.">
        <form method="get" className="mb-3 flex flex-wrap items-end gap-3">
          <input type="hidden" name="aba" value="imposto" />
          <div>
            <label htmlFor="mesImp" className={rotuloCampo}>Mês</label>
            <input id="mesImp" name="mes" type="month" className={campo} defaultValue={r.mes} />
          </div>
          <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Ver</button>
        </form>
        <dl className="grid gap-3 text-sm sm:grid-cols-4">
          {([["Receita de pessoa física", r.carneLeao.receitaPf], ["Livro-caixa usado", r.carneLeao.despesaUsada],
            ["Base de cálculo", r.carneLeao.base], ["Imposto", r.carneLeao.imposto]] as const).map(([rotulo, v]) => (
            <div key={rotulo} className="rounded-md border border-borda bg-superficie p-3">
              <dt className="text-xs text-texto-suave">{rotulo}</dt>
              <dd className="text-lg font-semibold">{reais(v)}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-sm">
          DARF vence em <strong>{dataBr(r.carneLeao.vencimento)}</strong>
          {r.carneLeao.aliquota !== null && <> · alíquota de {String(r.carneLeao.aliquota).replace(".", ",")}%</>}
        </p>
        {r.carneLeao.avisos.length > 0 && (
          <ul className="mt-2 flex flex-col gap-1 text-sm text-aviso">{r.carneLeao.avisos.map((a) => <li key={a}>{a}</li>)}</ul>
        )}
        {r.carneLeao.memoria.length > 0 && (
          <details className="mt-3 rounded-md border border-borda p-3">
            <summary className="cursor-pointer text-sm font-medium">Como esta conta foi feita</summary>
            <ul className="mt-2 flex flex-col gap-1 text-xs text-texto-suave">
              {r.carneLeao.memoria.map((m) => <li key={m}>{m}</li>)}
            </ul>
          </details>
        )}
      </Bloco>

      <Bloco titulo="Lançar no livro-caixa" descricao="Este livro é só seu: nem outro sócio lê o seu.">
        <FormAcao acao={lancarLivroCaixa} rotulo="Lançar" limparAoSalvar>
          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label htmlFor="tipoLivro" className={rotuloCampo}>Tipo *</label>
              <select id="tipoLivro" name="tipo" className={campo} defaultValue="receita_pf">
                <option value="receita_pf">Receita de pessoa física</option>
                <option value="receita_pj">Receita de empresa</option>
                <option value="despesa">Despesa do exercício da profissão</option>
              </select>
            </div>
            <div>
              <label htmlFor="dataLivro" className={rotuloCampo}>Data *</label>
              <input id="dataLivro" name="data" type="date" className={campo} required />
            </div>
            <div>
              <label htmlFor="valorLivro" className={rotuloCampo}>Valor *</label>
              <input id="valorLivro" name="valor" type="number" step="0.01" min="0.01" className={campo} required />
            </div>
            <div>
              <label htmlFor="catLivro" className={rotuloCampo}>Categoria (na despesa)</label>
              <select id="catLivro" name="categoria" className={campo} defaultValue="">
                <option value="">—</option>
                <option value="aluguel">Aluguel</option>
                <option value="agua_luz_telefone">Água, luz, telefone</option>
                <option value="material">Material</option>
                <option value="oab_anuidade">Anuidade da OAB</option>
                <option value="curso">Curso</option>
                <option value="salario_empregado">Salário de empregado</option>
                <option value="outra">Outra</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="descLivro" className={rotuloCampo}>Descrição *</label>
              <input id="descLivro" name="descricao" className={campo} required maxLength={300} />
            </div>
            <div>
              <label htmlFor="pagadorLivro" className={rotuloCampo}>Quem pagou</label>
              <input id="pagadorLivro" name="pagador" className={campo} maxLength={200} />
            </div>
          </div>
        </FormAcao>
      </Bloco>

      <Bloco titulo={`O ano de ${r.ano.ano}`} descricao="O saldo do livro-caixa passa de um mês para o outro, dentro do mesmo ano.">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-sm">
            <thead>
              <tr className="border-b border-borda text-left text-xs uppercase tracking-wide text-texto-suave">
                <th className="py-2 pr-3 font-medium">Mês</th>
                <th className="py-2 pr-3 font-medium">Receita PF</th>
                <th className="py-2 pr-3 font-medium">Despesa</th>
                <th className="py-2 pr-3 font-medium">Base</th>
                <th className="py-2 font-medium">Imposto</th>
              </tr>
            </thead>
            <tbody>
              {r.ano.meses.filter((m) => m.receitaPf > 0 || m.despesa > 0).map((m) => (
                <tr key={m.mes} className="border-b border-borda/50">
                  <td className="py-1.5 pr-3">{mesBr(m.mes)}</td>
                  <td className="py-1.5 pr-3">{reais(m.receitaPf)}</td>
                  <td className="py-1.5 pr-3">{reais(m.despesa)}</td>
                  <td className="py-1.5 pr-3">{reais(m.base)}</td>
                  <td className="py-1.5">{reais(m.imposto)}</td>
                </tr>
              ))}
              <tr className="font-semibold">
                <td className="py-2 pr-3">Ano</td>
                <td className="py-2 pr-3">{reais(r.ano.receitaPfAno)}</td>
                <td className="py-2 pr-3">{reais(r.ano.despesaAno)}</td>
                <td />
                <td className="py-2">{reais(r.ano.impostoAno)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Bloco>
    </>
  );
}

async function PainelExito({ processoId }: { processoId: string }) {
  const [contratos, processos] = await Promise.all([api.contratos(), api.processos()]);
  // Só os contratos de êxito interessam aqui: é neles que a base muda o valor cobrado.
  const comExito = contratos.filter((k) => k.percentual_exito !== null || k.tipo === "exito");
  return (
    <>
      <Bloco
        titulo="Êxito pelo proveito real"
        descricao="20% do valor da causa de um processo que terminou em acordo pela metade é quase o dobro de 20% do que o cliente recebeu. A base do contrato decide."
      >
        {comExito.length === 0
          ? <Vazio texto="Nenhum contrato de êxito." />
          : (
            <ul className="flex flex-col gap-3 text-sm">
              {comExito.map((k) => (
                <li key={k.id} className="rounded-md border border-borda bg-superficie p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">{k.descricao}</span>
                    <span className="text-xs text-texto-suave">
                      {k.pessoa}{k.numero_cnj ? ` · ${k.numero_cnj}` : ""}
                      {k.percentual_exito ? ` · ${String(k.percentual_exito).replace(".", ",")}% de êxito` : ""}
                    </span>
                  </div>
                  <Suspense fallback={<p className="text-xs text-texto-suave">Calculando…</p>}>
                    <ExitoCalculado id={k.id} />
                  </Suspense>
                  <details className="mt-2 text-xs">
                    <summary className="cursor-pointer">Mudar a base ou lançar o proveito</summary>
                    <div className="mt-2">
                      <FormAcao acao={salvarProveito} rotulo="Guardar">
                        <input type="hidden" name="id" value={k.id} />
                        <div className="grid gap-2 sm:grid-cols-3">
                          <div>
                            <label htmlFor={`base-${k.id}`} className={rotuloCampo}>Base do êxito</label>
                            <select id={`base-${k.id}`} name="base" className={campo} defaultValue="">
                              <option value="">— não mudar —</option>
                              <option value="valor_causa">Valor da causa</option>
                              <option value="proveito_real">Proveito real do cliente</option>
                              <option value="valor_fixo_exito">Valor fixo de êxito</option>
                            </select>
                          </div>
                          <div>
                            <label htmlFor={`prov-${k.id}`} className={rotuloCampo}>Proveito do cliente</label>
                            <input id={`prov-${k.id}`} name="proveitoValor" type="number" step="0.01" min="0" className={campo} />
                          </div>
                          <div>
                            <label htmlFor={`provd-${k.id}`} className={rotuloCampo}>Como foi apurado</label>
                            <input id={`provd-${k.id}`} name="proveitoDescricao" className={campo} maxLength={500} />
                          </div>
                        </div>
                      </FormAcao>
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      <Bloco titulo="A conta do caso" descricao="Tudo que entrou e saiu daquele processo, com o gasto próprio separado do que o cliente reembolsa e o custo das horas apontadas.">
        <form method="get" className="mb-3 flex flex-wrap items-end gap-3">
          <input type="hidden" name="aba" value="exito" />
          <div>
            <label htmlFor="processoId" className={rotuloCampo}>Processo</label>
            <select id="processoId" name="processoId" className={campo} defaultValue={processoId}>
              <option value="">escolha</option>
              {processos.map((pr) => <option key={pr.id} value={pr.id}>{pr.numero_cnj}{pr.clientes ? ` · ${pr.clientes}` : ""}</option>)}
            </select>
          </div>
          <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Ver a conta</button>
        </form>
        {processoId && (
          <Suspense fallback={<Carregando texto="Somando…" />}>
            <ContaDoCaso id={processoId} />
          </Suspense>
        )}
      </Bloco>
    </>
  );
}

async function ExitoCalculado({ id }: { id: string }) {
  const r = await api.exitoDoContrato(id);
  return (
    <div className="mt-1">
      <p>
        Base do contrato: <strong>{r.baseDoContrato.replace(/_/g, " ")}</strong>
        {" · "}
        {r.valor === null ? <span className="text-aviso">ainda sem valor de êxito</span> : <>êxito de <strong>{reais(r.valor)}</strong></>}
      </p>
      {r.memoria.length > 0 && <ul className="mt-1 flex flex-col gap-0.5 text-xs text-texto-suave">{r.memoria.map((m) => <li key={m}>{m}</li>)}</ul>}
      {r.avisos.length > 0 && <ul className="mt-1 flex flex-col gap-0.5 text-xs text-aviso">{r.avisos.map((a) => <li key={a}>{a}</li>)}</ul>}
    </div>
  );
}

async function ContaDoCaso({ id }: { id: string }) {
  const r = await api.contaDoProcesso(id);
  return (
    <>
      <dl className="grid gap-3 text-sm sm:grid-cols-4">
        {([["Recebido", r.recebido], ["A receber", r.aReceber], ["Gasto do escritório", r.gastoProprio],
          ["Gasto reembolsável", r.gastoReembolsavel], ["A pagar", r.aPagar], ["Custo das horas", r.custoDeHoras],
          ["Resultado", r.resultado]] as const).map(([rotulo, v]) => (
          <div key={rotulo} className="rounded-md border border-borda bg-superficie p-3">
            <dt className="text-xs text-texto-suave">{rotulo}</dt>
            <dd className={`text-lg font-semibold ${rotulo === "Resultado" && v < 0 ? "text-critico" : ""}`}>{reais(v)}</dd>
          </div>
        ))}
        <div className="rounded-md border border-borda bg-superficie p-3">
          <dt className="text-xs text-texto-suave">Margem</dt>
          <dd className="text-lg font-semibold">{r.margem === null ? "—" : `${String(r.margem).replace(".", ",")}%`}</dd>
        </div>
      </dl>
      <p className="mt-2 text-sm">
        {r.processo.numero} · {r.processo.status}
        {r.processo.resultado ? ` · ${r.processo.resultado}` : ""} · {Math.round(r.minutosApontados / 6) / 10}h apontadas
      </p>
      {r.memoria.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1 text-xs text-texto-suave">{r.memoria.map((m) => <li key={m}>{m}</li>)}</ul>
      )}
    </>
  );
}

async function PainelRegua() {
  const [r, nfse, repasses] = await Promise.all([api.textosRegua(), api.configNfse(), api.repassesSemComprovante()]);
  return (
    <>
      <Bloco titulo="A mensagem da cobrança" descricao={r.aviso}>
        {r.textos.length === 0
          ? <Vazio texto="Nenhum texto próprio: todos os passos usam o texto do SciAdv." />
          : (
            <ul className="flex flex-col gap-2 text-sm">
              {r.textos.map((t) => (
                <li key={t.id} className="rounded-md border border-borda bg-superficie p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">
                      {t.dia === 0 ? "No dia do vencimento" : t.dia < 0 ? `${Math.abs(t.dia)} dia(s) antes` : `${t.dia} dia(s) depois`}
                    </span>
                    <span className="text-xs text-texto-suave">{t.canal}</span>
                  </div>
                  {t.assunto && <div className="text-xs text-texto-suave">Assunto: {t.assunto}</div>}
                  <p className="mt-1 whitespace-pre-wrap text-xs">{t.texto}</p>
                  <div className="mt-2">
                    <FormAcao acao={apagarTextoRegua} rotulo="Apagar" variante="perigo" className="flex items-center gap-2">
                      <input type="hidden" name="id" value={t.id} />
                    </FormAcao>
                  </div>
                </li>
              ))}
            </ul>
          )}
        <div className="mt-3">
          <FormAcao acao={salvarTextoRegua} rotulo="Guardar texto" limparAoSalvar>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="diaRegua" className={rotuloCampo}>Dia do passo *</label>
                <input id="diaRegua" name="dia" type="number" min="-90" max="365" className={campo} required defaultValue={-3} />
                <p className="mt-1 text-xs text-texto-suave">Negativo é antes do vencimento.</p>
              </div>
              <div>
                <label htmlFor="canalRegua" className={rotuloCampo}>Canal *</label>
                <select id="canalRegua" name="canal" className={campo} defaultValue="email">
                  <option value="email">E-mail</option>
                  <option value="whatsapp">WhatsApp</option>
                </select>
              </div>
              <div>
                <label htmlFor="assuntoRegua" className={rotuloCampo}>Assunto (e-mail)</label>
                <input id="assuntoRegua" name="assunto" className={campo} maxLength={200} />
              </div>
            </div>
            <div>
              <label htmlFor="textoRegua" className={rotuloCampo}>Texto *</label>
              <textarea id="textoRegua" name="texto" rows={4} minLength={10} maxLength={4000} className={campo} required />
              <p className="mt-1 text-xs text-texto-suave">Campos: {r.campos.join(" ")}</p>
            </div>
          </FormAcao>
        </div>
      </Bloco>

      <Bloco titulo="Repasses sem comprovante" descricao="É o comprovante que fecha o acerto com o correspondente.">
        {repasses.length === 0
          ? <Vazio texto="Nenhum repasse pago sem comprovante." />
          : (
            <ul className="flex flex-col gap-1 text-sm">
              {repasses.map((x) => (
                <li key={x.id} className="border-b border-borda/50 py-1">
                  {x.para} · {reais(x.valor)} · pago em {dataBr(x.pago_em)}
                  <span className="text-xs text-texto-suave"> · {x.descricao}</span>
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      <Bloco titulo="Nota fiscal no município" descricao={nfse.aviso}>
        {nfse.faltando.length > 0 && (
          <div className="mb-3 rounded-md border border-aviso/50 bg-aviso-fundo p-3 text-sm">
            <div className="font-medium">Falta cadastrar</div>
            <ul className="mt-1 flex flex-col gap-0.5 text-xs">{nfse.faltando.map((f) => <li key={f}>{f}</li>)}</ul>
          </div>
        )}
        <FormAcao acao={salvarConfigNfse} rotulo="Guardar">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="municipioIbge" className={rotuloCampo}>Código IBGE do município</label>
              <input id="municipioIbge" name="municipioIbge" className={campo} maxLength={7} defaultValue={nfse.config?.municipio_ibge ?? ""} />
            </div>
            <div>
              <label htmlFor="inscricaoMunicipal" className={rotuloCampo}>Inscrição municipal</label>
              <input id="inscricaoMunicipal" name="inscricaoMunicipal" className={campo} maxLength={40} defaultValue={nfse.config?.inscricao_municipal ?? ""} />
            </div>
            <div>
              <label htmlFor="codigoServico" className={rotuloCampo}>Código do serviço</label>
              <input id="codigoServico" name="codigoServico" className={campo} maxLength={20} defaultValue={nfse.config?.codigo_servico ?? ""} />
            </div>
            <div>
              <label htmlFor="aliquotaIss" className={rotuloCampo}>Alíquota do ISS (%)</label>
              <input id="aliquotaIss" name="aliquotaIss" type="number" step="0.01" min="0" max="100" className={campo} defaultValue={nfse.config?.aliquota_iss ?? ""} />
            </div>
            <div>
              <label htmlFor="regimeNfse" className={rotuloCampo}>Regime</label>
              <select id="regimeNfse" name="regime" className={campo} defaultValue={nfse.config?.regime ?? ""}>
                <option value="">—</option>
                <option value="simples">Simples Nacional</option>
                <option value="presumido">Lucro presumido</option>
                <option value="real">Lucro real</option>
                <option value="mei">MEI</option>
              </select>
            </div>
            <div>
              <label htmlFor="enderecoNfse" className={rotuloCampo}>Endereço do serviço da prefeitura</label>
              <input id="enderecoNfse" name="endereco" className={campo} maxLength={300} defaultValue={nfse.config?.endereco ?? ""} placeholder="https://..." />
            </div>
          </div>
        </FormAcao>
      </Bloco>
    </>
  );
}
