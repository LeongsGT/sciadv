import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando, ErroCarga } from "@/components/estado";
import { api, type Comparacao, ErroApi, type FichaDocumento } from "@/lib/api";

export const metadata: Metadata = { title: "Comparar versões" };

export default function PaginaComparar({ params, searchParams }: PageProps<"/documento/[id]/comparar">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ params, searchParams }: { params: PageProps<"/documento/[id]/comparar">["params"]; searchParams: PageProps<"/documento/[id]/comparar">["searchParams"] }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
  let d: FichaDocumento, c: Comparacao;
  try {
    [d, c] = await Promise.all([api.fichaDocumento(id), api.compararVersoes(id, um(sp.de), um(sp.para))]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <><Link href={`/documento/${id}`} className="text-sm text-destaque hover:underline">← Documento</Link><ErroCarga mensagem={erro.message} /></>;
    throw erro;
  }
  const versoes = [d.versao, ...d.versoes.map((v) => v.versao)];
  return (
    <>
      <div>
        <Link href={`/documento/${id}`} className="text-sm text-destaque hover:underline">← {d.nome_arquivo}</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Versão {c.de} × versão {c.para}</h1>
        <p className="text-sm text-texto-suave">
          {c.incluidos} parágrafo(s) incluído(s) e {c.removidos} removido(s). A comparação é pelo texto: formatação, imagens e tabelas não entram.
          {c.simplificado && " Os documentos são grandes e muito diferentes: as mudanças aparecem em bloco."}
        </p>
      </div>
      <form className="flex flex-wrap items-end gap-2 text-sm">
        <label className="flex flex-col gap-1">De
          <select name="de" defaultValue={c.de} className="rounded-md border border-borda bg-superficie px-2 py-1.5">{versoes.map((v) => <option key={v} value={v}>Versão {v}</option>)}</select>
        </label>
        <label className="flex flex-col gap-1">Para
          <select name="para" defaultValue={c.para} className="rounded-md border border-borda bg-superficie px-2 py-1.5">{versoes.map((v) => <option key={v} value={v}>Versão {v}</option>)}</select>
        </label>
        <button className="rounded-md border border-borda px-3 py-1.5 hover:bg-fundo">Comparar</button>
      </form>
      <p className="flex flex-wrap gap-4 text-xs text-texto-suave">
        <span><span className="rounded bg-ok/10 px-1 text-ok">+ verde</span> incluído na versão {c.para}</span>
        <span><span className="rounded bg-critico-fundo px-1 text-critico line-through">− vermelho</span> estava na versão {c.de}</span>
      </p>
      <ol className="flex flex-col gap-1 rounded-lg border border-borda bg-superficie p-4 text-sm leading-relaxed">
        {c.trechos.map((t, i) => t.tipo === "omitido" ? (
          <li key={i} className="py-1 text-center text-xs text-texto-suave">… {t.quantidade} parágrafo(s) iguais …</li>
        ) : t.tipo === "incluido" ? (
          <li key={i} className="rounded bg-ok/10 px-2 text-ok"><span className="sr-only">Incluído: </span>+ {t.texto}</li>
        ) : t.tipo === "removido" ? (
          <li key={i} className="rounded bg-critico-fundo px-2 text-critico line-through"><span className="sr-only">Removido: </span>− {t.texto}</li>
        ) : (
          <li key={i} className="px-2">{t.texto}</li>
        ))}
      </ol>
    </>
  );
}
