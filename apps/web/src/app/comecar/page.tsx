import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando } from "@/components/estado";
import { FormComecar } from "@/components/acesso";
import { RestaurarCopiaNova } from "@/components/restaurar-nova";
import { apiPublica } from "@/lib/api";

export const metadata: Metadata = { title: "Criar o escritório" };

export default function Comecar() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-destaque text-2xl font-bold text-superficie">S</div>
          <h1 className="text-xl font-semibold tracking-tight">Criar o escritório</h1>
          <p className="text-sm text-texto-suave">Primeiro acesso: cadastre o escritório e a sua conta. Depois, convide a equipe em Configurações.</p>
        </div>
        <div className="rounded-lg border border-borda bg-superficie p-5">
          <Suspense fallback={<Carregando />}>
            <Conteudo />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

async function Conteudo() {
  const s = await apiPublica.situacao().catch(() => null);
  if (s?.podeCriarEscritorio) {
    return (
      <div className="flex flex-col gap-5">
        <FormComecar demonstracaoAtiva={s.demonstracaoAtiva} />
        <details className="border-t border-borda pt-4 text-sm">
          <summary className="cursor-pointer font-medium text-destaque">Já uso o SciAdv: restaurar de uma cópia externa</summary>
          <div className="mt-3"><RestaurarCopiaNova /></div>
        </details>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p>O escritório já foi criado {s ? "neste servidor" : "(ou o serviço não respondeu)"}. Para entrar, peça um convite ao sócio administrador.</p>
      <Link href="/convite" className="text-destaque hover:underline">Recebi um convite</Link>
      <Link href="/entrar" className="text-texto-suave hover:underline">Voltar para a entrada</Link>
    </div>
  );
}
