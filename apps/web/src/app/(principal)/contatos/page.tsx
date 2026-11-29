import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CATEGORIAS_CONTATO, FormContato } from "@/components/contatos";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { campo } from "@/components/formularios";
import { api, ErroApi, type ContatoResumo } from "@/lib/api";
import { telefoneBr } from "@/lib/formato";

export const metadata: Metadata = { title: "Contatos" };

export default function Contatos({ searchParams }: PageProps<"/contatos">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <Link href="/clientes" className="text-sm text-destaque hover:underline">← Clientes</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Contatos</h1>
        <p className="text-sm text-texto-suave">Partes contrárias, advogados da outra parte, peritos, testemunhas e correspondentes, cadastrados uma vez e usados em vários processos.</p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Lista searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Lista({ searchParams }: { searchParams: PageProps<"/contatos">["searchParams"] }) {
  const sp = await searchParams;
  const busca = typeof sp.busca === "string" ? sp.busca : undefined;
  const categoria = typeof sp.categoria === "string" ? sp.categoria : undefined;
  let contatos: ContatoResumo[];
  try {
    contatos = await api.contatos(busca, categoria);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <form className="flex flex-wrap gap-2">
        <input name="busca" defaultValue={busca} placeholder="Nome, CPF/CNPJ ou OAB" aria-label="Buscar contato" className={`${campo} max-w-sm`} />
        <select name="categoria" defaultValue={categoria ?? ""} aria-label="Tipo de contato" className={`${campo} max-w-xs`}>
          <option value="">Todos</option>
          {Object.entries(CATEGORIAS_CONTATO).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
        </select>
        <button className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Filtrar</button>
      </form>
      <Secao titulo="Contatos" contagem={contatos.length}>
        {contatos.length === 0 ? <p className="px-4 py-4 text-sm text-texto-suave">Nenhum contato. Cadastre abaixo ou direto na ficha do processo (Partes e Envolvidos).</p> : (
          <ul className="divide-y divide-borda">
            {contatos.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                <div className="min-w-0">
                  <Link href={`/contatos/${c.id}`} className="font-medium hover:underline">{c.nome}</Link>
                  <p className="text-xs text-texto-suave">
                    {[c.categorias.map((x) => CATEGORIAS_CONTATO[x] ?? x).join(", "), c.oab ? `OAB ${c.oab}` : null, c.telefone ? telefoneBr(c.telefone) : null, c.email].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <span className="text-xs text-texto-suave">{c.processos} processo(s)</span>
              </li>
            ))}
          </ul>
        )}
        <details className="border-t border-borda px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium text-destaque">+ Novo contato</summary>
          <div className="mt-3"><FormContato /></div>
        </details>
      </Secao>
    </>
  );
}
