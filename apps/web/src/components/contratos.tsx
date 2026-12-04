import Link from "next/link";
import { cancelarAssinaturaAsaas, criarAssinaturaAsaas, mudarContrato } from "@/app/acoes";
import { Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { EditorRateio, type OpcaoParticipante } from "@/components/rateio";
import type { ContratoHonorarios } from "@/lib/api";
import { dataBr, dinheiro, tipoHonorario } from "@/lib/formato";

/** Contratos de honorários com o quanto já foi lançado e recebido. */
export function ListaContratos({ contratos, mostrarCliente = true, participantes }: {
  contratos: ContratoHonorarios[]; mostrarCliente?: boolean;
  /** Com a lista de participantes, cada contrato ativo mostra o editor da divisão de honorários. */
  participantes?: OpcaoParticipante[];
}) {
  if (!contratos.length) return <Vazio texto="Nenhum contrato cadastrado." />;
  return (
    <ul className="divide-y divide-borda">
      {contratos.map((c) => (
        <li key={c.id} className={`flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between ${c.status !== "ativo" ? "opacity-60" : ""}`}>
          <div className="min-w-0">
            <p className="text-sm font-medium">{c.descricao}{c.status !== "ativo" && <span className="ml-2 text-xs font-normal text-texto-suave">({c.status})</span>}</p>
            <p className="text-xs text-texto-suave">
              {[tipoHonorario(c.tipo), c.valor ? dinheiro(c.valor) + (c.tipo === "mensal" ? "/mês" : "") : null,
                c.percentual_exito ? `${Number(c.percentual_exito).toLocaleString("pt-BR")}% de êxito` : null,
                mostrarCliente ? c.pessoa : null, c.assinado_em ? `assinado em ${dataBr(c.assinado_em)}` : null].filter(Boolean).join(" · ")}
              {c.numero_cnj && c.processo_id && <> · <Link href={`/processos/${c.processo_id}`} className="font-mono hover:underline">{c.numero_cnj}</Link></>}
            </p>
            <p className="text-xs text-texto-suave">
              Lançado {dinheiro(c.lancado)} · recebido <span className="text-ok">{dinheiro(c.recebido)}</span>
              {c.parcelas_abertas > 0 && ` · ${c.parcelas_abertas} parcela(s) em aberto`}
            </p>
            {c.rateio.length > 0 && (
              <p className="text-xs text-texto-suave">
                Divisão: {c.rateio.map((r) => `${r.nome} ${Number(r.percentual).toLocaleString("pt-BR")}%`).join(" · ")}
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
          {participantes && c.status === "ativo" && (
            <details className="text-xs">
              <summary className="cursor-pointer text-destaque">{c.rateio.length ? "Mudar a divisão" : "Dividir honorários"}</summary>
              <div className="mt-2 w-80"><EditorRateio contratoId={c.id} atual={c.rateio} opcoes={participantes} /></div>
            </details>
          )}
          {c.status === "ativo" && c.tipo === "mensal" && c.valor && (c.assinatura ? (
            <details className="text-xs">
              <summary className="cursor-pointer text-ok">Mensalidade automática no Asaas ({c.assinatura_forma === "PIX" ? "PIX" : c.assinatura_forma === "BOLETO" ? "boleto" : "boleto ou PIX"})</summary>
              <FormAcao acao={cancelarAssinaturaAsaas} rotulo="Parar a mensalidade automática" variante="perigo" className="mt-2 flex flex-col gap-2">
                <input type="hidden" name="id" value={c.id} />
              </FormAcao>
            </details>
          ) : (
            <details className="text-xs">
              <summary className="cursor-pointer text-destaque">Cobrar todo mês pelo Asaas</summary>
              <FormAcao acao={criarAssinaturaAsaas} rotulo="Criar mensalidade" className="mt-2 flex w-64 flex-col gap-2">
                <input type="hidden" name="id" value={c.id} />
                <label className="flex flex-col gap-1">Forma
                  <select name="forma" className="rounded-md border border-borda bg-superficie px-2 py-1.5"><option value="pix">PIX</option><option value="boleto">Boleto</option><option value="boleto_pix">Boleto ou PIX</option></select>
                </label>
                <label className="flex flex-col gap-1">Primeiro vencimento
                  <input name="primeiroVencimento" type="date" required className="rounded-md border border-borda bg-superficie px-2 py-1.5" />
                </label>
                <span className="text-texto-suave">O Asaas gera a cobrança de cada mês e o SciAdv lança e dá baixa sozinho.</span>
              </FormAcao>
            </details>
          ))}
          {c.status === "ativo" && (
            <details className="text-xs">
              <summary className="cursor-pointer text-texto-suave">Encerrar ou cancelar</summary>
              <div className="mt-2 flex flex-col gap-2">
                <FormAcao acao={mudarContrato} rotulo="Encerrar (concluído)" variante="secundario">
                  <input type="hidden" name="id" value={c.id} /><input type="hidden" name="status" value="encerrado" />
                </FormAcao>
                <FormAcao acao={mudarContrato} rotulo="Cancelar e cancelar parcelas abertas" variante="perigo">
                  <input type="hidden" name="id" value={c.id} /><input type="hidden" name="status" value="cancelado" />
                </FormAcao>
              </div>
            </details>
          )}
          </div>
        </li>
      ))}
    </ul>
  );
}
