import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { salvarPerfisProtocolo } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { tamanhoArquivo } from "@/lib/formato";

export const metadata: Metadata = { title: "Preparar protocolo" };

export default function ProtocoloPagina({ params }: PageProps<"/processos/[id]/protocolo">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

/** Protocolo eletrônico assistido (backlog 160): PDFs no formato e no tamanho que o sistema aceita. */
async function Conteudo({ params }: { params: PageProps<"/processos/[id]/protocolo">["params"] }) {
  const { id } = await params;
  let p, perfis, eu;
  try {
    [p, perfis, eu] = await Promise.all([api.processo(id), api.perfisProtocolo(), api.eu()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <div>
        <Link href={`/processos/${id}`} className="text-sm text-destaque hover:underline">← {p.numero_cnj}</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Preparar protocolo</h1>
        <p className="text-sm text-texto-suave">
          Marque a peça e os anexos e a ordem. O SciAdv monta um pacote com os arquivos numerados em PDF: imagens viram PDF e arquivos
          grandes são divididos em partes dentro do limite do sistema. Depois é só anexar no sistema do tribunal, na mesma ordem.
        </p>
      </div>
      <Secao titulo="Documentos do processo" contagem={p.documentos.length}>
        {p.documentos.length === 0 ? <Vazio texto="Envie a peça e os anexos nos documentos do processo primeiro." /> : (
          <form method="post" action={`/processos-pacote/${id}`} className="flex flex-col gap-3 px-4 py-3 text-sm">
            <ul className="divide-y divide-borda rounded-md border border-borda">
              {p.documentos.map((d, i) => (
                <li key={d.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                  <input type="checkbox" name="documentos" value={d.id} id={`doc-${d.id}`} />
                  <label htmlFor={`doc-${d.id}`} className="min-w-0 flex-1">{d.nome_arquivo} <span className="text-xs text-texto-suave">· {tamanhoArquivo(d.tamanho_bytes)}{/pdf/.test(d.mime_type) ? "" : /image\/(png|jpe?g)/.test(d.mime_type) ? " · vira PDF" : " · não é PDF"}</span></label>
                  <label className="flex items-center gap-1 text-xs">Ordem <input name={`ordem_${d.id}`} type="number" min={1} defaultValue={i + 1} aria-label={`Ordem de ${d.nome_arquivo}`} className={`${campo} w-16`} /></label>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className={rotuloCampo} htmlFor="sistema">Sistema</label>
                <select id="sistema" name="sistema" defaultValue="pje" className={campo}>
                  {Object.entries(perfis).map(([k, v]) => <option key={k} value={k}>{v.nome} (até {v.limiteMb} MB por arquivo)</option>)}
                </select>
              </div>
              <button className="rounded-md bg-destaque px-3 py-2 font-medium text-superficie">Baixar o pacote</button>
            </div>
          </form>
        )}
      </Secao>
      {eu.papel === "socio_admin" && (
        <Secao titulo="Limites por sistema">
          <FormAcao acao={salvarPerfisProtocolo} rotulo="Salvar limites" variante="secundario" className="grid gap-3 px-4 py-3 sm:grid-cols-4">
            {Object.entries(perfis).map(([k, v]) => (
              <div key={k}>
                <label className={rotuloCampo} htmlFor={`lim-${k}`}>{v.nome} (MB por arquivo)</label>
                <input id={`lim-${k}`} name={k} type="number" min={1} max={200} defaultValue={v.limiteMb} className={campo} />
              </div>
            ))}
            <p className="text-xs text-texto-suave sm:col-span-4">Valores de partida; confira o limite atual no sistema do seu tribunal, que pode ser diferente.</p>
          </FormAcao>
        </Secao>
      )}
    </>
  );
}
