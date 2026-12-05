"use client";

import Link from "next/link";
import { useState } from "react";
import {
  anexarBoleto, baixarLancamento, cancelarCobranca, cancelarLancamento, cancelarNota, criarContrato, criarLancamento, emitirCobranca, emitirNota,
  estornarLancamento, registrarNotaManual,
} from "@/app/acoes";
import { campo, FormAcao, rotuloCampo } from "@/components/formularios";
import type { Lancamento } from "@/lib/api";
import {
  CATEGORIAS_DESPESA, CATEGORIAS_RECEITA, categoriaFinanceira, dataBr, dinheiro, formaCobranca, FORMAS_PAGAMENTO, formaPagamento,
  situacaoCobranca, situacaoLancamento, situacaoNota, tipoHonorario, tomSituacao,
} from "@/lib/formato";

type Opcao = { id: string; nome: string };

function Selecao({ id, nome, rotulo, opcoes, vazio, valor }: { id: string; nome: string; rotulo: string; opcoes: Opcao[]; vazio: string; valor?: string }) {
  return (
    <div>
      <label className={rotuloCampo} htmlFor={id}>{rotulo}</label>
      <select id={id} name={nome} defaultValue={valor ?? ""} className={campo}>
        <option value="">{vazio}</option>
        {opcoes.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
      </select>
    </div>
  );
}

/** Nova receita ou despesa, avulsa ou parcelada. */
export function FormLancamento({ natureza, clientes, processos, pessoaId, processoId, hoje, contratos = [] }: {
  natureza: "receita" | "despesa"; clientes: Opcao[]; processos: Opcao[]; pessoaId?: string; processoId?: string; hoje: string;
  /** Contratos ativos: a receita ligada a um contrato entra na divisão de honorários dele. */
  contratos?: Opcao[];
}) {
  const [jaPago, setJaPago] = useState(false);
  const [reembolsavel, setReembolsavel] = useState(false);
  const p = `${natureza}-${processoId ?? pessoaId ?? "geral"}`;
  return (
    <FormAcao acao={criarLancamento} rotulo={natureza === "receita" ? "Lançar receita" : "Lançar despesa"} pendente="Lançando…" limparAoSalvar
              className="grid gap-3 sm:grid-cols-6">
      <input type="hidden" name="natureza" value={natureza} />
      <div className="sm:col-span-3">
        <label className={rotuloCampo} htmlFor={`${p}-descricao`}>Descrição *</label>
        <input id={`${p}-descricao`} name="descricao" required className={campo}
               placeholder={natureza === "receita" ? "Ex.: Honorários iniciais" : "Ex.: Custas de preparo"} />
      </div>
      <div className="sm:col-span-3">
        <label className={rotuloCampo} htmlFor={`${p}-categoria`}>Categoria</label>
        <select id={`${p}-categoria`} name="categoria" defaultValue={natureza === "receita" ? "honorarios" : "custas"} className={campo}>
          {(natureza === "receita" ? CATEGORIAS_RECEITA : CATEGORIAS_DESPESA).map((c) => <option key={c} value={c}>{categoriaFinanceira(c)}</option>)}
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor={`${p}-valor`}>Valor total (R$) *</label>
        <input id={`${p}-valor`} name="valor" required inputMode="decimal" placeholder="0,00" className={campo} />
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor={`${p}-vencimento`}>{jaPago ? "Pago em *" : "Vencimento *"}</label>
        <input id={`${p}-vencimento`} name="vencimento" type="date" required defaultValue={hoje} className={campo} />
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor={`${p}-parcelas`}>Parcelas (mensais)</label>
        <input id={`${p}-parcelas`} name="parcelas" type="number" min={1} max={60} defaultValue={1} disabled={jaPago} className={campo} />
      </div>
      {!pessoaId && <div className="sm:col-span-3"><Selecao id={`${p}-pessoa`} nome="pessoaId" rotulo="Cliente" opcoes={clientes} vazio="Nenhum" /></div>}
      {pessoaId && <input type="hidden" name="pessoaId" value={pessoaId} />}
      {!processoId && <div className="sm:col-span-3"><Selecao id={`${p}-processo`} nome="processoId" rotulo="Processo" opcoes={processos} vazio="Nenhum" /></div>}
      {processoId && <input type="hidden" name="processoId" value={processoId} />}
      {natureza === "receita" && contratos.length > 0 && (
        <div className="sm:col-span-6">
          <Selecao id={`${p}-contrato`} nome="contratoId" rotulo="Contrato de honorários (entra na divisão com sócios e correspondentes)" opcoes={contratos} vazio="Nenhum" />
        </div>
      )}
      <div className="flex flex-col gap-2 text-sm sm:col-span-6">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="jaPago" checked={jaPago} onChange={(e) => setJaPago(e.target.checked)} />
          Já {natureza === "receita" ? "recebido" : "pago"}
        </label>
        {jaPago && (
          <select name="formaPagamento" defaultValue="pix" aria-label="Forma de pagamento" className={`${campo} max-w-xs`}>
            {FORMAS_PAGAMENTO.map((f) => <option key={f} value={f}>{formaPagamento(f)}</option>)}
          </select>
        )}
        {natureza === "despesa" && (
          <label className="flex items-center gap-2">
            <input type="checkbox" name="reembolsavel" checked={reembolsavel} onChange={(e) => setReembolsavel(e.target.checked)} />
            Cobrar do cliente (gera a cobrança de reembolso em Contas a receber)
          </label>
        )}
      </div>
    </FormAcao>
  );
}

/** Contrato de honorários; com parcelas, já lança as receitas. */
export function FormContrato({ clientes, processos, pessoaId, hoje }: { clientes: Opcao[]; processos: Opcao[]; pessoaId?: string; hoje: string }) {
  const [tipo, setTipo] = useState("fixo");
  return (
    <FormAcao acao={criarContrato} rotulo="Cadastrar contrato" pendente="Cadastrando…" limparAoSalvar className="grid gap-3 sm:grid-cols-6">
      {pessoaId ? <input type="hidden" name="pessoaId" value={pessoaId} /> : (
        <div className="sm:col-span-3"><Selecao id="ct-pessoa" nome="pessoaId" rotulo="Cliente *" opcoes={clientes} vazio="Escolha…" /></div>
      )}
      <div className={pessoaId ? "sm:col-span-6" : "sm:col-span-3"}><Selecao id="ct-processo" nome="processoId" rotulo="Processo" opcoes={processos} vazio="Nenhum (consultivo ou vários)" /></div>
      <div className="sm:col-span-4">
        <label className={rotuloCampo} htmlFor="ct-descricao">Descrição *</label>
        <input id="ct-descricao" name="descricao" required placeholder="Ex.: Honorários contratuais — ação trabalhista" className={campo} />
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="ct-tipo">Tipo</label>
        <select id="ct-tipo" name="tipo" value={tipo} onChange={(e) => setTipo(e.target.value)} className={campo}>
          {["fixo", "mensal", "por_ato", "exito", "misto"].map((t) => <option key={t} value={t}>{tipoHonorario(t)}</option>)}
        </select>
      </div>
      {tipo !== "exito" && (
        <div className="sm:col-span-2">
          <label className={rotuloCampo} htmlFor="ct-valor">{tipo === "mensal" ? "Valor da mensalidade (R$) *" : "Valor total (R$) *"}</label>
          <input id="ct-valor" name="valor" required inputMode="decimal" placeholder="0,00" className={campo} />
        </div>
      )}
      {(tipo === "exito" || tipo === "misto") && (
        <div className="sm:col-span-2">
          <label className={rotuloCampo} htmlFor="ct-exito">Êxito (% do proveito) *</label>
          <input id="ct-exito" name="percentualExito" required inputMode="decimal" placeholder="20" className={campo} />
        </div>
      )}
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="ct-assinado">Assinado em</label>
        <input id="ct-assinado" name="assinadoEm" type="date" className={campo} />
      </div>
      {tipo !== "exito" && (
        <>
          <div className="sm:col-span-2">
            <label className={rotuloCampo} htmlFor="ct-parcelas">{tipo === "mensal" ? "Quantos meses" : "Em quantas parcelas"}</label>
            <input id="ct-parcelas" name="parcelas" type="number" min={1} max={120} placeholder="Ex.: 6" className={campo} />
          </div>
          <div className="sm:col-span-2">
            <label className={rotuloCampo} htmlFor="ct-primeiro">1º vencimento</label>
            <input id="ct-primeiro" name="primeiroVencimento" type="date" defaultValue={hoje} className={campo} />
          </div>
          <p className="text-xs text-texto-suave sm:col-span-6">Informando as parcelas, o SciAdv já lança cada uma em Contas a receber. Deixe em branco para lançar depois.</p>
        </>
      )}
    </FormAcao>
  );
}

const botaoPequeno = "rounded-md border border-borda px-2 py-1 hover:bg-fundo";

/** Boleto e PIX: pelo Asaas, ou o PIX copia e cola com a chave do escritório. */
function Cobrar({ l }: { l: Lancamento }) {
  const cb = l.cobranca;
  if (cb && (cb.status === "pendente" || cb.status === "vencida")) {
    return (
      <>
        <Link href={`/imprimir/cobranca/${l.id}`} target="_blank" className={`${botaoPequeno} text-destaque`}>
          {formaCobranca(cb.forma)} · {situacaoCobranca(cb.status)}
        </Link>
        <details>
          <summary className="cursor-pointer text-texto-suave hover:text-critico">Cancelar cobrança</summary>
          <div className="mt-2 w-64 max-w-[calc(100vw-4rem)]">
            <FormAcao acao={cancelarCobranca} rotulo="Cancelar no Asaas" variante="perigo" pendente="Cancelando…">
              <input type="hidden" name="id" value={cb.id} />
              <p className="text-texto-suave">O boleto e o PIX deixam de valer.</p>
            </FormAcao>
          </div>
        </details>
      </>
    );
  }
  return (
    <details>
      <summary className={`cursor-pointer ${botaoPequeno}`}>Cobrar</summary>
      <div className="mt-2 flex w-64 max-w-[calc(100vw-4rem)] flex-col gap-3">
        <FormAcao acao={emitirCobranca} rotulo="Emitir pelo Asaas" pendente="Emitindo…">
          <input type="hidden" name="id" value={l.id} />
          <select name="forma" defaultValue="boleto_pix" aria-label="Forma de cobrança" className={campo}>
            <option value="boleto_pix">Boleto ou PIX (o cliente escolhe)</option>
            <option value="boleto">Só boleto</option>
            <option value="pix">Só PIX</option>
          </select>
        </FormAcao>
        <Link href={`/imprimir/cobranca/${l.id}?pix=1`} target="_blank" className="text-destaque hover:underline">
          PIX copia e cola com a chave do escritório
        </Link>
      </div>
    </details>
  );
}

/** Nota fiscal de serviço: pelo Asaas ou registro da nota emitida no site da prefeitura. */
function NotaFiscal({ l, hoje }: { l: Lancamento; hoje: string }) {
  const n = l.nota;
  if (n) {
    return (
      <>
        {n.link_pdf ? (
          <a href={n.link_pdf} target="_blank" rel="noreferrer" className={botaoPequeno}>NF {n.numero ?? ""}</a>
        ) : (
          <span className={`rounded px-1.5 py-0.5 ${n.status === "erro" ? "bg-critico-fundo text-critico" : "text-texto-suave"}`}
                title={n.mensagem ?? undefined}>
            NF {n.numero ? `nº ${n.numero}` : situacaoNota(n.status)}
          </span>
        )}
        <details>
          <summary className="cursor-pointer text-texto-suave hover:text-critico">{n.status === "erro" ? "Descartar nota" : "Cancelar nota"}</summary>
          <div className="mt-2 w-64 max-w-[calc(100vw-4rem)]">
            <FormAcao acao={cancelarNota} rotulo={n.status === "erro" ? "Descartar" : "Cancelar a nota"} variante="perigo" pendente="Cancelando…">
              <input type="hidden" name="id" value={n.id} />
              {n.mensagem && <p className="text-critico">{n.mensagem}</p>}
            </FormAcao>
          </div>
        </details>
      </>
    );
  }
  return (
    <details>
      <summary className="cursor-pointer text-texto-suave hover:text-texto">Nota fiscal</summary>
      <div className="mt-2 flex w-72 max-w-[calc(100vw-4rem)] flex-col gap-4">
        <FormAcao acao={emitirNota} rotulo="Emitir pelo Asaas" pendente="Enviando…">
          <input type="hidden" name="id" value={l.id} />
          <div>
            <label className={rotuloCampo} htmlFor={`nf-${l.id}`}>Descrição do serviço (opcional)</label>
            <textarea id={`nf-${l.id}`} name="descricao" rows={2} placeholder="Padrão: serviço cadastrado + descrição do lançamento" className={campo} />
          </div>
        </FormAcao>
        <FormAcao acao={registrarNotaManual} rotulo="Registrar nota já emitida" variante="secundario" pendente="Salvando…">
          <input type="hidden" name="id" value={l.id} />
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={rotuloCampo} htmlFor={`nfn-${l.id}`}>Número</label>
              <input id={`nfn-${l.id}`} name="numero" required className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor={`nfd-${l.id}`}>Emitida em</label>
              <input id={`nfd-${l.id}`} name="emitidaEm" type="date" required defaultValue={hoje} className={campo} />
            </div>
          </div>
          <input name="link" placeholder="Link da nota (opcional)" aria-label="Link da nota" className={campo} />
        </FormAcao>
      </div>
    </details>
  );
}

function AcoesLancamento({ l, hoje }: { l: Lancamento; hoje: string }) {
  if (l.situacao === "cancelado") return null;
  if (l.eh_repasse) return <span className="text-xs text-texto-suave">pagamento de repasse (desfaz em Repasses)</span>;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs sm:justify-end">
      {l.natureza === "receita" && l.situacao !== "pago" && <Cobrar l={l} />}
      {l.eh_fatura_horas && l.situacao !== "pago" && <Link href={`/imprimir/fatura/${l.id}`} target="_blank" className={botaoPequeno}>Fatura</Link>}
      {l.natureza === "receita" && <NotaFiscal l={l} hoje={hoje} />}
      {l.situacao !== "pago" ? (
        <details>
          <summary className="cursor-pointer rounded-md border border-borda px-2 py-1 font-medium text-destaque hover:bg-fundo">
            {l.natureza === "receita" ? "Receber" : "Pagar"}
          </summary>
          <div className="mt-2 w-64 max-w-[calc(100vw-4rem)]">
            <FormAcao acao={baixarLancamento} rotulo="Confirmar baixa" pendente="Salvando…">
              <input type="hidden" name="id" value={l.id} />
              <div>
                <label className={rotuloCampo} htmlFor={`pg-${l.id}`}>Data</label>
                <input id={`pg-${l.id}`} name="pagoEm" type="date" required defaultValue={hoje} className={campo} />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor={`vl-${l.id}`}>Valor (R$)</label>
                <input id={`vl-${l.id}`} name="valorPago" inputMode="decimal" defaultValue={String(l.valor).replace(".", ",")} className={campo} />
              </div>
              <select name="formaPagamento" defaultValue="pix" aria-label="Forma de pagamento" className={campo}>
                {FORMAS_PAGAMENTO.map((f) => <option key={f} value={f}>{formaPagamento(f)}</option>)}
              </select>
            </FormAcao>
          </div>
        </details>
      ) : (
        <>
          {l.natureza === "receita" && (
            <Link href={`/imprimir/recibo/${l.id}`} target="_blank" className={botaoPequeno}>Recibo</Link>
          )}
          {l.eh_fatura_horas && <Link href={`/imprimir/fatura/${l.id}`} target="_blank" className={botaoPequeno}>Fatura</Link>}
          <details>
            <summary className="cursor-pointer text-texto-suave hover:text-texto">Estornar</summary>
            <div className="mt-2">
              <FormAcao acao={estornarLancamento} rotulo="Desfazer a baixa" variante="secundario" pendente="Estornando…">
                <input type="hidden" name="id" value={l.id} />
              </FormAcao>
            </div>
          </details>
        </>
      )}
      {l.situacao !== "pago" && (
        <details>
          <summary className="cursor-pointer text-texto-suave hover:text-critico">Cancelar</summary>
          <div className="mt-2">
            <FormAcao acao={cancelarLancamento} rotulo="Cancelar lançamento" variante="perigo" pendente="Cancelando…">
              <input type="hidden" name="id" value={l.id} />
              {l.reembolsavel && <p className="text-texto-suave">A cobrança de reembolso ao cliente também será cancelada.</p>}
            </FormAcao>
          </div>
        </details>
      )}
    </div>
  );
}

