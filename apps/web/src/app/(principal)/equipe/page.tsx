import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { origemNavegador } from "@/app/acoes/_apoio";
import { Carregando } from "@/components/estado";
import { api } from "@/lib/api";
import { PedidosAcesso } from "@/components/pedidos-acesso";
import { Ausencias, Filiais, Importar, Integracoes, Produtividade, Treinamento } from "./_abas";
import { Conhecimento, Desempenho, EscalaEPauta, Saida } from "./_gestao";
import { Chegada } from "./_onboarding";

export const metadata: Metadata = { title: "Equipe" };

/** Equipe e gestão (backlog 191 a 200). Ausências e treinamento valem para todos; o resto é da gestão. */
export default function Equipe({ searchParams }: PageProps<"/equipe">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Equipe</h1>
          <p className="text-sm text-texto-suave">Ausências, produtividade, desempenho, escala e o que o escritório já sabe fazer.</p>
        </div>
        <Link href="/apresentacao" className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Modo apresentação</Link>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/equipe">["searchParams"] }) {
  const sp = await searchParams;
  const [eu, origem] = await Promise.all([api.eu().catch(() => null), origemNavegador()]);
  const gestao = eu?.papel === "socio_admin" || eu?.papel === "coordenador";
  const socio = eu?.papel === "socio_admin";
  const abas = [
    { id: "ausencias", rotulo: "Ausências" },
    { id: "produtividade", rotulo: "Produtividade" },
    { id: "treinamento", rotulo: "Treinamento" },
    { id: "desempenho", rotulo: "Desempenho" },
    { id: "conhecimento", rotulo: "Como fazemos" },
    ...(gestao ? [{ id: "chegada", rotulo: "Chegada" }, { id: "escala", rotulo: "Escala e pauta" }, { id: "saida", rotulo: "Saída" }] : []),
    ...(socio ? [{ id: "integracoes", rotulo: "Integrações" }, { id: "filiais", rotulo: "Filiais" }] : []),
    ...(gestao ? [{ id: "importar", rotulo: "Importar de outro sistema" }] : []),
  ];
  const aba = abas.some((a) => a.id === sp.aba) ? String(sp.aba) : "ausencias";
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
  const abrir = um(sp.abrir);
  const pessoas = socio ? await api.equipe().catch(() => []) : [];
  return (
    <>
      <PedidosAcesso equipe={pessoas} />
      <nav className="flex flex-wrap gap-1 border-b border-borda" aria-label="Seções da equipe">
        {abas.map((a) => (
          <Link key={a.id} href={`/equipe?aba=${a.id}`} aria-current={aba === a.id ? "page" : undefined}
                className={`-mb-px border-b-2 px-3 py-2 text-sm ${aba === a.id ? "border-destaque font-medium" : "border-transparent text-texto-suave hover:text-texto"}`}>{a.rotulo}</Link>
        ))}
      </nav>
      <Suspense fallback={<Carregando />}>
        {aba === "desempenho" ? <Desempenho gestao={gestao} />
          : aba === "conhecimento" ? <Conhecimento busca={um(sp.busca)} />
            : aba === "escala" ? <EscalaEPauta />
              : aba === "saida" ? <Saida pessoaId={um(sp.pessoa)} />
                : aba === "produtividade" ? <Produtividade de={um(sp.de)} ate={um(sp.ate)} />
          : aba === "treinamento" ? <Treinamento gestao={gestao} eu={eu?.id ?? ""} />
          : aba === "chegada" ? <Chegada pessoaId={um(sp.pessoa)} eu={eu?.id ?? ""} />
            : aba === "integracoes" ? <Integracoes origem={origem} />
              : aba === "filiais" ? <Filiais />
                : aba === "importar" ? <Importar />
                  : <Ausencias gestao={gestao} eu={eu?.id ?? ""} abrir={abrir && /^[0-9a-f-]{36}$/.test(abrir) ? abrir : undefined} />}
      </Suspense>
    </>
  );
}
