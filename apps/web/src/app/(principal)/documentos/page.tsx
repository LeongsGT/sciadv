import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { acompanharAssinatura } from "@/app/acoes";
import { Carregando, Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { campo } from "@/lib/estilos";
import { api, ErroApi, type ResultadoBusca } from "@/lib/api";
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
        </div>
      </div>
      <Suspense fallback={<Carregando />}>
        <Busca searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={null}>
        <AguardandoAssinatura />
      </Suspense>
    </div>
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
                    <a href={`/documentos/${r.id}`} target="_blank" rel="noreferrer" className="text-sm font-medium text-destaque hover:underline">{r.nome_arquivo}</a>
                    <span className="text-xs text-texto-suave">
                      {tipoDocumento(r.tipo)} · {dataBr(r.criado_em)}
                      {r.texto_status === "sem_texto" && " · digitalizado (sem texto pesquisável)"}
                    </span>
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
