import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando } from "@/components/estado";
import { Digitalizar } from "@/components/digitalizar";
import { api } from "@/lib/api";

export const metadata: Metadata = { title: "Digitalizar" };

export default function PaginaDigitalizar({ searchParams }: PageProps<"/digitalizar">) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div>
        <Link href="/documentos" className="text-sm text-destaque hover:underline">← Documentos</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Digitalizar pelo celular</h1>
        <p className="text-sm text-texto-suave">Fotos das páginas viram um PDF guardado no processo (ou no cliente), com o texto reconhecido para a busca.</p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Formulario searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Formulario({ searchParams }: { searchParams: PageProps<"/digitalizar">["searchParams"] }) {
  const sp = await searchParams;
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
  const pessoaId = um(sp.pessoaId);
  const processos = pessoaId ? [] : await api.processos().catch(() => []);
  return (
    <Digitalizar processoId={um(sp.processoId)} pessoaId={pessoaId}
      processos={processos.map((p) => ({ id: p.id, rotulo: `${p.numero_cnj}${p.clientes ? ` · ${p.clientes}` : ""}` }))} />
  );
}
