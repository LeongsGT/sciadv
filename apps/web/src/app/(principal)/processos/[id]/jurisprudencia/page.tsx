import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { apagarJulgado, guardarJulgado, julgadoParaBiblioteca } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr } from "@/lib/formato";

export const metadata: Metadata = { title: "Jurisprudência do processo" };

export default function JurisprudenciaPagina({ params, searchParams }: PageProps<"/processos/[id]/jurisprudencia">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** Pesquisa de jurisprudência (backlog 156): atalhos nas bases públicas e os julgados guardados no processo. */
async function Conteudo({ params, searchParams }: { params: PageProps<"/processos/[id]/jurisprudencia">["params"]; searchParams: PageProps<"/processos/[id]/jurisprudencia">["searchParams"] }) {
  const { id } = await params;
  const sp = await searchParams;
  let j;
  try {
    j = await api.jurisprudencia(id, typeof sp.termos === "string" ? sp.termos : undefined);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <div>
        <Link href={`/processos/${id}`} className="text-sm text-destaque hover:underline">← Processo</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Jurisprudência</h1>
      </div>
      <Secao titulo="Pesquisar nas bases públicas">
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          <form className="flex flex-wrap items-end gap-2" aria-label="Termos da pesquisa">
            <div className="min-w-64 flex-1">
              <label className={rotuloCampo} htmlFor="termos">Termos</label>
              <input id="termos" name="termos" defaultValue={j.termos} className={campo} />
            </div>
            <button className="rounded-md border border-borda px-3 py-2 hover:bg-fundo">Atualizar os atalhos</button>
          </form>
          <p className="flex flex-wrap gap-3">
            {j.pesquisar.map((x) => <a key={x.base} href={x.url} target="_blank" rel="noreferrer" className="rounded-md border border-borda px-3 py-1.5 hover:bg-fundo">Pesquisar no {x.base} ↗</a>)}
          </p>
          <p className="text-xs text-texto-suave">Abre a pesquisa pública do tribunal numa aba nova. Achou um julgado útil? Guarde abaixo com a ementa e o link.</p>
        </div>
      </Secao>
      <Secao titulo="Julgados guardados" contagem={j.julgados.length}>
        {j.julgados.length === 0 ? <Vazio texto="Nenhum julgado guardado neste processo." /> : (
          <ul className="divide-y divide-borda text-sm">
            {j.julgados.map((x) => (
              <li key={x.id} className="flex flex-col gap-1 px-4 py-3">
                <p className="font-medium">{x.tribunal}{x.numero ? ` · ${x.numero}` : ""}{x.julgado_em ? ` · ${dataBr(x.julgado_em)}` : ""}
                  {x.link && <> · <a href={x.link} target="_blank" rel="noreferrer" className="text-destaque hover:underline">abrir ↗</a></>}</p>
                <p className="whitespace-pre-wrap">{x.ementa}</p>
                {x.observacao && <p className="text-xs text-texto-suave">Nota: {x.observacao}</p>}
                <div className="flex flex-wrap gap-2">
                  <FormAcao acao={julgadoParaBiblioteca} rotulo="Copiar para a biblioteca" variante="secundario" className="flex items-center gap-2 text-xs">
                    <input type="hidden" name="id" value={id} /><input type="hidden" name="julgado" value={x.id} />
                  </FormAcao>
                  <FormAcao acao={apagarJulgado} rotulo="Remover" variante="secundario" className="flex items-center gap-2 text-xs">
                    <input type="hidden" name="id" value={id} /><input type="hidden" name="julgado" value={x.id} />
                  </FormAcao>
                </div>
              </li>
            ))}
          </ul>
        )}
        <details className="border-t border-borda px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium text-destaque">+ Guardar julgado</summary>
          <FormAcao acao={guardarJulgado} rotulo="Guardar" limparAoSalvar className="mt-3 grid gap-3 sm:grid-cols-3">
            <input type="hidden" name="id" value={id} />
            <div><label className={rotuloCampo} htmlFor="j-trib">Tribunal</label><input id="j-trib" name="tribunal" required maxLength={40} placeholder="STJ" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="j-num">Número</label><input id="j-num" name="numero" maxLength={120} placeholder="REsp 0.000.000/UF" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="j-data">Julgado em</label><input id="j-data" name="julgadoEm" type="date" className={campo} /></div>
            <div className="sm:col-span-3"><label className={rotuloCampo} htmlFor="j-ementa">Ementa</label><textarea id="j-ementa" name="ementa" required rows={4} className={campo} /></div>
            <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="j-link">Link</label><input id="j-link" name="link" type="url" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="j-obs">Nota</label><input id="j-obs" name="observacao" className={campo} /></div>
          </FormAcao>
        </details>
      </Secao>
    </>
  );
}
