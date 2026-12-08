import type { Metadata } from "next";
import { Suspense } from "react";
import { ValidarArquivo } from "@/components/validar-arquivo";
import { apiPublica, ErroApi } from "@/lib/api";

// Validação pública do documento assinado (backlog 420).
// Mostra o mínimo: escritório, data, hash e (só se autorizado) os signatários. Nunca entrega o PDF.
export const metadata: Metadata = { title: "Validar documento", robots: { index: false, follow: false } };

const dataHora = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

export default function PaginaValidar({ params }: PageProps<"/validar/[codigo]">) {
  return (
    <div className="min-h-screen bg-fundo px-4 py-8 text-texto">
      <main className="mx-auto flex max-w-2xl flex-col gap-5">
        <Suspense fallback={<p className="text-center text-sm text-texto-suave">Conferindo código…</p>}>
          <Conteudo params={params} />
        </Suspense>
      </main>
    </div>
  );
}

async function Conteudo({ params }: { params: PageProps<"/validar/[codigo]">["params"] }) {
  const { codigo } = await params;
  let dados: Awaited<ReturnType<typeof apiPublica.validarDocumento>> | null = null;
  let erroMsg = "";
  try {
    dados = await apiPublica.validarDocumento(codigo);
  } catch (erro) {
    erroMsg = erro instanceof ErroApi ? erro.message : "Não foi possível conferir o código.";
  }

  if (!dados) {
    return (
      <div className="mt-16 rounded-lg border border-borda bg-superficie p-6 text-center">
        <h1 className="text-lg font-semibold">Código não encontrado</h1>
        <p className="mt-2 text-sm text-texto-suave">{erroMsg}</p>
      </div>
    );
  }

  return (
    <>
      <header className="flex flex-col gap-1">
        <p className="text-sm text-texto-suave">
          {dados.escritorio.nome}
          {dados.escritorio.cidade ? ` · ${dados.escritorio.cidade}${dados.escritorio.uf ? `/${dados.escritorio.uf}` : ""}` : ""}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">Validação de documento assinado</h1>
        <p className="font-mono text-sm text-destaque">{dados.codigo}</p>
      </header>

      {dados.revogado_em ? (
        <div role="alert" className="rounded-lg border border-critico bg-critico-fundo p-4 text-sm text-critico">
          <p className="font-semibold">Código revogado em {dataHora(dados.revogado_em)}</p>
          {dados.revogado_motivo && <p className="mt-1">Motivo: {dados.revogado_motivo}</p>}
        </div>
      ) : (
        <div role="status" className="rounded-lg border border-ok bg-superficie p-4 text-sm">
          <p className="font-semibold text-ok">Registro encontrado e ativo</p>
          <p className="mt-1 text-xs text-texto-suave">
            Para ter certeza de que o PDF em mãos é idêntico ao assinado, selecione o arquivo abaixo.
          </p>
        </div>
      )}

      <section className="rounded-lg border border-borda bg-superficie p-4">
        <h2 className="mb-3 text-sm font-semibold">Dados do registro</h2>
        <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="text-texto-suave">Escritório</dt>
          <dd>{dados.escritorio.nome}</dd>
          <dt className="text-texto-suave">Emitido em</dt>
          <dd>{dataHora(dados.emitido_em)}</dd>
          <dt className="text-texto-suave">SHA-256 do PDF</dt>
          <dd className="break-all font-mono text-xs">{dados.sha256}</dd>
        </dl>
        {dados.signatarios && dados.signatarios.length > 0 && (
          <div className="mt-4 border-t border-borda pt-3">
            <h3 className="text-xs font-semibold text-texto-suave">Assinado por</h3>
            <ul className="mt-1 divide-y divide-borda text-sm">
              {dados.signatarios.map((s) => (
                <li key={`${s.nome}-${s.assinado_em}`} className="flex flex-wrap justify-between gap-2 py-1.5">
                  <span>{s.nome}</span>
                  <span className="text-xs text-texto-suave">{dataHora(s.assinado_em)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="rounded-lg border border-borda bg-superficie p-4">
        <h2 className="mb-3 text-sm font-semibold">Conferir integridade do PDF</h2>
        <ValidarArquivo codigo={dados.codigo} />
      </section>
    </>
  );
}
