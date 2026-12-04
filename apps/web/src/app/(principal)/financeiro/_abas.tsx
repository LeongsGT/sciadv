import Link from "next/link";
import {
  apagarMeta, cancelarAdiantamento, conciliarExtrato, criarCentro, executarRegua, faturarHoras, ignorarExtrato, importarExtrato, lancarDoExtrato,
  lancarPrevisto, movimentarAdiantamento, preverHonorarios, previstoPerdido, ratearLancamento, salvarMeta, salvarPlanoContas, salvarRegua,
  salvarValoresHora, usarAdiantamento,
} from "@/app/acoes";
import { ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { area, AREAS, CATEGORIAS_DESPESA, CATEGORIAS_RECEITA, categoriaFinanceira, dataBr, dinheiro, FORMAS_PAGAMENTO, formaPagamento } from "@/lib/formato";

// Abas da segunda rodada do financeiro (backlog 171 a 180).

const MES_CURTO = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const rotuloMes = (m: string) => `${MES_CURTO[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`;
const horas = (min: number) => `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;
const somarDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function carregar<T>(fn: () => Promise<T>): Promise<T | { erro: string }> {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}
const falhou = (x: unknown): x is { erro: string } => !!x && typeof x === "object" && "erro" in x && !Array.isArray(x);

// --- 171: conciliação bancária -------------------------------------------------------------------

export async function Conciliacao({ situacao }: { situacao: string }) {
  const r = await carregar(() => api.extrato(situacao));
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  const abas = [["pendente", "Pendentes"], ["conciliado", "Conciliados"], ["ignorado", "Ignorados"]] as const;
  return (
    <div className="flex flex-col gap-4">
      <Secao titulo="Importar extrato do banco">
        <div className="px-4 py-3 text-sm">
          <p className="mb-3 text-xs text-texto-suave">
            No site ou aplicativo do banco, exporte o extrato em OFX (às vezes chamado &quot;Money&quot; ou &quot;Quicken&quot;). Movimentos já
            importados não se repetem. O que já tem baixa com o mesmo valor e data é conciliado sozinho; o resto aparece com sugestões.
          </p>
          <FormAcao acao={importarExtrato} rotulo="Importar" pendente="Lendo o extrato…" className="flex flex-wrap items-end gap-2">
            <div>
              <label className={rotuloCampo} htmlFor="ofx">Arquivo OFX</label>
              <input id="ofx" name="arquivo" type="file" accept=".ofx,.OFX,application/x-ofx" required className="text-sm" />
            </div>
          </FormAcao>
        </div>
      </Secao>
      <nav aria-label="Situação dos movimentos" className="flex gap-2 text-sm">
        {abas.map(([id, rotulo]) => (
          <Link key={id} href={`/financeiro?aba=conciliacao&situacao=${id}`} aria-current={situacao === id ? "page" : undefined}
                className={`rounded-full border px-3 py-1 ${situacao === id ? "border-destaque bg-destaque text-superficie" : "border-borda hover:bg-fundo"}`}>{rotulo}</Link>
        ))}
      </nav>
      <Secao titulo="Movimentos do extrato" contagem={r.itens.length}>
        {!r.itens.length ? <Vazio texto={situacao === "pendente" ? "Nada pendente de conciliação." : "Nenhum movimento."} /> : (
          <ul className="divide-y divide-borda">
            {r.itens.map((i) => (
              <li key={i.id} className="flex flex-col gap-2 px-4 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm"><span className="text-texto-suave">{dataBr(i.data)}</span> · {i.descricao || "(sem descrição)"} <span className="text-xs text-texto-suave">· {i.conta}</span></p>
                  <span className={`font-mono text-sm font-semibold ${i.valor > 0 ? "text-ok" : "text-critico"}`}>{i.valor > 0 ? "+" : "−"}{dinheiro(Math.abs(i.valor))}</span>
                </div>
                {i.situacao === "conciliado" && <p className="text-xs text-texto-suave">Conciliado com: {i.lancamento}</p>}
                {i.situacao === "ignorado" && (
                  <FormAcao acao={ignorarExtrato} rotulo="Voltar para pendentes" variante="secundario" className="flex items-center gap-2 text-xs">
                    <input type="hidden" name="id" value={i.id} /><input type="hidden" name="desfazer" value="sim" />
                  </FormAcao>
                )}
                {i.situacao === "pendente" && (
                  <div className="flex flex-col gap-2 text-xs">
                    {i.sugestoes.map((s) => (
                      <FormAcao key={s.id} acao={conciliarExtrato} rotulo={s.jaBaixado ? "Conciliar" : "Conciliar e dar baixa"} variante="secundario"
                                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-borda px-2 py-1.5">
                        <input type="hidden" name="id" value={i.id} /><input type="hidden" name="lancamentoId" value={s.id} />
                        <span>
                          <strong className="font-medium">{s.descricao}</strong>{s.pessoa ? ` · ${s.pessoa}` : ""}
                          {s.pago_em ? ` · já baixado em ${dataBr(s.pago_em)}` : ` · vence ${dataBr(s.vencimento)}`}
                          <span className="text-texto-suave"> ({s.motivo})</span>
                        </span>
                      </FormAcao>
                    ))}
                    {!i.sugestoes.length && <p className="text-texto-suave">Nenhum lançamento com esse valor por perto.</p>}
                    <div className="flex flex-wrap gap-3">
                      <details>
                        <summary className="cursor-pointer text-destaque">Lançar agora</summary>
                        <FormAcao acao={lancarDoExtrato} rotulo="Lançar e conciliar" className="mt-2 grid gap-2 sm:grid-cols-2">
                          <input type="hidden" name="id" value={i.id} />
                          <select name="categoria" aria-label="Categoria" defaultValue={i.valor > 0 ? "outros" : "tarifas"} className={campo}>
                            {(i.valor > 0 ? CATEGORIAS_RECEITA : CATEGORIAS_DESPESA).map((c) => <option key={c} value={c}>{categoriaFinanceira(c)}</option>)}
                          </select>
                          <input name="descricao" aria-label="Descrição" defaultValue={i.descricao} maxLength={300} className={campo} />
                        </FormAcao>
                      </details>
                      <FormAcao acao={ignorarExtrato} rotulo="Ignorar" variante="secundario" className="flex items-center gap-2">
                        <input type="hidden" name="id" value={i.id} />
                      </FormAcao>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </div>
  );
}

// --- 173: honorários previstos ---------------------------------------------------------------------

export async function Previstos({ processos, hoje }: { processos: { id: string; nome: string }[]; hoje: string }) {
  const r = await carregar(() => api.previstos());
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  const abertos = r.filter((p) => p.situacao === "previsto");
  const total = abertos.reduce((s, p) => s + Math.round(Number(p.ponderado) * 100), 0) / 100;
  const rotulo = { previsto: "previsto", lancado: "a receber", recebido: "recebido", perdido: "perdido" } as const;
  return (
    <Secao titulo="Honorários de êxito e sucumbência previstos" contagem={r.length}>
      <details className="border-b border-borda px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-destaque">+ Nova previsão</summary>
        <FormAcao acao={preverHonorarios} rotulo="Registrar previsão" className="mt-3 grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className={rotuloCampo} htmlFor="pv-proc">Processo *</label>
            <select id="pv-proc" name="processoId" required defaultValue="" className={campo}>
              <option value="" disabled>Escolha</option>
              {processos.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="pv-tipo">Tipo</label>
            <select id="pv-tipo" name="tipo" className={campo}><option value="exito">Êxito (paga o cliente)</option><option value="sucumbencia">Sucumbência (paga a outra parte)</option></select>
          </div>
          <div><label className={rotuloCampo} htmlFor="pv-base">Base (proveito ou condenação)</label><input id="pv-base" name="base" inputMode="decimal" placeholder="100.000,00" className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="pv-pct">Percentual (%)</label><input id="pv-pct" name="percentual" inputMode="decimal" placeholder="20" className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="pv-valor">ou valor direto (R$)</label><input id="pv-valor" name="valor" inputMode="decimal" className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="pv-quando">Quando deve entrar</label><input id="pv-quando" name="previstoPara" type="date" className={campo} /></div>
          <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="pv-obs">Observações</label><input id="pv-obs" name="observacoes" maxLength={1000} className={campo} /></div>
        </FormAcao>
      </details>
      <p className="border-b border-borda px-4 py-2 text-sm">
        Em aberto, ponderado pela chance de êxito de cada processo: <strong>{dinheiro(total)}</strong>
        <span className="text-xs text-texto-suave"> (sem chance informada, conta 50%). Entra no fluxo de caixa projetado.</span>
      </p>
      {!r.length ? <Vazio texto="Nenhuma previsão." /> : (
        <ul className="divide-y divide-borda">
          {r.map((p) => (
            <li key={p.id} className={`flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between ${p.situacao === "perdido" ? "opacity-60" : ""}`}>
              <div className="min-w-0 text-sm">
                <p><span className="font-medium">{p.tipo === "exito" ? "Êxito" : "Sucumbência"}</span> · <Link href={`/processos/${p.processo_id}`} className="font-mono text-destaque hover:underline">{p.numero_cnj}</Link>{p.cliente ? ` · ${p.cliente}` : ""}</p>
                <p className="text-xs text-texto-suave">
                  {[p.base && p.percentual ? `${Number(p.percentual).toLocaleString("pt-BR")}% de ${dinheiro(p.base)}` : null,
                    p.previsto_para ? `previsto para ${dataBr(p.previsto_para)}` : "sem data prevista",
                    `chance ${p.chance_exito ?? "não informada"}${p.chance_exito !== null ? "%" : ""}`,
                    p.situacao === "lancado" && p.vencimento ? `vence ${dataBr(p.vencimento)}` : null,
                    p.situacao === "recebido" && p.recebido_em ? `recebido em ${dataBr(p.recebido_em)}` : null, p.observacoes].filter(Boolean).join(" · ")}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-start gap-1.5 text-xs sm:items-end">
                <span className="font-mono text-sm font-semibold">{dinheiro(p.valor)}</span>
                <span className="text-texto-suave">{rotulo[p.situacao]}{p.situacao === "previsto" ? ` · ponderado ${dinheiro(p.ponderado)}` : ""}</span>
                {p.situacao === "previsto" && (
                  <div className="flex gap-2">
                    <details>
                      <summary className="cursor-pointer rounded-md border border-borda px-2 py-1 font-medium text-destaque hover:bg-fundo">Ganhou: lançar</summary>
                      <FormAcao acao={lancarPrevisto} rotulo="Lançar a receber" className="mt-2 flex w-60 flex-col gap-2">
                        <input type="hidden" name="id" value={p.id} />
                        <div><label className={rotuloCampo} htmlFor={`pv-v-${p.id}`}>Vencimento</label><input id={`pv-v-${p.id}`} name="vencimento" type="date" required defaultValue={somarDias(hoje, 30)} className={campo} /></div>
                        <div><label className={rotuloCampo} htmlFor={`pv-r-${p.id}`}>Valor (R$)</label><input id={`pv-r-${p.id}`} name="valor" inputMode="decimal" defaultValue={String(p.valor).replace(".", ",")} className={campo} /></div>
                      </FormAcao>
                    </details>
                    <FormAcao acao={previstoPerdido} rotulo="Perdeu" variante="secundario" className="flex items-center"><input type="hidden" name="id" value={p.id} /></FormAcao>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Secao>
  );
}

// --- 175: faturamento por horas -------------------------------------------------------------------

export async function Horas({ mes, hoje }: { mes: string; hoje: string }) {
  const [r, valores] = await Promise.all([carregar(() => api.horas(mes)), carregar(() => api.valoresHora())]);
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  if (falhou(valores)) return <ErroCarga mensagem={valores.erro} />;
  return (
    <div className="flex flex-col gap-4">
      <Secao titulo={`Horas faturáveis em aberto em ${rotuloMes(mes)}`} contagem={r.clientes.length}>
        {!r.clientes.length ? <Vazio texto="Nenhuma hora faturável em aberto neste mês (só contam horas lançadas em processos com cliente)." /> : (
          <ul className="divide-y divide-borda">
            {r.clientes.map((c) => (
              <li key={c.pessoaId} className="flex flex-col gap-2 px-4 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-medium">{c.cliente} <span className="font-normal text-texto-suave">· {horas(c.minutos)}</span></p>
                  <span className="font-mono text-sm font-semibold">{dinheiro(c.valor)}</span>
                </div>
                {c.semValor > 0 && <p className="text-xs text-atencao">{horas(c.semValor)} sem valor da hora: cadastre abaixo antes de faturar.</p>}
                <details className="text-xs">
                  <summary className="cursor-pointer text-texto-suave">Ver as {c.itens.length} anotações</summary>
                  <ul className="mt-1">
                    {c.itens.map((i) => (
                      <li key={i.apontamento_id}>{dataBr(i.data)} · {i.usuario} · {horas(i.minutos)} · {i.descricao ?? "—"}{i.numero_cnj ? ` · ${i.numero_cnj}` : ""}{i.valor_hora ? ` · ${dinheiro(i.valor_hora)}/h` : ""}</li>
                    ))}
                  </ul>
                </details>
                <FormAcao acao={faturarHoras} rotulo="Gerar a fatura" pendente="Faturando…" variante="secundario" className="flex flex-wrap items-end gap-2 text-sm">
                  <input type="hidden" name="mes" value={mes} /><input type="hidden" name="pessoaId" value={c.pessoaId} />
                  <div><label className={rotuloCampo} htmlFor={`fh-${c.pessoaId}`}>Vencimento</label><input id={`fh-${c.pessoaId}`} name="vencimento" type="date" required defaultValue={somarDias(hoje, 10)} className={campo} /></div>
                </FormAcao>
              </li>
            ))}
          </ul>
        )}
        <p className="border-t border-borda px-4 py-2 text-xs text-texto-suave">
          A fatura vira uma receita em &quot;A receber&quot;; o detalhe das horas sai em <em>Imprimir fatura</em> no lançamento. Cancelar a receita devolve as horas para cá.
          Use as setas de mês no topo da página para outro mês.
        </p>
      </Secao>
      <Secao titulo="Valor da hora por pessoa">
        <FormAcao acao={salvarValoresHora} rotulo="Salvar valores" className="grid gap-2 px-4 py-3 sm:grid-cols-3">
          {valores.map((v) => (
            <div key={v.usuario_id}>
              <label className={rotuloCampo} htmlFor={`hora-${v.usuario_id}`}>{v.nome} (R$/h)</label>
              <input id={`hora-${v.usuario_id}`} name={`hora-${v.usuario_id}`} inputMode="decimal" defaultValue={v.valor ? String(v.valor).replace(".", ",") : ""} className={campo} />
            </div>
          ))}
          <p className="text-xs text-texto-suave sm:col-span-3">Um contrato com valor da hora próprio vale mais que o da pessoa. Em branco: a pessoa fica sem valor.</p>
        </FormAcao>
      </Secao>
    </div>
  );
}

// --- 180: adiantamentos do cliente -------------------------------------------------------------------

export async function Adiantamentos({ clientes, pessoaId, hoje }: { clientes: { id: string; nome: string }[]; pessoaId?: string; hoje: string }) {
  const [saldos, conta] = await Promise.all([carregar(() => api.saldosAdiantamento()), pessoaId ? carregar(() => api.contaAdiantamento(pessoaId)) : Promise.resolve(null)]);
  if (falhou(saldos)) return <ErroCarga mensagem={saldos.erro} />;
  if (falhou(conta)) return <ErroCarga mensagem={conta.erro} />;
  return (
    <div className="flex flex-col gap-4">
      <Secao titulo="Saldos dos clientes" contagem={saldos.length}>
        <form className="flex flex-wrap items-end gap-2 border-b border-borda px-4 py-3 text-sm">
          <input type="hidden" name="aba" value="adiantamentos" />
          <div className="min-w-60 flex-1">
            <label className={rotuloCampo} htmlFor="ad-cli">Cliente</label>
            <select id="ad-cli" name="pessoaId" defaultValue={pessoaId ?? ""} className={campo}>
              <option value="" disabled>Escolha o cliente</option>
              {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </div>
          <button className="rounded-md border border-borda px-3 py-2 hover:bg-fundo">Abrir a conta</button>
        </form>
        {!saldos.length ? <Vazio texto="Nenhum cliente com adiantamento." /> : (
          <ul className="divide-y divide-borda">
            {saldos.map((s) => (
              <li key={s.pessoa_id} className="flex items-center justify-between px-4 py-2 text-sm">
                <Link href={`/financeiro?aba=adiantamentos&pessoaId=${s.pessoa_id}`} className="text-destaque hover:underline">{s.nome}</Link>
                <span className={`font-mono ${Number(s.saldo) > 0 ? "text-ok" : "text-texto-suave"}`}>{dinheiro(s.saldo)}</span>
              </li>
            ))}
          </ul>
        )}
      </Secao>
      {conta && (
        <Secao titulo={`Conta de ${conta.nome}: saldo ${dinheiro(conta.saldo)}`}>
          <div className="flex flex-col gap-3 px-4 py-3 text-sm">
            <FormAcao acao={movimentarAdiantamento} rotulo="Registrar" className="grid gap-2 sm:grid-cols-5 sm:items-end">
              <input type="hidden" name="pessoaId" value={conta.pessoaId} />
              <div><label className={rotuloCampo} htmlFor="ad-tipo">Movimento</label>
                <select id="ad-tipo" name="tipo" className={campo}><option value="deposito">Depósito do cliente</option><option value="devolucao">Devolução ao cliente</option></select></div>
              <div><label className={rotuloCampo} htmlFor="ad-valor">Valor (R$)</label><input id="ad-valor" name="valor" required inputMode="decimal" className={campo} /></div>
              <div><label className={rotuloCampo} htmlFor="ad-data">Data</label><input id="ad-data" name="data" type="date" required defaultValue={hoje} className={campo} /></div>
              <div><label className={rotuloCampo} htmlFor="ad-forma">Forma</label>
                <select id="ad-forma" name="forma" className={campo}>{FORMAS_PAGAMENTO.map((f) => <option key={f} value={f}>{formaPagamento(f)}</option>)}</select></div>
              <div><label className={rotuloCampo} htmlFor="ad-desc">Descrição</label><input id="ad-desc" name="descricao" maxLength={300} className={campo} /></div>
            </FormAcao>
            {conta.reembolsos.length > 0 && (
              <div>
                <p className="mb-1 font-medium">Despesas a reembolsar em aberto</p>
                <ul className="flex flex-col gap-1">
                  {conta.reembolsos.map((r) => (
                    <li key={r.id}>
                      <FormAcao acao={usarAdiantamento} rotulo="Quitar com o saldo" variante="secundario" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-borda px-2 py-1.5 text-xs">
                        <input type="hidden" name="lancamentoId" value={r.id} />
                        <span>{r.descricao} · {dinheiro(r.valor)} · vence {dataBr(r.vencimento)}{r.numero_cnj ? ` · ${r.numero_cnj}` : ""}</span>
                      </FormAcao>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <ul className="divide-y divide-borda rounded-md border border-borda">
              {conta.movimentos.length === 0 && <li className="px-3 py-2 text-texto-suave">Nenhum movimento.</li>}
              {conta.movimentos.map((m) => (
                <li key={m.id} className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 ${m.cancelado_em ? "opacity-50 line-through" : ""}`}>
                  <span>{dataBr(m.data)} · {m.tipo === "deposito" ? "Depósito" : m.tipo === "uso" ? "Usado" : "Devolvido"} · {m.descricao}{m.numero_cnj ? ` · ${m.numero_cnj}` : ""}</span>
                  <span className="flex items-center gap-3">
                    <span className={`font-mono ${m.tipo === "deposito" ? "text-ok" : "text-critico"}`}>{m.tipo === "deposito" ? "+" : "−"}{dinheiro(m.valor)}</span>
                    {!m.cancelado_em && (
                      <FormAcao acao={cancelarAdiantamento} rotulo="Desfazer" variante="secundario" className="flex items-center text-xs"><input type="hidden" name="id" value={m.id} /></FormAcao>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-texto-suave">O saldo é dinheiro do cliente guardado pelo escritório: não entra como receita nem na DRE. Só quita reembolsos de despesas dele.</p>
          </div>
        </Secao>
      )}
    </div>
  );
}

