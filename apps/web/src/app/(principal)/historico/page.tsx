import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { limparHistoricoAcao } from "@/app/acoes";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi, type ItemHistoricoPessoal } from "@/lib/api";
import { dataBr, dataLocal, hora } from "@/lib/formato";

export const metadata: Metadata = { title: "Recentes" };

const TIPO_ROTULO: Record<ItemHistoricoPessoal["tipo"], string> = {
  processo: "Processo",
  cliente: "Cliente",
  documento: "Documento",
  peca: "Peça",
  prazo: "Prazo",
  tela: "Tela",
};

/** Histórico pessoal dos últimos 14 dias (backlog 458): retome exatamente de onde parou. */
export default function HistoricoPessoal() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Recentes</h1>
          <p className="text-sm text-texto-suave">O que você abriu ou alterou nos últimos 14 dias. Só você vê o seu histórico.</p>
        </div>
        <FormAcao acao={limparHistoricoAcao} rotulo="Limpar histórico" variante="secundario" className="flex items-center gap-2">
          {null}
        </FormAcao>
      </div>
      <Suspense fallback={<Carregando />}>
        <Lista />
      </Suspense>
    </div>
  );
}

async function Lista() {
  let itens: ItemHistoricoPessoal[];
  try {
    itens = await api.historicoPessoal();
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }

  if (itens.length === 0) {
    return (
      <div className="rounded-lg border border-borda bg-superficie">
        <Vazio texto="Nenhum item recente ainda. Conforme você abrir processos, clientes, peças e documentos, eles aparecem aqui." />
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-borda bg-superficie">
      <ul className="divide-y divide-borda">
        {itens.map((it) => (
          <li key={it.id}>
            <Link href={it.caminho} className="flex flex-col gap-1 px-4 py-3 hover:bg-fundo sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{it.titulo}</p>
                <p className="text-xs text-texto-suave">
                  {TIPO_ROTULO[it.tipo]} · {it.acao === "editou" ? "editado" : "aberto"}
                </p>
              </div>
              <p className="shrink-0 text-xs text-texto-suave">
                {dataBr(dataLocal(it.visto_em))} {hora(it.visto_em)}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
