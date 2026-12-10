import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { excluirPeca, gerarWordPeca, reabrirPeca } from "@/app/acoes";
import { Carregando, ErroCarga } from "@/components/estado";
import { BotaoOutraJanela } from "@/components/duas-telas";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { dataBr, dataLocal, hora } from "@/lib/formato";
import { TIPOS_PECA } from "../tipos";
import { EditorPeca } from "./editor";

export const metadata: Metadata = { title: "Peça" };

export default function PecaPagina({ params, searchParams }: PageProps<"/processos/[id]/pecas/[peca]">) {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ params, searchParams }: { params: PageProps<"/processos/[id]/pecas/[peca]">["params"]; searchParams: PageProps<"/processos/[id]/pecas/[peca]">["searchParams"] }) {
  const { id, peca } = await params;
  const sp = await searchParams;
  const busca = typeof sp.busca === "string" ? sp.busca : undefined;
  const versao = typeof sp.versao === "string" ? Number(sp.versao) : null;
  let p, bib, antiga;
  try {
    [p, bib, antiga] = await Promise.all([api.peca(peca), api.biblioteca(busca), versao ? api.versaoPeca(peca, versao) : Promise.resolve(null)]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const travada = p.status === "finalizada";
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/processos/${id}/pecas`} className="text-sm text-destaque hover:underline">← Peças do processo</Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{p.titulo}</h1>
          <p className="text-sm text-texto-suave">{TIPOS_PECA[p.tipo_peca]} · {p.numero_cnj ?? "processo sem número"} · versão {p.versao} · {travada ? "finalizada (reabra para editar)" : "rascunho"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <BotaoOutraJanela href={`/processos/${id}`} rotulo="Abrir processo em outra janela" nomeJanela={`sciadv-proc-${id}`} />
          <Link href={`/ler/peca/${p.id}`} className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">
            Ler em tela cheia
          </Link>
        </div>
      </div>
      {antiga && (
        <section className="rounded-lg border border-atencao/40 bg-superficie px-4 py-3 text-sm" aria-labelledby="versao-antiga">
          <h2 id="versao-antiga" className="font-semibold">Versão {antiga.versao} ({dataBr(dataLocal(antiga.em))} {hora(antiga.em)})</h2>
          <p className="text-xs text-texto-suave">Para voltar a ela, copie o texto abaixo para o editor e salve: vira uma versão nova.</p>
          <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap font-serif">{antiga.texto}</pre>
        </section>
      )}
      <EditorPeca key={p.status} id={p.id} titulo={p.titulo} texto={p.texto} travada={travada} biblioteca={bib.slice(0, 20)} />
      <div className="flex flex-wrap items-start gap-4">
        <FormAcao acao={gerarWordPeca} rotulo="Gerar Word" pendente="Gerando…" className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="id" value={p.id} />
          {!travada && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="finalizar" /> e finalizar (trava a edição)</label>}
        </FormAcao>
        {travada && (
          <FormAcao acao={reabrirPeca} rotulo="Reabrir para editar" variante="secundario" className="flex items-center gap-3">
            <input type="hidden" name="id" value={p.id} />
          </FormAcao>
        )}
        {!p.documento_id && (
          <FormAcao acao={excluirPeca} rotulo="Excluir rascunho" variante="perigo" className="flex items-center gap-3">
            <input type="hidden" name="id" value={p.id} /><input type="hidden" name="processoId" value={id} />
          </FormAcao>
        )}
        {p.documento_id && <Link href={`/documento/${p.documento_id}`} className="py-2 text-sm text-destaque underline">Último Word gerado</Link>}
      </div>
      <details className="rounded-lg border border-borda bg-superficie px-4 py-3 text-sm">
        <summary className="cursor-pointer font-medium">Versões ({p.versoes.length})</summary>
        <ul className="mt-2 flex flex-col gap-1">
          {p.versoes.map((v) => (
            <li key={v.versao}>
              <Link href={`/processos/${id}/pecas/${p.id}?versao=${v.versao}`} className="text-destaque underline">Versão {v.versao}</Link>
              <span className="text-texto-suave"> · {v.autor}, {dataBr(dataLocal(v.em))} {hora(v.em)} · {v.tamanho.toLocaleString("pt-BR")} caracteres</span>
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}