// --- 172, 176 e 177: resultados ------------------------------------------------------------------------

export async function Resultados({ ano, saldo, mes, usuarios }: { ano: string; saldo?: string; mes: string; usuarios: { id: string; nome: string }[] }) {
  const inicioMes = `${mes}-01`;
  const fimMes = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const [dre, fluxo, metas, centros, resultado, pagos] = await Promise.all([
    carregar(() => api.dre(ano)), carregar(() => api.fluxoProjetado(saldo)), carregar(() => api.metas(ano)), carregar(() => api.centros()),
    carregar(() => api.resultadoCentros(`${ano}-01-01`, `${ano}-12-31`)), carregar(() => api.lancamentos({ situacao: "pago", de: inicioMes, ate: fimMes })),
  ]);
  for (const x of [dre, fluxo, metas, centros, resultado, pagos]) if (falhou(x)) return <ErroCarga mensagem={x.erro} />;
  if (falhou(dre) || falhou(fluxo) || falhou(metas) || falhou(centros) || falhou(resultado) || falhou(pagos)) return null;
  const ativos = centros.filter((c) => c.ativo);
  const celula = "px-2 py-1 text-right font-mono tabular-nums";
  return (
    <div className="flex flex-col gap-4">
      <Secao titulo={`Metas de ${metas.ano}`} contagem={metas.metas.length}>
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          {metas.metas.map((m) => {
            const pct = Math.min(100, m.percentual);
            const noRitmo = Number(m.realizado) >= m.esperado;
            return (
              <div key={m.id} className="flex flex-col gap-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span>{m.alvo === "escritorio" ? "Escritório" : m.alvo === "socio" ? m.usuario : `Área: ${area(m.area!)}`}</span>
                  <span className="font-mono text-xs">{dinheiro(m.realizado)} de {dinheiro(m.valor)} ({m.percentual.toLocaleString("pt-BR")}%)</span>
                </div>
                <div className="h-2 rounded-full bg-fundo" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={`Meta ${m.alvo === "escritorio" ? "do escritório" : m.usuario ?? area(m.area ?? "")}`}>
                  <div className={`h-2 rounded-full ${noRitmo ? "bg-ok" : "bg-atencao"}`} style={{ width: `${pct}%` }} />
                </div>
                <div className="flex justify-between text-xs text-texto-suave">
                  <span>{noRitmo ? "no ritmo" : `abaixo do esperado até hoje (${dinheiro(m.esperado)})`}</span>
                  <FormAcao acao={apagarMeta} rotulo="Remover" variante="secundario" className="flex items-center"><input type="hidden" name="id" value={m.id} /></FormAcao>
                </div>
              </div>
            );
          })}
          <details>
            <summary className="cursor-pointer text-destaque">+ Meta de recebimento</summary>
            <FormAcao acao={salvarMeta} rotulo="Salvar meta" className="mt-2 grid gap-2 sm:grid-cols-4 sm:items-end">
              <input type="hidden" name="ano" value={metas.ano} />
              <div><label className={rotuloCampo} htmlFor="mt-alvo">De quem</label>
                <select id="mt-alvo" name="alvo" className={campo}><option value="escritorio">Escritório</option><option value="socio">Sócio (processos em que é responsável)</option><option value="area">Área</option></select></div>
              <div><label className={rotuloCampo} htmlFor="mt-socio">Sócio</label>
                <select id="mt-socio" name="usuarioId" className={campo}>{usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}</select></div>
              <div><label className={rotuloCampo} htmlFor="mt-area">Área</label>
                <select id="mt-area" name="area" className={campo}>{AREAS.map((a) => <option key={a} value={a}>{area(a)}</option>)}</select></div>
              <div><label className={rotuloCampo} htmlFor="mt-valor">Valor no ano (R$)</label><input id="mt-valor" name="valor" required inputMode="decimal" placeholder="500.000,00" className={campo} /></div>
            </FormAcao>
          </details>
          <p className="text-xs text-texto-suave">Realizado: receitas recebidas no ano, sem reembolsos nem repasses. A mesma meta salva de novo troca o valor.</p>
        </div>
      </Secao>

      <Secao titulo="Fluxo de caixa projetado (12 meses)">
        <form className="flex flex-wrap items-end gap-2 border-b border-borda px-4 py-2 text-sm">
          <input type="hidden" name="aba" value="resultados" /><input type="hidden" name="ano" value={ano} />
          <div><label className={rotuloCampo} htmlFor="fx-saldo">Saldo de hoje no banco (R$)</label><input id="fx-saldo" name="saldo" inputMode="decimal" defaultValue={saldo} className={campo} /></div>
          <button className="rounded-md border border-borda px-3 py-2 hover:bg-fundo">Projetar</button>
        </form>
        {/* Rolagem lateral no celular: a região recebe o foco para rolar pelo teclado. */}
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tabela do fluxo projetado">
          <table className="w-full min-w-[56rem] text-xs">
            <thead><tr className="text-texto-suave"><th scope="col" className="px-2 py-1 text-left">Mês</th>{fluxo.meses.map((m) => <th key={m} scope="col" className="px-2 py-1 text-right">{rotuloMes(m)}</th>)}</tr></thead>
            <tbody>
              {([["Receitas lançadas", fluxo.entradas], ["Mensalidades a lançar", fluxo.mensalidades], ["Êxito previsto (ponderado)", fluxo.exito],
                ["Despesas lançadas", fluxo.saidas.map((v) => -v)], ["Despesas fixas estimadas", fluxo.fixasEstimadas.map((v) => -v)]] as const).map(([rot, vals]) => (
                <tr key={rot} className="border-t border-borda"><th scope="row" className="px-2 py-1 text-left font-normal">{rot}</th>{vals.map((v, i) => <td key={i} className={celula}>{v ? dinheiro(v) : "—"}</td>)}</tr>
              ))}
              <tr className="border-t-2 border-borda font-medium"><th scope="row" className="px-2 py-1 text-left">Saldo projetado</th>{fluxo.saldo.map((v, i) => <td key={i} className={`${celula} ${v < 0 ? "text-critico" : ""}`}>{dinheiro(v)}</td>)}</tr>
            </tbody>
          </table>
        </div>
        <p className="border-t border-borda px-4 py-2 text-xs text-texto-suave">
          Vencidos em aberto entram no mês atual. Mensalidades de contratos ativos entram nos meses sem parcela lançada. Despesas fixas (aluguel, salários,
          sistemas, impostos) usam a média dos 3 últimos meses quando o mês ainda não tem despesas lançadas.
        </p>
      </Secao>

      <Secao titulo={`DRE de ${dre.ano} (regime de caixa)`}>
        <form className="flex items-end gap-2 border-b border-borda px-4 py-2 text-sm">
          <input type="hidden" name="aba" value="resultados" />
          <div><label className={rotuloCampo} htmlFor="dre-ano">Ano</label><input id="dre-ano" name="ano" type="number" min={2000} max={2100} defaultValue={dre.ano} className={`${campo} w-28`} /></div>
          <button className="rounded-md border border-borda px-3 py-2 hover:bg-fundo">Ver</button>
        </form>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tabela da DRE">
          <table className="w-full min-w-[60rem] text-xs">
            <thead><tr className="text-texto-suave"><th scope="col" className="px-2 py-1 text-left">Categoria</th>{dre.meses.map((m) => <th key={m} scope="col" className="px-2 py-1 text-right">{rotuloMes(m)}</th>)}<th scope="col" className="px-2 py-1 text-right">Ano</th></tr></thead>
            <tbody>
              {dre.receitas.map((l) => <tr key={`r-${l.categoria}`} className="border-t border-borda"><th scope="row" className="px-2 py-1 text-left font-normal">{categoriaFinanceira(l.categoria)}</th>{l.porMes.map((v, i) => <td key={i} className={celula}>{v ? dinheiro(v) : "—"}</td>)}<td className={celula}>{dinheiro(l.total)}</td></tr>)}
              <tr className="border-t border-borda font-medium text-ok"><th scope="row" className="px-2 py-1 text-left">Receitas</th>{dre.totalReceitas.map((v, i) => <td key={i} className={celula}>{dinheiro(v)}</td>)}<td className={celula}>{dinheiro(dre.totalReceitas.reduce((s, v) => s + v, 0))}</td></tr>
              {dre.despesas.map((l) => <tr key={`d-${l.categoria}`} className="border-t border-borda"><th scope="row" className="px-2 py-1 text-left font-normal">{categoriaFinanceira(l.categoria)}</th>{l.porMes.map((v, i) => <td key={i} className={celula}>{v ? dinheiro(v) : "—"}</td>)}<td className={celula}>{dinheiro(l.total)}</td></tr>)}
              <tr className="border-t border-borda font-medium text-critico"><th scope="row" className="px-2 py-1 text-left">Despesas</th>{dre.totalDespesas.map((v, i) => <td key={i} className={celula}>{dinheiro(v)}</td>)}<td className={celula}>{dinheiro(dre.totalDespesas.reduce((s, v) => s + v, 0))}</td></tr>
              <tr className="border-t-2 border-borda font-semibold"><th scope="row" className="px-2 py-1 text-left">Resultado</th>{dre.resultado.map((v, i) => <td key={i} className={`${celula} ${v < 0 ? "text-critico" : ""}`}>{dinheiro(v)}</td>)}<td className={celula}>{dinheiro(dre.resultado.reduce((s, v) => s + v, 0))}</td></tr>
            </tbody>
          </table>
        </div>
      </Secao>

      <Secao titulo={`Centros de custo em ${ano}`} contagem={ativos.length}>
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          {resultado.centros.length > 0 && (
            <table className="w-full text-xs">
              <thead><tr className="text-texto-suave"><th scope="col" className="py-1 text-left">Centro</th><th scope="col" className="py-1 text-right">Receitas</th><th scope="col" className="py-1 text-right">Despesas</th><th scope="col" className="py-1 text-right">Resultado</th></tr></thead>
              <tbody>{resultado.centros.map((c) => (
                <tr key={c.centro} className="border-t border-borda"><th scope="row" className="py-1 text-left font-normal">{c.centro}</th><td className={celula}>{dinheiro(c.receitas)}</td><td className={celula}>{dinheiro(c.despesas)}</td><td className={`${celula} ${c.resultado < 0 ? "text-critico" : ""}`}>{dinheiro(c.resultado)}</td></tr>
              ))}</tbody>
            </table>
          )}
          {ativos.length > 0 && pagos.length > 0 && (
            <details>
              <summary className="cursor-pointer text-destaque">Ratear um lançamento pago em {rotuloMes(mes)}</summary>
              <FormAcao acao={ratearLancamento} rotulo="Salvar rateio" className="mt-2 grid gap-2 sm:grid-cols-4 sm:items-end">
                <div className="sm:col-span-4"><label className={rotuloCampo} htmlFor="rt-l">Lançamento</label>
                  <select id="rt-l" name="id" className={campo}>{pagos.map((l) => <option key={l.id} value={l.id}>{l.natureza === "receita" ? "+" : "−"} {l.descricao} · {dinheiro(l.valor_pago)}</option>)}</select></div>
                {ativos.map((c) => (
                  <div key={c.id}><label className={rotuloCampo} htmlFor={`centro-${c.id}`}>{c.nome} (%)</label><input id={`centro-${c.id}`} name={`centro-${c.id}`} inputMode="decimal" className={campo} /></div>
                ))}
                <p className="text-xs text-texto-suave sm:col-span-4">Os percentuais precisam somar 100%. Todos em branco tiram o rateio.</p>
              </FormAcao>
            </details>
          )}
          <FormAcao acao={criarCentro} rotulo="Criar centro de custo" variante="secundario" className="flex flex-wrap items-end gap-2">
            <div><label className={rotuloCampo} htmlFor="cc-nome">Novo centro</label><input id="cc-nome" name="nome" required maxLength={60} placeholder="Ex.: Trabalhista" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="cc-socio">Sócio (opcional)</label>
              <select id="cc-socio" name="usuarioId" defaultValue="" className={campo}><option value="">Nenhum</option>{usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}</select></div>
          </FormAcao>
        </div>
      </Secao>
    </div>
  );
}

