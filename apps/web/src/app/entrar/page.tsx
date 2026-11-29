import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ContasDemo } from "@/components/formularios";
import { apiPublica } from "@/lib/api";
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
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-destaque text-2xl font-bold text-superficie">S</div>
          <h1 className="text-xl font-semibold tracking-tight">Entrar no SciAdv</h1>
        </div>
        <div className="rounded-lg border border-borda bg-superficie p-5">
          <Suspense>
            <Aviso searchParams={searchParams} />
          </Suspense>
          <EntrarForm />
        </div>
        <Suspense>
          <Acessos />
        </Suspense>
      </div>
    </div>
  );
}

async function Aviso({ searchParams }: { searchParams: PageProps<"/entrar">["searchParams"] }) {
  const { expirou, inativo } = await searchParams;
  if (!expirou && !inativo) return null;
  return (
    <p className="mb-3 rounded-md bg-atencao-fundo px-3 py-2 text-sm text-atencao">
      {inativo ? 'A sessão foi encerrada por inatividade, para proteger os dados do escritório. Entre de novo.' : 'Sua sessão expirou. Entre de novo.'}
    </p>
  );
}

/** Primeiro acesso, convite e contas de demonstração (enquanto estiverem ligadas). */
async function Acessos() {
  const s = await apiPublica.situacao().catch(() => null);
  return (
    <>
      <div className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm">
        <Link href="/convite" className="text-destaque hover:underline">Recebi um convite</Link>
        {s?.podeCriarEscritorio && <Link href="/comecar" className="text-destaque hover:underline">Primeiro acesso: criar o escritório</Link>}
      </div>
      {s?.demonstracaoAtiva && (
        <div className="mt-4 rounded-lg border border-borda bg-superficie p-3">
          <p className="mb-2 px-2 text-xs text-texto-suave">
            Escritório de demonstração. Clique numa pessoa para preencher (senha <span className="font-mono">sciadv123</span>):
          </p>
          <ContasDemo contas={CONTAS_DEMO} />
        </div>
      )}
    </>
  );
}
