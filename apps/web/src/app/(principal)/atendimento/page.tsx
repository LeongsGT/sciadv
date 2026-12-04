import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { origemNavegador } from "@/app/acoes/_apoio";
import { Carregando } from "@/components/estado";
import { api } from "@/lib/api";
import { Avisos, Datas, Mensagens, PaginaAgenda, PreCadastros, Satisfacao } from "./_abas";

export const metadata: Metadata = { title: "Atendimento" };

const ABAS = [
  { id: "mensagens", rotulo: "Mensagens" },
  { id: "avisos", rotulo: "Avisos de andamento" },
  { id: "precadastros", rotulo: "Pré-cadastros" },
  { id: "datas", rotulo: "Aniversários" },
  { id: "satisfacao", rotulo: "Satisfação" },
  { id: "pagina", rotulo: "Página e agenda" },
] as const;

/** Relacionamento com o cliente (backlog 181 a 188): o que chegou, o que avisar e como o cliente chega. */
export default function Atendimento({ searchParams }: PageProps<"/atendimento">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Atendimento</h1>
        <p className="text-sm text-texto-suave">Mensagens dos clientes, avisos de andamento para aprovar, pré-cadastros, datas e satisfação.</p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/atendimento">["searchParams"] }) {
  const sp = await searchParams;
  const aba = ABAS.some((a) => a.id === sp.aba) ? (sp.aba as (typeof ABAS)[number]["id"]) : "mensagens";
  const status = typeof sp.status === "string" && ["rascunho", "enviado", "descartado"].includes(sp.status) ? sp.status : "rascunho";
  const abrir = typeof sp.abrir === "string" && /^[0-9a-f-]{36}$/.test(sp.abrir) ? sp.abrir : undefined;
  const [eu, origem] = await Promise.all([api.eu().catch(() => null), origemNavegador()]);
  return (
    <>
      <nav className="flex flex-wrap gap-1 border-b border-borda" aria-label="Seções do atendimento">
        {ABAS.map((a) => (
          <Link key={a.id} href={`/atendimento?aba=${a.id}`} aria-current={aba === a.id ? "page" : undefined}
                className={`-mb-px border-b-2 px-3 py-2 text-sm ${aba === a.id ? "border-destaque font-medium" : "border-transparent text-texto-suave hover:text-texto"}`}>{a.rotulo}</Link>
        ))}
      </nav>
      <Suspense fallback={<Carregando />}>
        {aba === "avisos" ? <Avisos status={status} />
          : aba === "precadastros" ? <PreCadastros abrir={abrir} />
            : aba === "datas" ? <Datas />
              : aba === "satisfacao" ? <Satisfacao />
                : aba === "pagina" ? <PaginaAgenda socio={eu?.papel === "socio_admin"} origem={origem} />
                  : <Mensagens />}
      </Suspense>
    </>
  );
}
