import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { acompanharAssinatura } from "@/app/acoes";
import { Carregando, Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { PerguntaAcervo } from "@/components/pergunta-acervo";
import { campo } from "@/lib/estilos";
import { api, type DocumentoOrganizado, ErroApi, type ResultadoBusca } from "@/lib/api";
import { dataBr, tipoDocumento } from "@/lib/formato";

export const metadata: Metadata = { title: "Documentos" };

export default function Documentos({ searchParams }: PageProps<"/documentos">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Documentos</h1>
          <p className="text-sm text-texto-suave">Busque pelo nome ou por qualquer trecho de dentro dos PDFs e documentos do Word do escritório.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/modelos/gerar" className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Gerar documento</Link>
          <Link href="/modelos" className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Modelos</Link>
          <Link href="/digitalizar" className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Digitalizar</Link>
          <Link href="/lixeira" className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Lixeira e duplicados</Link>
        </div>
      </div>
      <Suspense fallback={<Carregando />}>
        <Busca searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={null}>
        <Organizacao searchParams={searchParams} />
      </Suspense>
      <Secao titulo="Perguntar ao acervo (IA)">
        <div className="px-4 py-3">
          <PerguntaAcervo />
        </div>
      </Secao>
      <Suspense fallback={null}>
        <AguardandoAssinatura />
      </Suspense>
    </div>
  );
}