// --- 174 e 178: régua de cobrança e contador -------------------------------------------------------------

export async function CobrancaContador({ hoje }: { hoje: string }) {
  const [regua, plano] = await Promise.all([carregar(() => api.regua()), carregar(() => api.planoContas())]);
  if (falhou(regua)) return <ErroCarga mensagem={regua.erro} />;
  if (falhou(plano)) return <ErroCarga mensagem={plano.erro} />;
  const inicioMesPassado = new Date(Date.UTC(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) - 2, 1)).toISOString().slice(0, 10);
  const fimMesPassado = new Date(Date.UTC(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10);
  const contas = Object.keys(plano.padrao);
  return (
    <div className="flex flex-col gap-4">
      <Secao titulo="Régua de cobrança">
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          <p className="text-xs text-texto-suave">
            Lembretes automáticos ao cliente, uma vez em cada dia da régua, entre 8h e 20h. Use números negativos para antes do vencimento
            (ex.: -3, 0, 3, 10). Vai pelo e-mail do escritório e, se configurado, pelo WhatsApp (modelo aprovado no Meta), com o link do boleto ou o PIX.
          </p>
          <FormAcao acao={salvarRegua} rotulo="Salvar régua" className="grid gap-2 sm:grid-cols-4 sm:items-end">
            <label className="flex items-center gap-2"><input type="checkbox" name="ativa" defaultChecked={regua.ativa} /> Régua ligada</label>
            <div><label className={rotuloCampo} htmlFor="rg-dias">Dias</label><input id="rg-dias" name="dias" defaultValue={regua.dias.join(", ")} className={campo} /></div>
            <label className="flex items-center gap-2"><input type="checkbox" name="email" defaultChecked={regua.email} /> E-mail</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="whatsapp" defaultChecked={regua.whatsapp} /> WhatsApp</label>
          </FormAcao>
          {regua.ativa && <FormAcao acao={executarRegua} rotulo="Enviar os lembretes de hoje agora" pendente="Enviando…" variante="secundario" className="flex items-center gap-2">{null}</FormAcao>}
          {regua.enviados.length > 0 && (
            <details>
              <summary className="cursor-pointer text-destaque">Últimos lembretes ({regua.enviados.length})</summary>
              <ul className="mt-1 text-xs">
                {regua.enviados.map((e, i) => (
                  <li key={i} className={e.erro ? "text-critico" : ""}>
                    {e.enviado_em ? dataBr(e.enviado_em.slice(0, 10)) : "não enviado"} · {e.canal === "email" ? "e-mail" : "WhatsApp"} · {e.cliente} · {e.descricao} ({dinheiro(e.valor)},
                    {e.dia < 0 ? ` ${-e.dia} dia(s) antes` : e.dia === 0 ? " no dia" : ` ${e.dia} dia(s) depois`}){e.erro ? ` · ${e.erro}` : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </Secao>

      <Secao titulo="Contador">
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          <form action="/planilhas/contabil" className="flex flex-wrap items-end gap-2">
            <div><label className={rotuloCampo} htmlFor="ct-de">De</label><input id="ct-de" name="de" type="date" required defaultValue={inicioMesPassado} className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="ct-ate">Até</label><input id="ct-ate" name="ate" type="date" required defaultValue={fimMesPassado} className={campo} /></div>
            <button className="rounded-md bg-destaque px-3 py-2 font-medium text-superficie">Baixar lançamentos (CSV)</button>
          </form>
          <p className="text-xs text-texto-suave">
            Recebimentos e pagamentos do período, com conta de débito e de crédito pelo plano abaixo, separados por ponto e vírgula (o formato de
            importação mais comum). Peça ao contador os códigos das contas; layouts próprios de cada sistema contábil ainda não.
          </p>
          <details>
            <summary className="cursor-pointer text-destaque">Plano de contas</summary>
            <FormAcao acao={salvarPlanoContas} rotulo="Salvar plano" className="mt-2 grid gap-2 sm:grid-cols-4">
              {contas.map((k) => (
                <div key={k}><label className={rotuloCampo} htmlFor={`conta-${k}`}>{k === "caixa" ? "Caixa / banco" : k === "clientes" ? "Clientes a receber" : categoriaFinanceira(k)}</label>
                  <input id={`conta-${k}`} name={`conta-${k}`} defaultValue={plano.plano[k]} maxLength={30} className={`${campo} font-mono`} /></div>
              ))}
            </FormAcao>
          </details>
        </div>
      </Secao>
    </div>
  );
}
