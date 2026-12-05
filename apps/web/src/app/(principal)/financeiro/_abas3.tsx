import Link from "next/link";
import {
  acaoItemFatura, criarCartao, decidirAprovacao, definirLimiteAprovacao, definirOrcamento, definirQuotas, enviarRelatorioMensal, fecharMes,
  importarFatura, lancarImpostos, ligarRelatorioMensal, reabrirMes, registrarDistribuicao, salvarConfigImpostos,
} from "@/app/acoes";
import { ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { CATEGORIAS_DESPESA, categoriaFinanceira, dataBr, dataLocal, dinheiro } from "@/lib/formato";

// Abas da terceira rodada do financeiro (backlog 251 a 260).

const MES_CURTO = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const rotuloMes = (m: string) => `${MES_CURTO[Number(m.slice(5, 7)) - 1]}/${m.slice(0, 4)}`;

async function carregar<T>(fn: () => Promise<T>): Promise<T | { erro: string }> {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}
const falhou = (x: unknown): x is { erro: string } => !!x && typeof x === "object" && "erro" in x && !Array.isArray(x);

// --- 251: aprovação das contas a pagar -----------------------------------------------------------

export async function Aprovacoes() {
  const a = await carregar(() => api.aprovacoes());
  if (falhou(a)) return <ErroCarga mensagem={a.erro} />;
  return (
    <Secao titulo="Despesas esperando a aprovação do sócio" contagem={a.pendentes.length}>
      {a.pendentes.length === 0 ? <Vazio texto={a.limite === null ? "A aprovação está desligada: defina o valor abaixo para ligar." : "Nada esperando aprovação."} /> : (
        <ul className="divide-y divide-borda text-sm">
          {a.pendentes.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 px-4 py-3">
              <p><span className="font-medium">{p.descricao}</span> · <span className="font-mono">{dinheiro(p.valor)}</span>
                <span className="text-xs text-texto-suave"> · {categoriaFinanceira(p.categoria)} · vence {dataBr(p.vencimento)} · lançada por {p.criado_por}</span>
                {p.boleto_nome && <> · <a href={`/financeiro-boleto/${p.id}`} target="_blank" rel="noreferrer" className="text-xs underline">boleto</a></>}</p>
              <div className="flex flex-wrap gap-3">
                <FormAcao acao={decidirAprovacao} rotulo="Aprovar" className="flex items-center gap-2">
                  <input type="hidden" name="id" value={p.id} /><input type="hidden" name="decisao" value="aprovar" />
                </FormAcao>
                <FormAcao acao={decidirAprovacao} rotulo="Recusar" variante="perigo" className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={p.id} /><input type="hidden" name="decisao" value="recusar" />
                  <input name="motivo" required aria-label={`Motivo da recusa de ${p.descricao}`} placeholder="Motivo" className={`${campo} w-56`} />
                </FormAcao>
              </div>
            </li>
          ))}
        </ul>
      )}
      <FormAcao acao={definirLimiteAprovacao} rotulo="Salvar regra" variante="secundario" className="flex flex-wrap items-end gap-2 border-t border-borda px-4 py-3 text-sm">
        <div>
          <label className={rotuloCampo} htmlFor="ap-limite">Contas a pagar a partir de (R$) esperam o sócio</label>
          <input id="ap-limite" name="limite" inputMode="decimal" defaultValue={a.limite ?? ""} placeholder="vazio = desligado" className={`${campo} w-48`} />
        </div>
        <p className="w-full text-xs text-texto-suave">Vale para a despesa lançada em aberto por quem não é sócio. Enquanto espera, ela não pode ser paga. Você recebe alerta 3 dias antes e no dia do vencimento.</p>
      </FormAcao>
    </Secao>
  );
}

// --- 252: impostos -------------------------------------------------------------------------------

