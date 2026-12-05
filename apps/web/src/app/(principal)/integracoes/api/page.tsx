import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando, ErroCarga } from "@/components/estado";
import { apiPublica, ErroApi } from "@/lib/api";

export const metadata: Metadata = { title: "API do SciAdv" };

const COR: Record<string, string> = { get: "text-ok", post: "text-destaque", put: "text-atencao", patch: "text-atencao", delete: "text-critico" };

export default function DocumentacaoApi() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <div>
        <Link href="/equipe?aba=integracoes" className="text-sm text-destaque hover:underline">← Integrações</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">API do SciAdv</h1>
        <p className="text-sm text-texto-suave">A mesma documentação em OpenAPI: <a href="/api/v1/openapi.json" className="font-mono text-destaque underline">/api/v1/openapi.json</a> (para importar no Postman, no Zapier ou no Make).</p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

/** Documentação navegável da API pública (backlog 284), a partir do openapi.json. */
async function Conteudo() {
  let doc;
  try {
    doc = await apiPublica.especificacaoApi();
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <section className="rounded-lg border border-borda bg-superficie px-4 py-3 text-sm">
        {doc.info.description.split("\n\n").map((p, i) => <p key={i} className="mb-2 whitespace-pre-wrap">{p.replace(/\*\*/g, "").replace(/`/g, "")}</p>)}
      </section>
      {Object.entries(doc.paths).flatMap(([caminho, metodos]) => Object.entries(metodos).map(([metodo, op]) => {
        const exemploEntrada = op.requestBody ? Object.values(op.requestBody.content)[0]?.example : undefined;
        const ok = Object.entries(op.responses).find(([s]) => s.startsWith("2"));
        const exemploSaida = ok?.[1].content ? Object.values(ok[1].content)[0]?.example : undefined;
        return (
          <details key={`${metodo} ${caminho}`} className="rounded-lg border border-borda bg-superficie px-4 py-3 text-sm">
            <summary className="cursor-pointer"><span className={`mr-2 font-mono font-semibold uppercase ${COR[metodo] ?? ""}`}>{metodo}</span><span className="font-mono">{caminho}</span> <span className="text-texto-suave">· {op.summary}</span></summary>
            <div className="mt-3 flex flex-col gap-2">
              {op.parameters && op.parameters.length > 0 && (
                <p className="text-xs"><span className="font-medium">Parâmetros:</span> {op.parameters.map((x) => `${x.name} (${x.in}${x.required ? ", obrigatório" : ""})`).join("; ")}</p>
              )}
              {exemploEntrada !== undefined && <div><p className="text-xs font-medium">Corpo de exemplo</p><pre className="overflow-auto rounded-md bg-fundo p-2 text-xs">{JSON.stringify(exemploEntrada, null, 2)}</pre></div>}
              {exemploSaida !== undefined && <div><p className="text-xs font-medium">Resposta de exemplo ({ok![0]})</p><pre className="overflow-auto rounded-md bg-fundo p-2 text-xs">{JSON.stringify(exemploSaida, null, 2)}</pre></div>}
              <p className="text-xs text-texto-suave">Erros: {Object.keys(op.responses).filter((s) => !s.startsWith("2")).join(", ")}, sempre com {'{ "message": "explicação" }'}.</p>
            </div>
          </details>
        );
      }))}
    </>
  );
}
