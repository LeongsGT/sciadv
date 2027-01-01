import { LimparCelularAoSair } from "@/components/celular-offline";
import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ContasDemo } from "@/components/formularios";
import { EsqueciSenha } from "@/components/sobre-desktop";
import { entrarComProvedor } from "@/app/acoes";
import { apiPublica } from "@/lib/api";
import { TelaAcesso } from "@/components/tela-acesso";
import { EntrarForm } from "./form";

export const metadata: Metadata = { title: "Entrar" };

// Contas do escritório de demonstração (db/dev/demo.sql), senha sciadv123.
const CONTAS_DEMO = [
  { nome: "Helena Andrade", email: "helena@demo.sciadv.test", papel: "sócia" },
  { nome: "Rafael Costa", email: "rafael@demo.sciadv.test", papel: "coordenação" },
  { nome: "Luísa Martins", email: "luisa@demo.sciadv.test", papel: "associada" },
  { nome: "Pedro Souza", email: "pedro@demo.sciadv.test", papel: "estagiário" },
];

export default function Entrar({ searchParams }: PageProps<"/entrar">) {
  return (
    <>
      <LimparCelularAoSair />
      <TelaAcesso
        titulo="Entrar no SciAdv"
        subtitulo="Use o e-mail e a senha da sua conta no escritório."
        abaixo={<Suspense><Acessos /></Suspense>}
      >
        <Suspense>
          <Aviso searchParams={searchParams} />
        </Suspense>
        <EntrarForm />
        <Suspense>
          <Provedores />
        </Suspense>
      </TelaAcesso>
    </>
  );
}

async function Aviso({ searchParams }: { searchParams: PageProps<"/entrar">["searchParams"] }) {
  const { expirou, inativo, fora, erroExterno } = await searchParams;
  const texto = typeof fora === "string" ? fora
    : typeof erroExterno === "string" ? erroExterno
      : inativo ? "A sessão foi encerrada por inatividade, para proteger os dados do escritório. Entre de novo."
        : expirou ? "Sua sessão expirou. Entre de novo." : null;
  if (!texto) return null;
  return <p className="mb-4 rounded-lg bg-atencao-fundo px-3 py-2 text-sm text-atencao">{texto.slice(0, 300)}</p>;
}

const NOME_PROVEDOR = { google: "Google", microsoft: "Microsoft" } as const;

/** Botões "Entrar com Google/Microsoft" quando o escritório configurou (backlog 21). */
async function Provedores() {
  const provedores = await apiPublica.provedoresLogin().catch(() => []);
  if (!provedores.length) return null;
  const variosEscritorios = new Set(provedores.map((p) => p.escritorio_id)).size > 1;
  return (
    <div className="mt-5 flex flex-col gap-2 border-t border-borda pt-5">
      {provedores.map((p) => (
        <form key={`${p.escritorio_id}-${p.provedor}`} action={entrarComProvedor}>
          <input type="hidden" name="escritorioId" value={p.escritorio_id} />
          <input type="hidden" name="provedor" value={p.provedor} />
          <button type="submit" className="w-full rounded-lg border border-borda px-3 py-2 text-sm font-medium hover:bg-fundo">
            Entrar com {NOME_PROVEDOR[p.provedor]}{variosEscritorios ? ` (${p.escritorio})` : ""}
          </button>
        </form>
      ))}
    </div>
  );
}

/** Criar conta, primeiro acesso, convite e contas de demonstração (enquanto estiverem ligadas). */
async function Acessos() {
  const s = await apiPublica.situacao().catch(() => null);
  return (
    <>
      {!s && (
        <p className="mt-4 rounded-lg bg-atencao-fundo px-3 py-2 text-center text-sm text-atencao">
          Os serviços do SciAdv ainda estão iniciando ou não responderam. Espere um minuto e recarregue a página (F5).
        </p>
      )}
      {s?.podePedirAcesso && (
        <p className="mt-5 text-center text-sm text-texto-suave lg:text-left">
          Ainda não tem conta? <Link href="/criar-conta" className="font-medium text-destaque hover:underline">Criar conta</Link>
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-start justify-center gap-x-4 gap-y-1 text-sm lg:justify-start">
        <Link href="/convite" className="text-destaque hover:underline">Recebi um convite</Link>
        {s?.podeCriarEscritorio && <Link href="/comecar" className="text-destaque hover:underline">Primeiro acesso: criar o escritório</Link>}
        {s && !s.podeCriarEscritorio && <EsqueciSenha />}
      </div>
      {s?.demonstracaoAtiva && (
        <div className="mt-5 rounded-xl border border-borda bg-superficie p-3 shadow-cartao">
          <p className="mb-2 px-2 text-xs text-texto-suave">
            Escritório de demonstração. Clique numa pessoa para preencher (senha <span className="font-mono">sciadv123</span>):
          </p>
          <ContasDemo contas={CONTAS_DEMO} />
        </div>
      )}
    </>
  );
}
