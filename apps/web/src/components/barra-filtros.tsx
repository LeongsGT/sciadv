"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { alternarFavoritoFiltroAcao, excluirFiltro, lembrarUltimoFiltroAcao, salvarFiltro } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import type { FiltroSalvo } from "@/lib/api";
import { campo } from "@/lib/estilos";

/**
 * Barra reutilizável de filtros salvos, favoritos e último filtro lembrado por pessoa (backlog 452).
 * Funciona em qualquer lista do app (/processos, /prazos, /clientes, /documentos, /financeiro...).
 */
export function BarraFiltros({
  tela,
  caminhoBase,
  consultaAtual,
  salvos,
  ultimoFiltro,
}: {
  tela: string;
  caminhoBase: string;
  consultaAtual: string;
  salvos: FiltroSalvo[];
  ultimoFiltro?: string | null;
}) {
  const gravado = useRef<string | null>(null);

  // Grava o último filtro ativo na tela para a pessoa retomar na próxima visita.
  useEffect(() => {
    if (!consultaAtual || gravado.current === consultaAtual) return;
    gravado.current = consultaAtual;
    void lembrarUltimoFiltroAcao(tela, consultaAtual);
  }, [tela, consultaAtual]);

  const algumFiltro = consultaAtual.length > 0;
  const mostrarUltimo = !algumFiltro && Boolean(ultimoFiltro);

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {mostrarUltimo && ultimoFiltro && (
        <Link
          href={`${caminhoBase}?${ultimoFiltro}`}
          className="rounded-full border border-destaque/40 bg-superficie px-3 py-1 text-destaque hover:bg-fundo"
        >
          ↻ Voltar ao último filtro
        </Link>
      )}

      {salvos.map((f) => {
        const ativo = f.consulta === consultaAtual;
        return (
          <span key={f.id} className="flex items-center overflow-hidden rounded-full border border-borda bg-superficie">
            <FormAcao
              acao={alternarFavoritoFiltroAcao}
              rotulo={f.favorito ? "★" : "☆"}
              variante="secundario"
              className="flex [&_button]:rounded-none [&_button]:border-0 [&_button]:px-2 [&_button]:py-1"
            >
              <input type="hidden" name="id" value={f.id} />
            </FormAcao>
            <Link
              href={`${caminhoBase}?${f.consulta}`}
              className={`px-2.5 py-1 ${ativo ? "bg-destaque text-superficie" : "hover:bg-fundo"}`}
            >
              {f.nome}
            </Link>
            <FormAcao
              acao={excluirFiltro}
              rotulo="×"
              variante="secundario"
              className="flex [&_button]:rounded-none [&_button]:border-0 [&_button]:px-2 [&_button]:py-1"
            >
              <input type="hidden" name="id" value={f.id} />
            </FormAcao>
          </span>
        );
      })}

      {algumFiltro && !salvos.some((f) => f.consulta === consultaAtual) && (
        <details>
          <summary className="cursor-pointer text-destaque">Salvar este filtro</summary>
          <div className="mt-2 w-72 rounded-md border border-borda bg-superficie p-3 shadow-sm">
            <FormAcao acao={salvarFiltro} rotulo="Salvar" pendente="Salvando…">
              <input type="hidden" name="tela" value={tela} />
              <input type="hidden" name="consulta" value={consultaAtual} />
              <input
                name="nome"
                required
                maxLength={60}
                placeholder="Ex.: Trabalhistas da Luísa"
                aria-label="Nome do filtro"
                className={campo}
              />
              <label className="flex items-center gap-2 text-xs text-texto-suave">
                <input type="checkbox" name="favorito" value="sim" />
                Marcar como favorito
              </label>
            </FormAcao>
          </div>
        </details>
      )}
    </div>
  );
}
