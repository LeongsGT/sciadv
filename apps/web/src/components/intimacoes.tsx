"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { triarLote, type Estado } from "@/app/acoes";
import { Mensagem } from "@/components/formularios";
import type { IntimacaoResumo } from "@/lib/api";
import { dataBr, CLASSIFICACAO_INTIMACAO, tomClassificacao } from "@/lib/formato";

/** Caixa "Para triar" com seleção para arquivar várias de uma vez (backlog 46). */
export function CaixaParaTriar({ itens }: { itens: IntimacaoResumo[] }) {
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [estado, setEstado] = useState<Estado>(null);
  const [ocupado, iniciar] = useTransition();
  const todas = itens.length > 0 && marcadas.size === itens.length;
  const alternar = (id: string) => setMarcadas((m) => {
    const n = new Set(m);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const arquivar = (acao: "ciencia" | "nao_e_do_escritorio") => iniciar(async () => {
    const r = await triarLote([...marcadas], acao);
    setEstado(r);
    if (r?.ok) setMarcadas(new Set());
  });

  return (
    <div className="overflow-hidden rounded-lg border border-borda bg-superficie">
      <div className="flex flex-wrap items-center gap-3 border-b border-borda px-4 py-2 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={todas} onChange={() => setMarcadas(todas ? new Set() : new Set(itens.map((i) => i.id)))} />
          {marcadas.size ? `${marcadas.size} selecionada(s)` : "Selecionar"}
        </label>
        {marcadas.size > 0 && (
          <>
            <button type="button" disabled={ocupado} onClick={() => arquivar("ciencia")}
                    className="rounded-md border border-borda px-2.5 py-1 hover:bg-fundo disabled:opacity-60">Arquivar como ciência</button>
            <button type="button" disabled={ocupado} onClick={() => arquivar("nao_e_do_escritorio")}
                    className="rounded-md border border-borda px-2.5 py-1 hover:bg-fundo disabled:opacity-60">Não são do escritório</button>
          </>
        )}
        <Mensagem estado={estado} />
      </div>
      <ul className="divide-y divide-borda">
        {itens.map((i) => (
          <li key={i.id} className={`flex items-start gap-3 px-4 py-3 ${marcadas.has(i.id) ? "bg-fundo" : ""}`}>
            <input type="checkbox" checked={marcadas.has(i.id)} onChange={() => alternar(i.id)} className="mt-1" aria-label="Selecionar intimação" />
            <Link href={`/intimacoes/${i.id}`} className="min-w-0 flex-1 hover:underline-offset-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-texto-suave">
                <span>{dataBr(i.data_disponibilizacao)}</span>
                {i.numero_cnj && <span className="font-mono">{i.numero_cnj}</span>}
                {i.classificacao && CLASSIFICACAO_INTIMACAO[i.classificacao] && (
                  <span className={`rounded px-1.5 py-0.5 ${tomClassificacao(i.classificacao)}`} title={i.classificacao_origem === "ia" ? "Classificada pelo assistente de IA" : "Classificada automaticamente pelo texto"}>
                    {CLASSIFICACAO_INTIMACAO[i.classificacao]}
                  </span>
                )}
                {i.status === "verificar" && <span className="rounded bg-atencao-fundo px-1.5 py-0.5 text-atencao">verificar: possível homônimo</span>}
                {!i.processo_id && i.status !== "verificar" && <span className="rounded bg-atencao-fundo px-1.5 py-0.5 text-atencao">fora da carteira</span>}
                {i.nome_monitorado && <span className="rounded bg-fundo px-1.5 py-0.5">pelo nome: {i.nome_monitorado}</span>}
              </div>
              <p className="mt-1 line-clamp-2 text-sm">{i.resumo}</p>
              {i.orgao && <p className="mt-0.5 text-xs text-texto-suave">{i.orgao}</p>}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
