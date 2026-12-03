import type { Metadata } from "next";
import { Suspense } from "react";
import { apiPublica, type DadosPortal, ErroApi } from "@/lib/api";

// Portal do cliente (backlog 94): página aberta pelo link que o escritório manda. Sem login; nada de
// dados internos (prazos, anotações, financeiro). Não aparece em buscadores.
export const metadata: Metadata = { title: "Acompanhe seu processo", robots: { index: false, follow: false } };

const dataHora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const data = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const SITUACAO: Record<string, string> = { ativo: "em andamento", suspenso: "suspenso", arquivado: "arquivado" };

export default function Portal({ params }: PageProps<"/portal/[token]">) {
  return (
    <div className="min-h-screen bg-fundo px-4 py-6 text-texto">
      <div className="mx-auto flex max-w-2xl flex-col gap-5">
        <Suspense fallback={<p className="text-center text-sm text-texto-suave">Abrindo…</p>}>
          <Conteudo params={params} />
        </Suspense>
      </div>
    </div>
  );
}

async function Conteudo({ params }: { params: PageProps<"/portal/[token]">["params"] }) {
  const { token } = await params;
  let d: DadosPortal;
  try {
    d = await apiPublica.portal(token);
  } catch (erro) {
    const msg = erro instanceof ErroApi ? erro.message : "Não foi possível abrir. Tente de novo mais tarde.";
    return <p className="mt-20 rounded-lg border border-borda bg-superficie p-6 text-center">{msg}</p>;
  }
  return (
    <>
      <header>
        <p className="text-sm text-texto-suave">{d.escritorio.nome}{d.escritorio.cidade ? ` · ${d.escritorio.cidade}/${d.escritorio.uf}` : ""}</p>
        <h1 className="text-2xl font-semibold tracking-tight">Olá, {d.cliente.split(" ")[0]}</h1>
        <p className="text-sm text-texto-suave">Acompanhe aqui seus processos. Dúvidas, fale com o escritório.</p>
      </header>

      {d.processos.length === 0 && <p className="rounded-lg border border-borda bg-superficie p-4 text-sm">Nenhum processo para mostrar.</p>}
      {d.processos.map((p) => (
        <section key={p.id} className="rounded-lg border border-borda bg-superficie">
          <div className="border-b border-borda px-4 py-3">
            <p className="font-mono text-sm">{p.numero_cnj}</p>
            <p className="font-medium">{[p.classe, p.assunto].filter(Boolean).join(" · ") || "Processo"}</p>
            <p className="text-xs text-texto-suave">{[p.orgao, SITUACAO[p.situacao] ?? p.situacao].filter(Boolean).join(" · ")}</p>
          </div>
          {p.audiencias.length > 0 && (
            <div className="border-b border-borda bg-atencao-fundo px-4 py-3 text-sm">
              {p.audiencias.map((a, i) => (
                <p key={i}><strong>Audiência {dataHora(a.inicio)}</strong>{a.modalidade === "virtual" ? " (virtual)" : a.endereco ? ` · ${a.endereco}` : ""}</p>
              ))}
            </div>
          )}
          <ul className="divide-y divide-borda">
            {p.andamentos.length === 0 && <li className="px-4 py-3 text-sm text-texto-suave">Ainda sem andamentos registrados.</li>}
            {p.andamentos.slice(0, 15).map((a, i) => (
              <li key={i} className="px-4 py-2.5 text-sm">
                <span className="mr-2 font-mono text-xs text-texto-suave">{data(a.data)}</span>{a.descricao}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {d.documentos.length > 0 && (
        <section className="rounded-lg border border-borda bg-superficie">
          <h2 className="border-b border-borda px-4 py-3 font-medium">Documentos</h2>
          <ul className="divide-y divide-borda">
            {d.documentos.map((doc) => (
              <li key={doc.id} className="px-4 py-2.5 text-sm">
                <a href={`/portal/${token}/documentos/${doc.id}`} target="_blank" rel="noreferrer" className="font-medium text-destaque hover:underline">
                  {doc.descricao ?? doc.nome}
                </a>
                <p className="text-xs text-texto-suave">{[data(doc.criado_em), doc.numero_cnj].filter(Boolean).join(" · ")}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="text-center text-xs text-texto-suave">Link pessoal: não compartilhe. Atualizado em {dataHora(new Date().toISOString())}.</p>
    </>
  );
}
