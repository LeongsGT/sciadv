import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { abrirCumprimento, baixarParcelaAcordo, criarAcordo, marcarDescumprimento, salvarGarantiaAcordo } from "@/app/acoes";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { Bloco } from "../areas/_bloco";
import { campo, rotuloCampo } from "@/lib/estilos";

export const metadata: Metadata = { title: "Acordos" };

// Acordo como objeto próprio (backlog 366), a audiência una (364) e o cumprimento de sentença (367).

const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBr = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "—");

const ESTADO: Record<string, { texto: string; tom: string }> = {
  em_curso: { texto: "em curso", tom: "text-texto-suave" },
  descumprido: { texto: "descumprido", tom: "text-critico" },
  em_execucao: { texto: "em execução", tom: "text-aviso" },
  quitado: { texto: "quitado", tom: "text-ok" },
  cancelado: { texto: "cancelado", tom: "text-texto-suave" },
};

export default function Acordos({ searchParams }: PageProps<"/acordos">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Acordos</h1>
        <p className="text-sm text-texto-suave">
          O acordo tem parcelas, garantia e o que acontece se descumprir — escrito na hora de fechar, não na hora da briga.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/acordos">["searchParams"] }) {
  const sp = await searchParams;
  const id = typeof sp.id === "string" ? sp.id : undefined;
  if (id) return <Detalhe id={id} />;

  let lista;
  let agenda;
  try {
    [lista, agenda] = await Promise.all([api.acordos(), api.acordoAgenda(30)]);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para carregar os acordos. Acordo é dinheiro: precisa da permissão do financeiro."} />;
  }

  return (
    <div className="flex flex-col gap-4">
      {(agenda.atrasadas.length > 0 || agenda.proximas.length > 0) && (
        <Bloco titulo="Parcelas" descricao="O que atrasou e o que vence nos próximos 30 dias.">
          {agenda.atrasadas.length > 0 && (
            <div>
              <div className="text-sm font-medium text-critico">Em atraso ({agenda.atrasadas.length})</div>
              <ul className="mt-1 flex flex-col gap-1 text-sm">
                {agenda.atrasadas.slice(0, 10).map((p) => (
                  <li key={`${p.acordo_id}-${p.numero}`}>
                    <Link href={`/acordos?id=${p.acordo_id}`} className="underline">{p.titulo}</Link>
                    {" "}· parcela {p.numero} · {reais(Number(p.valor))} · venceu em {dataBr(p.vencimento)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {agenda.proximas.length > 0 && (
            <div className="mt-3">
              <div className="text-sm font-medium">A vencer ({agenda.proximas.length})</div>
              <ul className="mt-1 flex flex-col gap-1 text-sm">
                {agenda.proximas.slice(0, 10).map((p) => (
                  <li key={`${p.acordo_id}-${p.numero}`}>
                    <Link href={`/acordos?id=${p.acordo_id}`} className="underline">{p.titulo}</Link>
                    {" "}· parcela {p.numero} · {reais(Number(p.valor))} · {dataBr(p.vencimento)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Bloco>
      )}

      <Bloco titulo="Acordos do escritório">
        {lista.length === 0
          ? <Vazio texto="Nenhum acordo cadastrado ainda." />
          : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm">
                <thead>
                  <tr className="border-b border-borda text-left text-xs uppercase tracking-wide text-texto-suave">
                    <th className="py-2 pr-3 font-medium">Acordo</th>
                    <th className="py-2 pr-3 font-medium">Valor</th>
                    <th className="py-2 pr-3 font-medium">Parcelas</th>
                    <th className="py-2 font-medium">Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {lista.map((a) => (
                    <tr key={a.id} className="border-b border-borda/50">
                      <td className="py-2 pr-3">
                        <Link href={`/acordos?id=${a.id}`} className="underline">{a.titulo}</Link>
                        <div className="text-xs text-texto-suave">{a.numero_cnj ?? a.pessoa ?? "sem processo"} · firmado em {dataBr(a.firmado_em)}</div>
                      </td>
                      <td className="py-2 pr-3">{reais(Number(a.valor_total))}</td>
                      <td className="py-2 pr-3">
                        {a.parcelas}
                        {Number(a.atrasadas) > 0 && <span className="text-critico"> ({a.atrasadas} em atraso)</span>}
                      </td>
                      <td className={`py-2 ${ESTADO[a.estado]?.tom ?? ""}`}>{ESTADO[a.estado]?.texto ?? a.estado}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Bloco>

      <Bloco titulo="Novo acordo" descricao="As parcelas são geradas na hora; a sobra dos centavos vai na primeira.">
        <FormAcao acao={criarAcordo} rotulo="Guardar acordo" limparAoSalvar>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="titulo" className={rotuloCampo}>Título *</label>
              <input id="titulo" name="titulo" className={campo} required maxLength={200} />
            </div>
            <div>
              <label htmlFor="valorTotal" className={rotuloCampo}>Valor total *</label>
              <input id="valorTotal" name="valorTotal" type="number" step="0.01" min="0.01" className={campo} required />
            </div>
            <div>
              <label htmlFor="papel" className={rotuloCampo}>Atuamos para</label>
              <select id="papel" name="papel" className={campo} defaultValue="credor">
                <option value="credor">Credor (vamos receber)</option>
                <option value="devedor">Devedor (vamos pagar)</option>
              </select>
            </div>
            <div>
              <label htmlFor="firmadoEm" className={rotuloCampo}>Firmado em *</label>
              <input id="firmadoEm" name="firmadoEm" type="date" className={campo} required />
            </div>
            <div>
              <label htmlFor="homologadoEm" className={rotuloCampo}>Homologado em</label>
              <input id="homologadoEm" name="homologadoEm" type="date" className={campo} />
            </div>
            <div>
              <label htmlFor="parcelas" className={rotuloCampo}>Número de parcelas *</label>
              <input id="parcelas" name="parcelas" type="number" min="1" max="999" className={campo} defaultValue={1} required />
            </div>
            <div>
              <label htmlFor="entrada" className={rotuloCampo}>Entrada</label>
              <input id="entrada" name="entrada" type="number" step="0.01" min="0" className={campo} />
            </div>
            <div>
              <label htmlFor="primeiroVencimento" className={rotuloCampo}>Primeiro vencimento *</label>
              <input id="primeiroVencimento" name="primeiroVencimento" type="date" className={campo} required />
            </div>
            <div>
              <label htmlFor="correcao" className={rotuloCampo}>Correção das parcelas</label>
              <select id="correcao" name="correcao" className={campo} defaultValue="nenhuma">
                <option value="nenhuma">Nenhuma</option>
                <option value="ipca">IPCA</option>
                <option value="inpc">INPC</option>
                <option value="ipca_e">IPCA-E</option>
                <option value="igpm">IGP-M</option>
                <option value="selic">SELIC</option>
              </select>
            </div>
            <div>
              <label htmlFor="multaAtraso" className={rotuloCampo}>Multa do atraso (%)</label>
              <input id="multaAtraso" name="multaAtraso" type="number" step="0.01" min="0" max="100" className={campo} />
            </div>
            <div>
              <label htmlFor="jurosAtraso" className={rotuloCampo}>Juros do atraso (% ao mês)</label>
              <input id="jurosAtraso" name="jurosAtraso" type="number" step="0.01" min="0" max="10" className={campo} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="descumprimento" className={rotuloCampo}>O que acontece se descumprir</label>
              <textarea id="descumprimento" name="descumprimento" rows={2} maxLength={2000} className={campo}
                placeholder="Ex.: vencimento antecipado das demais parcelas e execução do acordo." />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="processoId" className={rotuloCampo}>Processo (opcional)</label>
              <input id="processoId" name="processoId" className={campo} placeholder="identificador do processo" />
            </div>
          </div>
        </FormAcao>
      </Bloco>

      <Bloco titulo="Cumprimento de sentença" descricao="Do trânsito em julgado saem o prazo de 15 dias úteis do art. 523 e a peça em rascunho, no mesmo processo.">
        <FormAcao acao={abrirCumprimento} rotulo="Abrir o cumprimento">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="processoCumprimento" className={rotuloCampo}>Processo *</label>
              <input id="processoCumprimento" name="processoId" className={campo} required placeholder="identificador do processo" />
            </div>
            <div>
              <label htmlFor="transitoEm" className={rotuloCampo}>Trânsito em julgado *</label>
              <input id="transitoEm" name="transitoEm" type="date" className={campo} required />
            </div>
          </div>
          <p className="text-xs text-texto-suave">
            O cálculo do débito não sai daqui: ele é feito na tela de liquidação, com a regra do tribunal, porque os valores e o termo
            inicial dos juros são decisão de quem assina.
          </p>
        </FormAcao>
      </Bloco>
    </div>
  );
}

async function Detalhe({ id }: { id: string }) {
  let d;
  try {
    d = await api.acordo(id);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para carregar o acordo."} />;
  }
  const estado = String(d.acordo.estado);
  return (
    <div className="flex flex-col gap-4">
      <Link href="/acordos" className="text-sm underline">Voltar aos acordos</Link>

      <Bloco titulo={d.acordo.titulo} descricao={d.situacao.recado}>
        <div className="grid gap-3 text-sm sm:grid-cols-3">
          <div className="rounded-md border border-borda bg-superficie p-3">
            <div className="text-xs text-texto-suave">Pago</div>
            <div className="text-lg font-semibold">{reais(d.situacao.pago)}</div>
          </div>
          <div className="rounded-md border border-borda bg-superficie p-3">
            <div className="text-xs text-texto-suave">Em aberto</div>
            <div className="text-lg font-semibold">{reais(d.situacao.aberto)}</div>
          </div>
          <div className="rounded-md border border-borda bg-superficie p-3">
            <div className="text-xs text-texto-suave">Situação</div>
            <div className={`text-lg font-semibold ${ESTADO[estado]?.tom ?? ""}`}>{ESTADO[estado]?.texto ?? estado}</div>
          </div>
        </div>
        {d.acordo.descumprimento && (
          <p className="mt-3 text-sm">
            <span className="font-medium">Se descumprir:</span> {d.acordo.descumprimento}
          </p>
        )}
        {d.encargos && (
          <div className="mt-3 rounded-md border border-aviso/50 bg-aviso-fundo p-3 text-sm">
            <div className="font-medium">Com a multa e os juros do acordo: {reais(d.encargos.total)}</div>
            <ul className="mt-1 flex flex-col gap-1 text-xs">
              {d.encargos.memoria.map((m) => <li key={m}>{m}</li>)}
            </ul>
          </div>
        )}
      </Bloco>

      <Bloco titulo="Parcelas">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-sm">
            <thead>
              <tr className="border-b border-borda text-left text-xs uppercase tracking-wide text-texto-suave">
                <th className="py-2 pr-3 font-medium">Nº</th>
                <th className="py-2 pr-3 font-medium">Valor</th>
                <th className="py-2 pr-3 font-medium">Vencimento</th>
                <th className="py-2 font-medium">Baixa</th>
              </tr>
            </thead>
            <tbody>
              {d.parcelas.map((p) => (
                <tr key={p.id} className="border-b border-borda/50">
                  <td className="py-2 pr-3">{p.numero}</td>
                  <td className="py-2 pr-3">{reais(p.valor)}</td>
                  <td className="py-2 pr-3">{dataBr(p.vencimento)}</td>
                  <td className="py-2">
                    {p.pagoEm
                      ? (
                        <FormAcao acao={baixarParcelaAcordo} rotulo="Desfazer" variante="secundario" pendente="Desfazendo…" className="flex items-center gap-2">
                          <input type="hidden" name="id" value={id} />
                          <input type="hidden" name="numero" value={p.numero} />
                          <input type="hidden" name="desfazer" value="sim" />
                          <span className="text-xs text-ok">pago em {dataBr(p.pagoEm)} ({reais(p.valorPago ?? 0)})</span>
                        </FormAcao>
                      )
                      : (
                        <FormAcao acao={baixarParcelaAcordo} rotulo="Baixar" pendente="Baixando…" className="flex flex-wrap items-center gap-2">
                          <input type="hidden" name="id" value={id} />
                          <input type="hidden" name="numero" value={p.numero} />
                          <input aria-label={`Data do pagamento da parcela ${p.numero}`} name="pagoEm" type="date" className={`${campo} w-36`} required />
                          <input aria-label={`Valor pago da parcela ${p.numero}`} name="valorPago" type="number" step="0.01" min="0" defaultValue={p.valor} className={`${campo} w-28`} required />
                        </FormAcao>
                      )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Bloco>

      <Bloco titulo="Garantias" descricao="Fiança, caução, seguro, penhora: o que sustenta o acordo se ele não for pago.">
        {d.garantias.length === 0
          ? <Vazio texto="Nenhuma garantia lançada." />
          : (
            <ul className="flex flex-col gap-1 text-sm">
              {d.garantias.map((g) => (
                <li key={g.id}>
                  <span className="font-medium">{g.tipo}</span> · {g.descricao}
                  {g.valor !== null && <> · {reais(g.valor)}</>}
                  {g.vence_em && <> · vence em {dataBr(g.vence_em)}</>}
                </li>
              ))}
            </ul>
          )}
        <div className="mt-3">
          <FormAcao acao={salvarGarantiaAcordo} rotulo="Guardar garantia" limparAoSalvar>
            <input type="hidden" name="id" value={id} />
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="tipoGarantia" className={rotuloCampo}>Tipo *</label>
                <select id="tipoGarantia" name="tipo" className={campo} defaultValue="fianca">
                  <option value="fianca">Fiança</option>
                  <option value="aval">Aval</option>
                  <option value="hipoteca">Hipoteca</option>
                  <option value="alienacao">Alienação</option>
                  <option value="caucao">Caução</option>
                  <option value="seguro">Seguro</option>
                  <option value="penhora">Penhora</option>
                  <option value="outra">Outra</option>
                </select>
              </div>
              <div>
                <label htmlFor="valorGarantia" className={rotuloCampo}>Valor</label>
                <input id="valorGarantia" name="valor" type="number" step="0.01" min="0" className={campo} />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="descricaoGarantia" className={rotuloCampo}>Descrição *</label>
                <input id="descricaoGarantia" name="descricao" className={campo} required maxLength={500} />
              </div>
              <div>
                <label htmlFor="venceGarantia" className={rotuloCampo}>Vence em</label>
                <input id="venceGarantia" name="venceEm" type="date" className={campo} />
              </div>
            </div>
          </FormAcao>
        </div>
      </Bloco>

      {estado !== "quitado" && (
        <Bloco titulo="Descumprimento" descricao="Reconhecer o descumprimento fica na trilha de auditoria: é a partir dele que a execução do acordo anda.">
          <FormAcao acao={marcarDescumprimento} rotulo="Marcar" variante="secundario">
            <input type="hidden" name="id" value={id} />
            <div>
              <label htmlFor="estadoAcordo" className={rotuloCampo}>Novo estado *</label>
              <select id="estadoAcordo" name="estado" className={campo} defaultValue="descumprido">
                <option value="descumprido">Descumprido</option>
                <option value="em_execucao">Em execução do acordo</option>
                <option value="cancelado">Cancelado</option>
              </select>
            </div>
          </FormAcao>
        </Bloco>
      )}
    </div>
  );
}
