import Link from "next/link";
import { mudarContrato } from "@/app/acoes";
import { Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import type { ContratoHonorarios } from "@/lib/api";
import { dataBr, dinheiro, tipoHonorario } from "@/lib/formato";

/** Contratos de honorários com o quanto já foi lançado e recebido. */
export function ListaContratos({ contratos, mostrarCliente = true }: { contratos: ContratoHonorarios[]; mostrarCliente?: boolean }) {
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
          </div>
          {c.status === "ativo" && (
            <details className="shrink-0 text-xs">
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
        </li>
      ))}
    </ul>
  );
}