/** Lista de lançamentos com situação, vínculos e ações. */
export function ListaLancamentos({ lancamentos, hoje, mostrarCliente = true }: { lancamentos: Lancamento[]; hoje: string; mostrarCliente?: boolean }) {
  if (!lancamentos.length) return <p className="px-4 py-4 text-sm text-texto-suave">Nenhum lançamento.</p>;
  return (
    <ul className="divide-y divide-borda">
      {lancamentos.map((l) => (
        <li key={l.id} className={`flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between ${l.situacao === "cancelado" ? "opacity-60" : ""}`}>
          <div className="min-w-0">
            <p className="text-sm">
              <span className={`mr-2 rounded px-1.5 py-0.5 text-[11px] font-medium ${tomSituacao(l.situacao)}`}>{situacaoLancamento(l.situacao)}</span>
              <span className="font-medium">{l.descricao}</span>
              {l.aprovacao === "pendente" && <span className="ml-2 rounded bg-atencao-fundo px-1.5 py-0.5 text-[11px] font-medium text-atencao">espera aprovação do sócio</span>}
              {l.aprovacao === "recusada" && <span className="ml-2 rounded bg-critico-fundo px-1.5 py-0.5 text-[11px] font-medium text-critico" title={l.aprovacao_motivo ?? undefined}>recusada</span>}
            </p>
            <p className="mt-0.5 text-xs text-texto-suave">
              {[categoriaFinanceira(l.categoria),
                l.situacao === "pago" ? `${l.natureza === "receita" ? "recebido" : "pago"} em ${dataBr(l.pago_em)}${l.forma_pagamento ? ` (${formaPagamento(l.forma_pagamento)})` : ""}` : `vence ${dataBr(l.vencimento)}`,
                mostrarCliente ? l.pessoa : null, l.reembolsavel ? "cobrada do cliente" : null].filter(Boolean).join(" · ")}
              {l.numero_cnj && l.processo_id && <> · <Link href={`/processos/${l.processo_id}`} className="font-mono hover:underline">{l.numero_cnj}</Link></>}
              {l.boleto_nome && <> · <a href={`/financeiro-boleto/${l.id}`} target="_blank" rel="noreferrer" className="underline">boleto</a></>}
              {l.codigo_barras && <> · <span className="font-mono">{l.codigo_barras}</span></>}
            </p>
            {l.natureza === "despesa" && l.situacao !== "pago" && l.situacao !== "cancelado" && (
              <details className="mt-1 text-xs">
                <summary className="cursor-pointer text-destaque">{l.boleto_nome || l.codigo_barras ? "Trocar boleto" : "Anexar boleto"}</summary>
                <FormAcao acao={anexarBoleto} rotulo="Guardar" variante="secundario" className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="id" value={l.id} />
                  <input name="arquivo" type="file" accept="application/pdf,image/png,image/jpeg" aria-label={`Boleto de ${l.descricao}`} className="text-xs" />
                  <input name="codigoBarras" inputMode="numeric" placeholder="Código de barras (opcional)" aria-label={`Código de barras de ${l.descricao}`} className={`${campo} w-72 max-w-full`} />
                </FormAcao>
              </details>
            )}
          </div>
          <div className="flex shrink-0 flex-col items-start gap-1.5 sm:items-end">
            <span className={`font-mono text-sm font-semibold ${l.natureza === "receita" ? "text-ok" : "text-critico"}`}>
              {l.natureza === "despesa" ? "−" : "+"}{dinheiro(l.situacao === "pago" ? l.valor_pago : l.valor)}
            </span>
            <AcoesLancamento l={l} hoje={hoje} />
          </div>
        </li>
      ))}
    </ul>
  );
}
