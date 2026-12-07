import type { Metadata } from "next";
import { Suspense } from "react";
import { apiPublica, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { tamanhoArquivo } from "@/lib/formato";

// Acesso público a documento por link com prazo e senha (backlog 434).
export const metadata: Metadata = { title: "Documento compartilhado", robots: { index: false, follow: false } };

const dataHora = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

export default function PaginaDocLink({ params }: PageProps<"/doc-link/[token]">) {
  return (
    <div className="min-h-screen bg-fundo px-4 py-8 text-texto">
      <main className="mx-auto flex max-w-xl flex-col gap-5">
        <Suspense fallback={<p className="text-center text-sm text-texto-suave">Abrindo link…</p>}>
          <Conteudo params={params} />
        </Suspense>
      </main>
    </div>
  );
}

async function Conteudo({ params }: { params: PageProps<"/doc-link/[token]">["params"] }) {
  const { token } = await params;
  let info: Awaited<ReturnType<typeof apiPublica.docLinkInfo>> | null = null;
  let erroMsg = "";
  try {
    info = await apiPublica.docLinkInfo(token);
  } catch (erro) {
    erroMsg = erro instanceof ErroApi ? erro.message : "Não foi possível abrir o link.";
  }

  if (!info) {
    return (
      <div className="mt-16 rounded-lg border border-borda bg-superficie p-6 text-center">
        <h1 className="text-lg font-semibold">Link indisponível</h1>
        <p className="mt-2 text-sm text-texto-suave">{erroMsg}</p>
      </div>
    );
  }

  const indisponivel = info.revogado || info.vencido;

  return (
    <>
      <header className="flex flex-col gap-1">
        <p className="text-sm text-texto-suave">
          {info.escritorio.nome}
          {info.escritorio.cidade ? ` · ${info.escritorio.cidade}${info.escritorio.uf ? `/${info.escritorio.uf}` : ""}` : ""}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">Documento compartilhado</h1>
        {info.destinatario && <p className="text-sm text-texto-suave">Enviado para: {info.destinatario}</p>}
      </header>

      <section className="rounded-lg border border-borda bg-superficie p-4">
        <p className="text-sm font-medium">{info.documento.descricao ?? info.documento.nome}</p>
        <p className="mt-1 text-xs text-texto-suave">
          {info.documento.nome} · {tamanhoArquivo(String(info.documento.tamanho_bytes))} · válido até {dataHora(info.expira_em)}
        </p>
      </section>

      {indisponivel ? (
        <div role="alert" className="rounded-lg border border-atencao bg-atencao-fundo p-4 text-sm text-atencao">
          {info.revogado ? "Este link foi revogado pelo escritório." : `Este link venceu em ${dataHora(info.expira_em)}. Peça um novo ao escritório.`}
        </div>
      ) : (
        <form method="POST" action={`/doc-link/${encodeURIComponent(token)}/baixar`} className="flex flex-col gap-3 rounded-lg border border-borda bg-superficie p-4">
          <p className="text-xs text-texto-suave">
            O acesso a este arquivo fica registrado com data, hora e endereço IP.
          </p>
          <div>
            <label className={rotuloCampo} htmlFor="dl-quem">Seu nome (opcional)</label>
            <input id="dl-quem" name="quem" maxLength={200} defaultValue={info.destinatario ?? ""} className={campo} />
          </div>
          {info.exige_senha && (
            <div>
              <label className={rotuloCampo} htmlFor="dl-senha">Senha fornecida pelo escritório *</label>
              <input id="dl-senha" name="senha" type="password" required autoComplete="off" className={campo} />
            </div>
          )}
          <div>
            <button type="submit" className="rounded-md bg-destaque px-4 py-2 text-sm font-medium text-superficie">
              Baixar documento
            </button>
          </div>
        </form>
      )}
    </>
  );
}