/** Pastas e etiquetas (backlog 165): atalhos e a lista do que foi escolhido. */
async function Organizacao({ searchParams }: { searchParams: PageProps<"/documentos">["searchParams"] }) {
  const sp = await searchParams;
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
  const pasta = um(sp.pasta);
  const etiqueta = um(sp.etiqueta);
  const org = await api.organizacaoAcervo().catch(() => null);
  if (!org || (!org.pastas.length && !org.etiquetas.length)) return null;
  let lista: DocumentoOrganizado[] | null = null;
  if (pasta || etiqueta) lista = await api.listaAcervo({ pasta, etiqueta }).catch(() => []);
  const chip = (ativo: boolean) => `rounded-full border px-2.5 py-0.5 text-xs ${ativo ? "border-destaque bg-destaque text-superficie" : "border-borda hover:bg-fundo"}`;
  return (
    <Secao titulo="Pastas e etiquetas">
      <div className="flex flex-col gap-2 px-4 py-3">
        {org.pastas.length > 0 && (
          <nav aria-label="Pastas" className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-texto-suave">Pastas:</span>
            {org.pastas.map((p) => (
              <Link key={p.pasta} href={pasta === p.pasta ? "/documentos" : `/documentos?pasta=${encodeURIComponent(p.pasta)}`} aria-current={pasta === p.pasta ? "true" : undefined} className={chip(pasta === p.pasta)}>
                {p.pasta} · {p.documentos}
              </Link>
            ))}
          </nav>
        )}
        {org.etiquetas.length > 0 && (
          <nav aria-label="Etiquetas" className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-texto-suave">Etiquetas:</span>
            {org.etiquetas.map((e) => (
              <Link key={e.etiqueta} href={etiqueta === e.etiqueta ? "/documentos" : `/documentos?etiqueta=${encodeURIComponent(e.etiqueta)}`} aria-current={etiqueta === e.etiqueta ? "true" : undefined} className={chip(etiqueta === e.etiqueta)}>
                #{e.etiqueta} · {e.documentos}
              </Link>
            ))}
          </nav>
        )}
      </div>
      {lista && (
        <ul className="divide-y divide-borda border-t border-borda">
          {lista.length === 0 && <li className="px-4 py-3 text-sm text-texto-suave">Nenhum documento.</li>}
          {lista.map((d) => (
            <li key={d.id} className="px-4 py-2.5">
              <Link href={`/documento/${d.id}`} className="text-sm font-medium text-destaque hover:underline">{d.nome_arquivo}</Link>
              <p className="text-xs text-texto-suave">
                {[tipoDocumento(d.tipo), d.numero_cnj, d.pessoa, dataBr(d.criado_em.slice(0, 10)), d.versao > 1 ? `versão ${d.versao}` : null,
                  d.etiquetas.length ? d.etiquetas.map((t) => `#${t}`).join(" ") : null].filter(Boolean).join(" · ")}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Secao>
  );
}

/** Contratos enviados para assinatura que ainda faltam assinar (backlog 79). */
async function AguardandoAssinatura() {
  const lista = await api.assinaturas("pendente").catch(() => []);
  if (!lista.length) return null;
  return (
    <Secao titulo="Aguardando assinatura" contagem={lista.length}>
      <ul className="divide-y divide-borda">
        {lista.map((a) => (
          <li key={a.id} className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 text-sm">
              <a href={`/documentos/${a.documento_id}`} target="_blank" rel="noreferrer" className="font-medium text-destaque hover:underline">{a.descricao ?? a.documento}</a>
              <p className="text-xs text-texto-suave">
                {[a.cliente, a.numero_cnj, `enviado por ${a.criado_por} em ${dataBr(a.criado_em.slice(0, 10))}`].filter(Boolean).join(" · ")}
                {" · "}{a.signatarios.map((s) => `${s.nome} (${s.status})`).join(", ")}
              </p>
            </div>
            <FormAcao acao={acompanharAssinatura} rotulo="Atualizar" pendente="Consultando…" variante="secundario" className="flex items-center gap-2 text-xs">
              <input type="hidden" name="id" value={a.id} />
            </FormAcao>
          </li>
        ))}
      </ul>
    </Secao>
  );
}

/** Trecho com os termos achados em destaque ([[...]] vem da API). */
function Trecho({ texto }: { texto: string }) {
  return (
    <p className="mt-1 text-xs text-texto-suave">
      {texto.split(/(\[\[[^\]]*\]\])/g).map((p, i) => p.startsWith("[[")
        ? <mark key={i} className="rounded bg-destaque/25 px-0.5 text-texto">{p.slice(2, -2)}</mark>
        : <span key={i}>{p}</span>)}
    </p>
  );
}

async function Busca({ searchParams }: { searchParams: PageProps<"/documentos">["searchParams"] }) {
  const sp = await searchParams;
  const q = (Array.isArray(sp.q) ? sp.q[0] : sp.q)?.trim() ?? "";
  let resultados: ResultadoBusca[] | null = null;
  let pendentes = 0;
  let erro = "";
  if (q) {
    try {
      ({ resultados, pendentes } = await api.buscarDocumentos({ q }));
    } catch (e) {
      if (!(e instanceof ErroApi)) throw e;
      erro = e.message;
    }
  }
  return (
    <>
      <form className="flex gap-2" role="search">
        <input name="q" defaultValue={q} autoFocus placeholder="Ex.: horas extras, cláusula de foro, nome da parte…" aria-label="Buscar nos documentos" className={campo} />
        <button className="rounded-md bg-destaque px-4 py-2 text-sm font-medium text-superficie">Buscar</button>
      </form>
      {erro && <p role="alert" className="text-sm text-critico">{erro}</p>}
      {resultados && (
        <Secao titulo={`Resultados para "${q}"`} contagem={resultados.length}>
          {resultados.length === 0 ? (
            <p className="px-4 py-4 text-sm text-texto-suave">Nada encontrado. Confira a grafia ou use menos palavras.</p>
          ) : (
            <ul className="divide-y divide-borda">
              {resultados.map((r) => (
                <li key={r.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <Link href={`/documento/${r.id}`} className="text-sm font-medium text-destaque hover:underline">{r.nome_arquivo}</Link>
                    <span className="text-xs text-texto-suave">
                      {tipoDocumento(r.tipo)} · {dataBr(r.criado_em)}
                      {r.texto_status === "sem_texto" && " · digitalizado (sem texto pesquisável)"}
                    </span>
                    {r.naFoto && (
                      <Link href={`/documento/${r.id}?${new URLSearchParams({ naFoto: q, pagina: String(r.naFoto.pagina) })}#pagina-ocr`} className="text-xs text-destaque hover:underline">
                        Ver na foto · página {r.naFoto.pagina}{r.naFoto.ocorrencias > 1 ? ` (${r.naFoto.ocorrencias} vezes)` : ""}
                      </Link>
                    )}
                  </div>
                  <p className="text-xs text-texto-suave">
                    {r.numero_cnj && r.processo_id && <Link href={`/processos/${r.processo_id}`} className="font-mono hover:underline">{r.numero_cnj}</Link>}
                    {r.numero_cnj && r.pessoa ? " · " : ""}
                    {r.pessoa && r.pessoa_id && <Link href={`/clientes/${r.pessoa_id}`} className="hover:underline">{r.pessoa}</Link>}
                  </p>
                  {r.trecho && <Trecho texto={r.trecho} />}
                </li>
              ))}
            </ul>
          )}
          {pendentes > 0 && <p className="border-t border-borda px-4 py-2 text-xs text-texto-suave">{pendentes} documento(s) ainda sendo lido(s) para a busca.</p>}
        </Secao>
      )}
    </>
  );
}
