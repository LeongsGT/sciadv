import type { Metadata } from "next";
import { Suspense } from "react";
import { CodigoForm } from "./form";

export const metadata: Metadata = { title: "Código de verificação" };

export default function CodigoExterno({ searchParams }: PageProps<"/entrar/externo/codigo">) {
  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <h1 className="mb-6 text-center text-xl font-semibold tracking-tight">Confirme que é você</h1>
        <div className="rounded-lg border border-borda bg-superficie p-5">
          <Suspense>
            <Formulario searchParams={searchParams} />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

async function Formulario({ searchParams }: { searchParams: PageProps<"/entrar/externo/codigo">["searchParams"] }) {
  const q = await searchParams;
  return <CodigoForm codigo={q.codigo !== "0"} chave={q.chave === "1"} />;
}
