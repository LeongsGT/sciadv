import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CATEGORIAS_CONTATO, FormContato } from "@/components/contatos";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { AvisoConflito } from "@/components/processo-extras";
import { api, ErroApi, type ContatoFicha } from "@/lib/api";
import { documentoBr, statusProcesso } from "@/lib/formato";

export const metadata: Metadata = { title: "Contato" };

export default function Contato({ params }: PageProps<"/contatos/[id]">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ params }: { params: PageProps<"/contatos/[id]">["params"] }) {
  const { id } = await params;
  let c: ContatoFicha;
  try {
    c = await api.contato(id);
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 404) notFound();
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  if (c.eh_cliente) {
    return <p className="text-sm">Esta pessoa é cliente. <Link href={`/clientes/${c.id}`} className="text-destaque underline">Abrir a ficha do cliente</Link>.</p>;
  }
  return (
    <>
      <div>
        <Link href="/contatos" className="text-sm text-destaque hover:underline">← Contatos</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{c.nome}</h1>
        <p className="text-sm text-texto-suave">
          {[c.categorias.map((x) => CATEGORIAS_CONTATO[x] ?? x).join(", "), c.documento ? documentoBr(c.documento) : null, c.oab ? `OAB ${c.oab}` : null].filter(Boolean).join(" · ")}
        </p>
      </div>
      <AvisoConflito itens={c.conflito.clientes.map((x) => ({
        chave: x.id,
        texto: <>Parece ser também cliente do escritório: <Link href={`/clientes/${x.id}`} className="underline">{x.nome}</Link>{x.ativo ? "" : " (inativo)"}.</>,
      }))} />
      <Secao titulo="Processos" contagem={c.processos.length}>
        {c.processos.length === 0 ? <p className="px-4 py-3 text-sm text-texto-suave">Ainda não ligado a nenhum processo.</p> : (
          <ul className="divide-y divide-borda">
            {c.processos.map((p) => (
              <li key={`${p.id}${p.papel}`} className="px-4 py-2.5 text-sm">
                <Link href={`/processos/${p.id}`} className="font-mono text-destaque hover:underline">{p.numero_cnj}</Link>
                <span className="text-xs text-texto-suave"> · {p.papel} · {p.clientes ? `cliente: ${p.clientes}` : "sem cliente"} · {statusProcesso(p.status)}</span>
              </li>
            ))}
          </ul>
        )}
      </Secao>
      <Secao titulo="Cadastro">
        <div className="px-4 py-3"><FormContato c={c} /></div>
      </Secao>
    </>
  );
}
