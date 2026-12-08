import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { aceitarAssinaturaPublica, recusarAssinaturaPublica } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { apiPublica, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";

// Assinatura eletrônica própria do SciAdv (backlog 420): página aberta pelo link único de cada
// signatário. Não aparece em buscadores e grava a prova do ato (IP, agente, data e sha-256 do PDF).
export const metadata: Metadata = { title: "Assinar documento", robots: { index: false, follow: false } };

const dataHora = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

const ESTADO: Record<string, string> = {
  pendente: "aguardando",
  aberto: "abriu o link",
  assinado: "assinou",
  recusado: "recusou",
  expirado: "link vencido",
};

export default function PaginaAssinar({ params }: PageProps<"/assinar/[token]">) {
  return (
    <div className="min-h-screen bg-fundo px-4 py-8 text-texto">
      <main className="mx-auto flex max-w-2xl flex-col gap-5">
        <Suspense fallback={<p className="text-center text-sm text-texto-suave">Abrindo documento…</p>}>
          <Conteudo params={params} />
        </Suspense>
      </main>
    </div>
  );
}

async function Conteudo({ params }: { params: PageProps<"/assinar/[token]">["params"] }) {
  const { token } = await params;
  let dados: Awaited<ReturnType<typeof apiPublica.abrirAssinatura>> | null = null;
  let erroMsg = "";
  try {
    dados = await apiPublica.abrirAssinatura(token);
  } catch (erro) {
    erroMsg = erro instanceof ErroApi ? erro.message : "Não foi possível abrir o link de assinatura.";
  }

  if (!dados) {
    return (
      <div className="mt-16 rounded-lg border border-borda bg-superficie p-6 text-center">
        <h1 className="text-lg font-semibold">Link indisponível</h1>
        <p className="mt-2 text-sm text-texto-suave">{erroMsg}</p>
      </div>
    );
  }

  const podeAssinar =
    dados.assinatura.status === "pendente" &&
    (dados.signatario.estado === "pendente" || dados.signatario.estado === "aberto") &&
    !dados.signatario.vencido;

  return (
    <>
      <header className="flex flex-col gap-1">
        <p className="text-sm text-texto-suave">
          {dados.escritorio.nome}
          {dados.escritorio.cidade ? ` · ${dados.escritorio.cidade}${dados.escritorio.uf ? `/${dados.escritorio.uf}` : ""}` : ""}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">Assinatura de documento</h1>
        <p className="text-sm text-texto-suave">
          Olá, <strong>{dados.signatario.nome}</strong>. Leia o documento abaixo antes de confirmar sua assinatura.
        </p>
      </header>

      <section className="rounded-lg border border-borda bg-superficie p-4">
        <h2 className="text-sm font-semibold">{dados.documento.descricao ?? dados.documento.nome}</h2>
        <p className="mt-1 text-xs text-texto-suave">Arquivo: {dados.documento.nome}</p>
        <p className="mt-1 break-all font-mono text-[11px] text-texto-suave">SHA-256: {dados.documento.sha256}</p>
        {dados.assinatura.status !== "cancelado" && (
          <div className="mt-3">
            <a
              href={`/assinar/${encodeURIComponent(token)}/arquivo`}
              target="_blank"
              rel="noreferrer"
              className="inline-block rounded-md border border-borda px-3 py-2 text-sm font-medium text-destaque hover:bg-fundo"
            >
              Abrir PDF completo
            </a>
          </div>
        )}
      </section>

      {dados.assinatura.status === "cancelado" && (
        <div role="alert" className="rounded-lg border border-borda bg-superficie p-4 text-sm text-texto-suave">
          Este pedido de assinatura foi cancelado pelo escritório.
        </div>
      )}

      {dados.signatario.estado === "assinado" && (
        <div role="status" className="rounded-lg border border-ok bg-superficie p-4 text-sm">
          <p className="font-medium text-ok">
            Você assinou este documento em {dados.signatario.assinado_em ? dataHora(dados.signatario.assinado_em) : "—"}.
          </p>
          {dados.assinatura.codigo_validacao && (
            <p className="mt-2 text-xs text-texto-suave">
              Código de validação pública:{" "}
              <Link href={`/validar/${dados.assinatura.codigo_validacao}`} className="font-mono font-medium text-destaque underline">
                {dados.assinatura.codigo_validacao}
              </Link>
            </p>
          )}
        </div>
      )}

      {dados.signatario.estado === "recusado" && (
        <div role="status" className="rounded-lg border border-critico bg-critico-fundo p-4 text-sm text-critico">
          <p className="font-medium">Você recusou a assinatura deste documento.</p>
          {dados.signatario.recusa_motivo && <p className="mt-1 text-xs">Motivo: {dados.signatario.recusa_motivo}</p>}
        </div>
      )}

      {dados.signatario.vencido && dados.signatario.estado !== "assinado" && dados.assinatura.status === "pendente" && (
        <div role="alert" className="rounded-lg border border-atencao bg-atencao-fundo p-4 text-sm text-atencao">
          Este link venceu em {dataHora(dados.signatario.expira_em)}. Peça um novo link ao escritório.
        </div>
      )}

      {podeAssinar && (
        <section className="flex flex-col gap-4 rounded-lg border border-borda bg-superficie p-4">
          <h2 className="text-base font-semibold">Confirmar assinatura</h2>
          <p className="text-xs text-texto-suave">
            Ao assinar, ficam registrados a data e hora, o endereço IP, o navegador usado e o código criptográfico (SHA-256)
            exato do PDF neste momento. Assinatura eletrônica simples (Lei 14.063/2020).
          </p>
          <FormAcao acao={aceitarAssinaturaPublica} rotulo="Assinar documento" pendente="Registrando assinatura…" className="flex flex-col gap-3">
            <input type="hidden" name="token" value={token} />
            {dados.signatario.exige_documento && (
              <div>
                <label className={rotuloCampo} htmlFor="ass-doc">Confirme seu CPF ou CNPJ *</label>
                <input id="ass-doc" name="documento" required inputMode="numeric" placeholder="Somente números ou formatado" className={campo} />
              </div>
            )}
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="concordo" required className="mt-1" />
              <span>Li o documento completo acima e concordo em assiná-lo eletronicamente.</span>
            </label>
          </FormAcao>

          <details className="border-t border-borda pt-3">
            <summary className="cursor-pointer text-xs font-medium text-critico">Recusar assinatura</summary>
            <div className="mt-3">
              <FormAcao acao={recusarAssinaturaPublica} rotulo="Confirmar recusa" pendente="Registrando recusa…" variante="perigo" className="flex flex-col gap-2">
                <input type="hidden" name="token" value={token} />
                <div>
                  <label className={rotuloCampo} htmlFor="ass-motivo">Motivo da recusa *</label>
                  <textarea id="ass-motivo" name="motivo" required minLength={3} maxLength={1000} rows={3} placeholder="Explique por que não vai assinar" className={campo} />
                </div>
              </FormAcao>
            </div>
          </details>
        </section>
      )}

      <section className="rounded-lg border border-borda bg-superficie p-4">
        <h2 className="text-sm font-semibold">Signatários ({dados.signatarios.length})</h2>
        <ul className="mt-2 divide-y divide-borda text-sm">
          {dados.signatarios.map((s) => (
            <li key={`${s.ordem}-${s.nome}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>{s.nome}</span>
              <span className="text-xs text-texto-suave">
                {ESTADO[s.estado] ?? s.estado}
                {s.assinado_em ? ` em ${dataHora(s.assinado_em)}` : ""}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
