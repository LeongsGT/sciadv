import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { criarPeca } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataLocal, dataBr } from "@/lib/formato";
import { TIPOS_PECA } from "./tipos";

export const metadata: Metadata = { title: "Peças do processo" };

export default function PecasPagina({ params }: PageProps<"/processos/[id]/pecas">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

/** Peças redigidas no app (backlog 241): lista do processo e criação em branco ou por modelo. */
async function Conteudo({ params }: { params: PageProps<"/processos/[id]/pecas">["params"] }) {
  const { id } = await params;
  let pecas, modelos;
  try {
    [pecas, modelos] = await Promise.all([api.pecas(id), api.modelos()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <div>
        <Link href={`/processos/${id}`} className="text-sm text-destaque hover:underline">← Processo</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Peças</h1>
      </div>
      <Secao titulo="Peças do processo" contagem={pecas.length}>
        {pecas.length === 0 ? <Vazio texto="Nenhuma peça redigida aqui ainda." /> : (
          <ul className="divide-y divide-borda text-sm">
            {pecas.map((p) => (
              <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3">
                <Link href={`/processos/${id}/pecas/${p.id}`} className="font-medium text-destaque underline">{p.titulo}</Link>
                <span className="text-xs text-texto-suave">
                  {TIPOS_PECA[p.tipo_peca]} · versão {p.versao} · {p.status === "finalizada" ? "finalizada" : "rascunho"} · {p.atualizado_por}, {dataBr(dataLocal(p.atualizado_em))}
                </span>
              </li>
            ))}
          </ul>
        )}
        <details className="border-t border-borda px-4 py-3" open={pecas.length === 0}>
          <summary className="cursor-pointer text-sm font-medium text-destaque">+ Nova peça</summary>
          <FormAcao acao={criarPeca} rotulo="Criar e abrir" className="mt-3 grid gap-3 sm:grid-cols-3">
            <input type="hidden" name="processoId" value={id} />
            <div className="sm:col-span-3"><label className={rotuloCampo} htmlFor="p-titulo">Título</label><input id="p-titulo" name="titulo" required minLength={3} maxLength={200} placeholder="Contestação" className={campo} /></div>
            <div>
              <label className={rotuloCampo} htmlFor="p-tipo">Tipo</label>
              <select id="p-tipo" name="tipoPeca" defaultValue="manifestacao" className={campo}>
                {Object.entries(TIPOS_PECA).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="p-modelo">Começar de um modelo</label>
              <select id="p-modelo" name="modeloId" defaultValue="" className={campo}>
                <option value="">Em branco</option>
                {modelos.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
              </select>
            </div>
            <p className="text-xs text-texto-suave sm:col-span-3">Com modelo, os campos (partes, número, juízo) já vêm preenchidos com os dados deste processo.</p>
          </FormAcao>
        </details>
      </Secao>
      <p className="text-sm"><Link href="/biblioteca" className="text-destaque underline">Biblioteca do escritório</Link>: teses, trechos e julgados para usar nas peças.</p>
    </>
  );
}
