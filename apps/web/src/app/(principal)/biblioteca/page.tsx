import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { apagarDaBiblioteca, definirCuradorArea, guardarNaBiblioteca } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { area as rotuloArea, AREAS, dataBr } from "@/lib/formato";

export const metadata: Metadata = { title: "Biblioteca" };

const TIPOS: Record<string, string> = { tese: "Tese", trecho: "Trecho", julgado: "Julgado" };

export default function BibliotecaPagina({ searchParams }: PageProps<"/biblioteca">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">Biblioteca do escritório</h1>
      <p className="text-sm text-texto-suave">Teses, trechos e julgados que o escritório usa nas peças. No editor da peça, aparecem ao lado para inserir no texto.</p>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** Biblioteca (backlog 244 e 247): busca sem acento por palavras e etiquetas. */
async function Conteudo({ searchParams }: { searchParams: PageProps<"/biblioteca">["searchParams"] }) {
  const sp = await searchParams;
  const busca = typeof sp.busca === "string" ? sp.busca : "";
  const tipo = typeof sp.tipo === "string" ? sp.tipo : "";
  const areaSel = typeof sp.area === "string" && AREAS.includes(sp.area) ? sp.area : "";
  let itens;
  let areas;
  try {
    [itens, areas] = await Promise.all([api.biblioteca(busca || undefined, tipo || undefined, areaSel || undefined), api.areasBiblioteca()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const [eu, usuarios] = areaSel ? await Promise.all([api.eu().catch(() => null), api.usuarios().catch(() => [])]) : [null, []];
  const gestao = eu?.papel === "socio_admin" || eu?.papel === "coordenador";
  const daArea = areas.find((a) => a.area === areaSel);
  return (
    <>
      {/* 381: a biblioteca separada por área, cada uma com quem cuida dela. */}
      <nav aria-label="Áreas da biblioteca" className="flex flex-wrap gap-1.5">
        <Link href="/biblioteca" aria-current={!areaSel ? "page" : undefined}
          className={`rounded-full border px-3 py-1 text-xs ${!areaSel ? "border-destaque bg-destaque text-superficie" : "border-borda hover:bg-fundo"}`}>Todas</Link>
        {areas.map((a) => (
          <Link key={a.area} href={`/biblioteca?area=${a.area}`} aria-current={areaSel === a.area ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-xs ${areaSel === a.area ? "border-destaque bg-destaque text-superficie" : "border-borda hover:bg-fundo"}`}>
            {rotuloArea(a.area)} ({a.itens})
          </Link>
        ))}
      </nav>
      {daArea && (
        <Secao titulo={`Área ${rotuloArea(daArea.area)}`}>
          <div className="flex flex-col gap-2 px-4 py-3 text-sm">
            <p>
              {daArea.curador ? <>Quem cuida: <strong>{daArea.curador}</strong>. O que entra na área chega a essa pessoa, que pode tirar o que estiver errado.</> : "Ninguém cuida desta área ainda."}
              {" "}<span className="text-texto-suave">{daArea.itens} item(ns) na biblioteca · {daArea.modelos} modelo(s) · {daArea.esteiras} esteira(s).</span>
            </p>
            {gestao && (
              <FormAcao acao={definirCuradorArea} rotulo="Salvar" variante="secundario" className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="area" value={daArea.area} />
                <div>
                  <label className={rotuloCampo} htmlFor="cur-area">Quem cuida da área</label>
                  <select id="cur-area" name="curadorId" defaultValue={daArea.curador_id ?? ""} className={campo}>
                    <option value="">Ninguém</option>
                    {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
                  </select>
                </div>
              </FormAcao>
            )}
          </div>
        </Secao>
      )}
      <form className="flex flex-wrap items-end gap-2" aria-label="Buscar na biblioteca">
        {areaSel && <input type="hidden" name="area" value={areaSel} />}
        <div className="min-w-64 flex-1"><label className={rotuloCampo} htmlFor="b-busca">Buscar</label><input id="b-busca" name="busca" defaultValue={busca} placeholder="dano moral negativação" className={campo} /></div>
        <div>
          <label className={rotuloCampo} htmlFor="b-tipo">Tipo</label>
          <select id="b-tipo" name="tipo" defaultValue={tipo} className={campo}>
            <option value="">Todos</option>{Object.entries(TIPOS).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
          </select>
        </div>
        <button className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Buscar</button>
      </form>
      <Secao titulo="Itens" contagem={itens.length}>
        {itens.length === 0 ? <Vazio texto={busca ? "Nada encontrado com essas palavras." : "A biblioteca está vazia. Guarde a primeira tese abaixo."} /> : (
          <ul className="divide-y divide-borda text-sm">
            {itens.map((b) => (
              <li key={b.id} className="flex flex-col gap-1 px-4 py-3">
                <p className="font-medium">{b.titulo} <span className="text-xs font-normal text-texto-suave">· {TIPOS[b.tipo]}{b.area ? ` · ${rotuloArea(b.area)}` : ""} · usada {b.usos}×</span></p>
                {b.tipo === "julgado" && (
                  <p className="text-xs text-texto-suave">{[b.tribunal, b.numero, b.relator ? `Rel. ${b.relator}` : null, b.julgado_em ? dataBr(b.julgado_em) : null].filter(Boolean).join(" · ")}
                    {b.link && <> · <a href={b.link} target="_blank" rel="noreferrer" className="text-destaque underline">abrir ↗</a></>}</p>
                )}
                <p className="line-clamp-4 whitespace-pre-wrap">{b.texto}</p>
                {b.etiquetas.length > 0 && <p className="text-xs text-texto-suave">{b.etiquetas.map((e) => `#${e}`).join(" ")}</p>}
                {b.pode_remover !== false && (
                  <FormAcao acao={apagarDaBiblioteca} rotulo="Remover" variante="secundario" className="flex items-center gap-2 text-xs">
                    <input type="hidden" name="id" value={b.id} />
                  </FormAcao>
                )}
              </li>
            ))}
          </ul>
        )}
        <details className="border-t border-borda px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium text-destaque">+ Guardar na biblioteca</summary>
          <FormAcao acao={guardarNaBiblioteca} rotulo="Guardar" limparAoSalvar className="mt-3 grid gap-3 sm:grid-cols-3">
            <div>
              <label className={rotuloCampo} htmlFor="n-tipo">Tipo</label>
              <select id="n-tipo" name="tipo" defaultValue="tese" className={campo}>{Object.entries(TIPOS).map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select>
            </div>
            <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="n-titulo">Título</label><input id="n-titulo" name="titulo" required minLength={3} maxLength={300} className={campo} /></div>
            <div className="sm:col-span-3"><label className={rotuloCampo} htmlFor="n-texto">Texto (para julgado, a ementa)</label><textarea id="n-texto" name="texto" required minLength={10} rows={5} className={campo} /></div>
            <div>
              <label className={rotuloCampo} htmlFor="n-area">Área</label>
              <select id="n-area" name="area" defaultValue={areaSel} className={campo}>
                <option value="">Sem área</option>{AREAS.map((a) => <option key={a} value={a}>{rotuloArea(a)}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="n-etiquetas">Etiquetas (separe por vírgula)</label><input id="n-etiquetas" name="etiquetas" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="n-trib">Tribunal (julgado)</label><input id="n-trib" name="tribunal" maxLength={40} placeholder="STJ" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="n-num">Número</label><input id="n-num" name="numero" maxLength={120} className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="n-rel">Relator</label><input id="n-rel" name="relator" maxLength={200} className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="n-data">Julgado em</label><input id="n-data" name="julgadoEm" type="date" className={campo} /></div>
            <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="n-link">Link</label><input id="n-link" name="link" type="url" className={campo} /></div>
          </FormAcao>
        </details>
      </Secao>
    </>
  );
}