export async function Impostos({ ano }: { ano: string }) {
  const r = await carregar(() => api.impostos(ano));
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  const cfg = r.config;
  return (
    <div className="flex flex-col gap-5">
      <Secao titulo="Regime de impostos">
        <FormAcao acao={salvarConfigImpostos} rotulo="Salvar" variante="secundario" className="grid gap-3 px-4 py-3 text-sm sm:grid-cols-5">
          <div>
            <label className={rotuloCampo} htmlFor="im-regime">Regime</label>
            <select id="im-regime" name="regime" defaultValue={cfg?.regime ?? "simples"} className={campo}>
              <option value="simples">Simples Nacional</option><option value="presumido">Lucro presumido</option>
            </select>
          </div>
          <div><label className={rotuloCampo} htmlFor="im-simples">Alíquota efetiva do DAS (%)</label><input id="im-simples" name="aliquotaSimples" inputMode="decimal" defaultValue={cfg?.aliquotaSimples ?? ""} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="im-iss">ISS (%) no presumido</label><input id="im-iss" name="issAliquota" inputMode="decimal" defaultValue={cfg?.issAliquota ?? ""} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="im-issfixo">ou ISS fixo por mês (R$)</label><input id="im-issfixo" name="issFixoMensal" inputMode="decimal" defaultValue={cfg?.issFixoMensal ?? ""} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="im-issdia">Dia do ISS</label><input id="im-issdia" name="issDia" type="number" min={1} max={31} defaultValue={cfg?.issDia ?? 10} className={campo} /></div>
          <p className="text-xs text-texto-suave sm:col-span-5">
            Provisão sobre a receita recebida no mês (sem reembolsos e repasses). Simples: DAS no dia 20 do mês seguinte. Presumido: PIS (0,65%) e COFINS (3%)
            no dia 25, IRPJ e CSLL por trimestre (32% de presunção, adicional de 10% acima de R$ 60 mil) no último dia útil do mês seguinte.
            Os valores são estimativa: a guia do contador manda. Feriados não entram no cálculo da data.
          </p>
        </FormAcao>
      </Secao>
      <Secao titulo={`Provisão de ${r.ano}`}>
        <div className="flex gap-3 px-4 pt-3 text-sm">
          <Link href={`/financeiro?aba=impostos&ano=${r.ano - 1}`} className="text-destaque underline">← {r.ano - 1}</Link>
          <Link href={`/financeiro?aba=impostos&ano=${r.ano + 1}`} className="text-destaque underline">{r.ano + 1} →</Link>
        </div>
        {!cfg ? <Vazio texto="Defina o regime acima para ver a provisão." /> : (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-texto-suave"><th className="px-4 py-2 font-normal">Competência</th><th className="px-4 py-2 text-right font-normal">Receita</th><th className="px-4 py-2 font-normal">Tributos</th><th className="px-4 py-2 font-normal"><span className="sr-only">Ação</span></th></tr></thead>
            <tbody className="divide-y divide-borda">
              {r.meses.filter((m) => m.receita > 0 || m.tributos.some((t) => t.lancado)).map((m) => (
                <tr key={m.competencia} className="align-top">
                  <td className="px-4 py-2">{rotuloMes(m.competencia)}</td>
                  <td className="px-4 py-2 text-right font-mono">{dinheiro(m.receita)}</td>
                  <td className="px-4 py-2">
                    <ul className="flex flex-col gap-0.5">
                      {m.tributos.map((t) => <li key={t.tributo}>{t.nome}: <span className="font-mono">{dinheiro(t.valor)}</span> <span className="text-xs text-texto-suave">vence {dataBr(t.vencimento)}{t.lancado ? (t.lancado.pago ? " · pago" : " · lançado") : ""}{t.observacao ? ` · ${t.observacao}` : ""}</span></li>)}
                    </ul>
                  </td>
                  <td className="px-4 py-2">
                    {m.fechado && m.tributos.some((t) => !t.lancado && t.valor > 0) && (
                      <FormAcao acao={lancarImpostos} rotulo="Lançar em A pagar" variante="secundario" className="flex flex-col items-start gap-1 text-xs">
                        <input type="hidden" name="competencia" value={m.competencia} />
                      </FormAcao>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Secao>
    </div>
  );
}

// --- 253 e 254: fechamento e relatório -----------------------------------------------------------

export async function Fechamento({ mesAnterior }: { mesAnterior: string }) {
  const [f, rel] = await Promise.all([carregar(() => api.fechamentos()), carregar(() => api.relatorioMensal(mesAnterior))]);
  if (falhou(f)) return <ErroCarga mensagem={f.erro} />;
  const fechadoAnterior = f.some((x) => x.mes === mesAnterior && !x.reaberto_em);
  return (
    <div className="flex flex-col gap-5">
      <Secao titulo="Fechamento do mês" contagem={f.length}>
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          <p className="text-xs text-texto-suave">Mês fechado: nada recebido ou pago nele muda (lançar, baixar, estornar, cancelar) até o sócio reabrir, com o motivo. Contas em aberto continuam livres.</p>
          {!fechadoAnterior && (
            <FormAcao acao={fecharMes} rotulo={`Fechar ${rotuloMes(mesAnterior)}`} className="flex items-center gap-2">
              <input type="hidden" name="mes" value={mesAnterior} />
            </FormAcao>
          )}
          {f.length > 0 && (
            <ul className="divide-y divide-borda rounded-md border border-borda">
              {f.map((x) => (
                <li key={x.mes} className="flex flex-col gap-2 px-3 py-2">
                  <p><span className="font-medium">{rotuloMes(x.mes)}</span> · {x.reaberto_em ? <span className="text-atencao">reaberto por {x.reaberto_por}: {x.motivo_reabertura}</span> : <>fechado por {x.fechado_por} em {dataBr(dataLocal(x.fechado_em))}</>}
                    <span className="text-xs text-texto-suave"> · recebido {dinheiro(x.totais.receitas)}, pago {dinheiro(x.totais.despesas)}, resultado {dinheiro(x.totais.resultado)}</span></p>
                  {x.reaberto_em ? (
                    <FormAcao acao={fecharMes} rotulo="Fechar de novo" variante="secundario" className="flex items-center gap-2 text-xs"><input type="hidden" name="mes" value={x.mes} /></FormAcao>
                  ) : (
                    <details className="text-xs">
                      <summary className="cursor-pointer text-destaque">Reabrir (só o sócio)</summary>
                      <FormAcao acao={reabrirMes} rotulo="Reabrir" variante="perigo" className="mt-2 flex flex-wrap items-center gap-2">
                        <input type="hidden" name="mes" value={x.mes} />
                        <input name="motivo" required minLength={5} aria-label={`Motivo para reabrir ${rotuloMes(x.mes)}`} placeholder="Motivo" className={`${campo} w-72`} />
                      </FormAcao>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Secao>
      {!falhou(rel) && (
        <Secao titulo={`Relatório aos sócios: ${rotuloMes(mesAnterior)}`}>
          <div className="grid gap-3 px-4 py-3 text-sm sm:grid-cols-4">
            <p>Recebido<br /><span className="font-mono text-base font-semibold">{dinheiro(rel.relatorio.recebido)}</span></p>
            <p>Pago<br /><span className="font-mono text-base font-semibold">{dinheiro(rel.relatorio.pago)}</span></p>
            <p>Resultado<br /><span className={`font-mono text-base font-semibold ${rel.relatorio.resultado < 0 ? "text-critico" : "text-ok"}`}>{dinheiro(rel.relatorio.resultado)}</span></p>
            <p>Inadimplência<br /><span className="font-mono text-base font-semibold">{dinheiro(rel.relatorio.inadimplencia.valor)}</span> <span className="text-xs text-texto-suave">({rel.relatorio.inadimplencia.quantidade})</span></p>
            <p className="text-xs text-texto-suave sm:col-span-4">Previsão do mês seguinte: {dinheiro(rel.relatorio.previsao.receber)} a receber e {dinheiro(rel.relatorio.previsao.pagar)} a pagar.
              {rel.enviados.some((e) => e.destinatarios > 0) && ` Últimos envios: ${rel.enviados.filter((e) => e.destinatarios > 0).map((e) => `${rotuloMes(e.mes)} (${e.destinatarios} sócio(s))`).join(", ")}.`}</p>
          </div>
          <div className="flex flex-wrap gap-4 border-t border-borda px-4 py-3">
            <FormAcao acao={enviarRelatorioMensal} rotulo="Enviar agora aos sócios" variante="secundario" className="flex items-center gap-2">
              <input type="hidden" name="mes" value={mesAnterior} />
            </FormAcao>
            <FormAcao acao={ligarRelatorioMensal} rotulo="Salvar" variante="secundario" className="flex items-center gap-2 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" name="ligado" defaultChecked={rel.ligado} /> Enviar sozinho todo começo de mês</label>
            </FormAcao>
          </div>
        </Secao>
      )}
    </div>
  );
}

// --- 256: orçamento ------------------------------------------------------------------------------

export async function Orcamento({ ano }: { ano: string }) {
  const o = await carregar(() => api.orcamento(ano));
  if (falhou(o)) return <ErroCarga mensagem={o.erro} />;
  const linhas = o.linhas.filter((l) => l.previsto > 0 || l.realizado > 0);
  return (
    <div className="flex flex-col gap-5">
      <Secao titulo={`Orçamento de ${o.ano}: previsto × realizado`}>
        <div className="flex gap-3 px-4 pt-3 text-sm">
          <Link href={`/financeiro?aba=orcamento&ano=${o.ano - 1}`} className="text-destaque underline">← {o.ano - 1}</Link>
          <Link href={`/financeiro?aba=orcamento&ano=${o.ano + 1}`} className="text-destaque underline">{o.ano + 1} →</Link>
        </div>
        {linhas.length === 0 ? <Vazio texto="Sem orçamento nem movimento neste ano." /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-texto-suave"><th className="px-3 py-2 font-normal">Centro</th>{MES_CURTO.map((m) => <th key={m} className="px-2 py-2 text-right font-normal">{m}</th>)}<th className="px-3 py-2 text-right font-normal">Ano</th></tr></thead>
              <tbody className="divide-y divide-borda">
                {linhas.map((l) => (
                  <tr key={`${l.centroId}-${l.natureza}`}>
                    <th scope="row" className="px-3 py-1.5 text-left font-normal">{l.centro}<br /><span className="text-texto-suave">{l.natureza === "receita" ? "receita" : "despesa"}</span></th>
                    {l.meses.map((m) => {
                      const fora = m.previsto > 0 && (l.natureza === "despesa" ? m.realizado > m.previsto : m.realizado < m.previsto);
                      return <td key={m.mes} className="px-2 py-1.5 text-right font-mono"><span className="text-texto-suave">{m.previsto ? Math.round(m.previsto).toLocaleString("pt-BR") : "—"}</span><br /><span className={fora ? "text-atencao" : ""}>{Math.round(m.realizado).toLocaleString("pt-BR")}</span></td>;
                    })}
                    <td className="px-3 py-1.5 text-right font-mono">{dinheiro(l.previsto)}<br />{dinheiro(l.realizado)}{l.percentual !== null && <span className="text-texto-suave"> ({l.percentual}%)</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="px-4 py-2 text-xs text-texto-suave">Em cada mês: em cima o previsto, embaixo o realizado (pago ou recebido). Em laranja, despesa acima ou receita abaixo do previsto. O realizado por centro vem do rateio de cada lançamento.</p>
          </div>
        )}
      </Secao>
      <Secao titulo="Definir orçamento">
        <FormAcao acao={definirOrcamento} rotulo="Salvar" variante="secundario" className="grid gap-3 px-4 py-3 text-sm sm:grid-cols-4">
          <input type="hidden" name="ano" value={o.ano} />
          <div>
            <label className={rotuloCampo} htmlFor="or-centro">Centro de custo</label>
            <select id="or-centro" name="centroId" defaultValue="" className={campo}>
              <option value="">Escritório todo</option>{o.centros.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="or-nat">Natureza</label>
            <select id="or-nat" name="natureza" defaultValue="despesa" className={campo}><option value="despesa">Despesa</option><option value="receita">Receita</option></select>
          </div>
          <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="or-anual">Valor do ano (dividido pelos 12 meses)</label><input id="or-anual" name="anual" inputMode="decimal" className={campo} /></div>
          <details className="sm:col-span-4">
            <summary className="cursor-pointer text-xs text-destaque">ou mês a mês</summary>
            <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-6">
              {MES_CURTO.map((m, i) => <div key={m}><label className={rotuloCampo} htmlFor={`or-m${i + 1}`}>{m}</label><input id={`or-m${i + 1}`} name={`m${i + 1}`} inputMode="decimal" className={campo} /></div>)}
            </div>
          </details>
        </FormAcao>
      </Secao>
    </div>
  );
}

// --- 257: risco de inadimplência -----------------------------------------------------------------

const TOM_RISCO: Record<string, string> = { alto: "text-critico", medio: "text-atencao", baixo: "text-ok" };

export async function Inadimplencia() {
  const r = await carregar(() => api.riscoClientes());
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  return (
    <Secao titulo="Risco de inadimplência por cliente" contagem={r.length}>
      {r.length === 0 ? <Vazio texto="Nenhum cliente com cobrança vencida ainda." /> : (
        <ul className="divide-y divide-borda text-sm">
          {r.map((c) => (
            <li key={c.pessoaId} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5">
              <span><Link href={`/clientes/${c.pessoaId}`} className="font-medium underline">{c.nome}</Link> · <span className={`font-medium ${TOM_RISCO[c.nivel]}`}>risco {c.nivel === "medio" ? "médio" : c.nivel}</span>
                <span className="block text-xs text-texto-suave">{c.motivo}</span></span>
              {c.valorVencido > 0 && <span className="font-mono text-critico">{dinheiro(c.valorVencido)} vencido</span>}
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-borda px-4 py-2 text-xs text-texto-suave">Pelos últimos 3 anos: pagamentos com mais de 5 dias de atraso, o atraso médio e o que está vencido agora.</p>
    </Secao>
  );
}

// --- 259: distribuição de lucros -----------------------------------------------------------------

export async function Socios({ de, ate, reserva }: { de: string; ate: string; reserva: string }) {
  const [s, sim] = await Promise.all([carregar(() => api.socios()), carregar(() => api.simularDistribuicao({ de, ate, reservaPercentual: reserva }))]);
  if (falhou(s)) return <ErroCarga mensagem={s.erro} />;
  return (
    <div className="flex flex-col gap-5">
      <Secao titulo="Quotas dos sócios">
        <FormAcao acao={definirQuotas} rotulo="Salvar quotas" variante="secundario" className="flex flex-col gap-2 px-4 py-3 text-sm">
          {s.quotas.map((q) => (
            <div key={q.usuarioId} className="flex items-center gap-2">
              <input type="hidden" name="usuarioId" value={q.usuarioId} />
              <label htmlFor={`q-${q.usuarioId}`} className="w-56">{q.nome}</label>
              <input id={`q-${q.usuarioId}`} name="percentual" inputMode="decimal" defaultValue={q.percentual ?? ""} className={`${campo} w-24`} /> %
            </div>
          ))}
          <p className="text-xs text-texto-suave">Somam 100%. Só o sócio muda.</p>
        </FormAcao>
      </Secao>
      <Secao titulo="Distribuir o lucro de um período">
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          <form className="flex flex-wrap items-end gap-2" aria-label="Período da distribuição">
            <input type="hidden" name="aba" value="socios" />
            <div><label className={rotuloCampo} htmlFor="ds-de">De</label><input id="ds-de" name="de" type="date" defaultValue={de} className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="ds-ate">Até</label><input id="ds-ate" name="ate" type="date" defaultValue={ate} className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="ds-res">Reserva (%)</label><input id="ds-res" name="reserva" inputMode="decimal" defaultValue={reserva} className={`${campo} w-24`} /></div>
            <button className="rounded-md border border-borda px-3 py-2 hover:bg-fundo">Calcular</button>
          </form>
          {falhou(sim) ? <p className="text-atencao">{sim.erro}</p> : (
            <>
              <p>Recebido {dinheiro(sim.receitas)} − pago {dinheiro(sim.despesas)} = <strong>{dinheiro(sim.resultado)}</strong>; reserva {dinheiro(sim.reserva)}; a distribuir <strong>{dinheiro(sim.distribuido)}</strong>.</p>
              <ul className="flex flex-col gap-0.5">{sim.itens.map((i) => <li key={i.usuarioId}>{i.nome} ({i.percentual.toLocaleString("pt-BR")}%): <span className="font-mono">{dinheiro(i.valor)}</span></li>)}</ul>
              {sim.distribuido > 0 && (
                <FormAcao acao={registrarDistribuicao} rotulo="Registrar a distribuição" className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="de" value={de} /><input type="hidden" name="ate" value={ate} /><input type="hidden" name="reservaPercentual" value={reserva} />
                  <input name="observacao" aria-label="Observação da distribuição" placeholder="Observação (opcional)" className={`${campo} w-72`} />
                </FormAcao>
              )}
            </>
          )}
        </div>
      </Secao>
      <Secao titulo="Distribuições registradas" contagem={s.distribuicoes.length}>
        {s.distribuicoes.length === 0 ? <Vazio texto="Nenhuma ainda." /> : (
          <ul className="divide-y divide-borda text-sm">
            {s.distribuicoes.map((d) => (
              <li key={d.id} className="px-4 py-2.5">
                <p><span className="font-medium">{dataBr(d.de)} a {dataBr(d.ate)}</span>: {dinheiro(d.distribuido)} <span className="text-xs text-texto-suave">(resultado {dinheiro(Number(d.receitas) - Number(d.despesas))}, reserva {dinheiro(d.reserva)}) · {d.criado_por}{d.observacao ? ` · ${d.observacao}` : ""}</span></p>
                <p className="text-xs text-texto-suave">{d.itens.map((i) => `${i.nome}: ${dinheiro(i.valor)}`).join(" · ")}</p>
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </div>
  );
}

// --- 260: cartão de crédito ----------------------------------------------------------------------

export async function Cartao({ cartaoId, mes }: { cartaoId?: string; mes?: string }) {
  const cartoes = await carregar(() => api.cartoes());
  if (falhou(cartoes)) return <ErroCarga mensagem={cartoes.erro} />;
  const atual = cartoes.find((k) => k.id === cartaoId) ?? cartoes[0];
  const f = atual ? await carregar(() => api.faturaCartao(atual.id, mes)) : null;
  return (
    <div className="flex flex-col gap-5">
      <Secao titulo="Cartões do escritório" contagem={cartoes.length}>
        {cartoes.length > 0 && (
          <p className="flex flex-wrap gap-3 px-4 py-3 text-sm">
            {cartoes.map((k) => <Link key={k.id} href={`/financeiro?aba=cartao&cartao=${k.id}`} aria-current={k.id === atual?.id ? "page" : undefined} className={k.id === atual?.id ? "font-medium" : "text-destaque underline"}>{k.nome}{k.final ? ` (final ${k.final})` : ""}{k.pendentes ? ` · ${k.pendentes} a conciliar` : ""}</Link>)}
          </p>
        )}
        <details className="border-t border-borda px-4 py-3" open={cartoes.length === 0}>
          <summary className="cursor-pointer text-sm font-medium text-destaque">+ Novo cartão</summary>
          <FormAcao acao={criarCartao} rotulo="Cadastrar" limparAoSalvar className="mt-3 flex flex-wrap items-end gap-2 text-sm">
            <div><label className={rotuloCampo} htmlFor="ct-nome">Nome</label><input id="ct-nome" name="nome" required maxLength={60} placeholder="Visa do escritório" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="ct-final">Final</label><input id="ct-final" name="final" maxLength={4} inputMode="numeric" className={`${campo} w-20`} /></div>
            <div><label className={rotuloCampo} htmlFor="ct-dia">Dia do vencimento</label><input id="ct-dia" name="diaVencimento" required type="number" min={1} max={31} className={`${campo} w-24`} /></div>
          </FormAcao>
        </details>
      </Secao>
      {atual && (
        <Secao titulo={`Fatura${f && !falhou(f) && f.mes ? ` de ${rotuloMes(f.mes)}` : ""}`} contagem={f && !falhou(f) ? f.itens.length : undefined}>
          <FormAcao acao={importarFatura} rotulo="Importar" variante="secundario" className="flex flex-wrap items-end gap-2 border-b border-borda px-4 py-3 text-sm">
            <input type="hidden" name="cartaoId" value={atual.id} />
            <div><label className={rotuloCampo} htmlFor="ct-arq">Fatura em OFX ou CSV (data; descrição; valor)</label><input id="ct-arq" name="arquivo" type="file" required accept=".ofx,.csv,text/csv" className="text-sm" /></div>
          </FormAcao>
          {!f || falhou(f) ? <ErroCarga mensagem={f && falhou(f) ? f.erro : "Sem fatura."} /> : f.itens.length === 0 ? <Vazio texto="Importe a fatura exportada no site do banco." /> : (
            <>
              <p className="flex flex-wrap gap-3 px-4 pt-3 text-xs">{f.faturas.map((m) => <Link key={m} href={`/financeiro?aba=cartao&cartao=${atual.id}&fatura=${m}`} className={m === f.mes ? "font-medium" : "text-destaque underline"}>{rotuloMes(m)}</Link>)}</p>
              <ul className="divide-y divide-borda text-sm">
                {f.itens.map((i) => (
                  <li key={i.id} className={`flex flex-col gap-1.5 px-4 py-2.5 ${i.situacao === "ignorado" ? "opacity-60" : ""}`}>
                    <p><span className="font-mono text-xs text-texto-suave">{dataBr(i.data)}</span> {i.descricao} · <span className="font-mono">{dinheiro(i.valor)}</span>
                      <span className="text-xs text-texto-suave"> · {i.situacao === "conciliado" ? `conciliado com ${i.lancamento}` : i.situacao === "ignorado" ? "ignorado" : "a conciliar"}</span></p>
                    {i.situacao === "pendente" && (
                      <div className="flex flex-wrap gap-2 text-xs">
                        {i.sugestoes.slice(0, 2).map((s) => (
                          <FormAcao key={s.id} acao={acaoItemFatura} rotulo={`É "${s.descricao}"`} variante="secundario" className="flex items-center gap-1">
                            <input type="hidden" name="id" value={i.id} /><input type="hidden" name="acao" value="conciliar" /><input type="hidden" name="lancamentoId" value={s.id} />
                          </FormAcao>
                        ))}
                        <FormAcao acao={acaoItemFatura} rotulo="Lançar despesa" variante="secundario" className="flex items-center gap-1">
                          <input type="hidden" name="id" value={i.id} /><input type="hidden" name="acao" value="lancar" />
                          <select name="categoria" aria-label={`Categoria de ${i.descricao}`} defaultValue="outros" className={`${campo} w-36`}>
                            {CATEGORIAS_DESPESA.map((c) => <option key={c} value={c}>{categoriaFinanceira(c)}</option>)}
                          </select>
                        </FormAcao>
                        <FormAcao acao={acaoItemFatura} rotulo="Ignorar" variante="secundario" className="flex items-center gap-1">
                          <input type="hidden" name="id" value={i.id} /><input type="hidden" name="acao" value="ignorar" />
                        </FormAcao>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              <p className="border-t border-borda px-4 py-2 text-right text-sm">Total da fatura: <span className="font-mono font-semibold">{dinheiro(f.total)}</span></p>
            </>
          )}
        </Secao>
      )}
    </div>
  );
}
