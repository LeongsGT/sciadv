import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { api, ErroApi } from "@/lib/api";
import { hojeLocal } from "@/lib/formato";

export const metadata: Metadata = { title: "Audiências" };

export default function Audiencias() {
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">Audiências de hoje e amanhã</h1>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

/** Entrada do modo audiência (backlog 294): as audiências e perícias minhas, de hoje e amanhã. */
async function Conteudo() {
  await connection(); // "hoje" é da hora do pedido, não do build
  const hoje = hojeLocal();
  let agenda;
  try {
    const amanha = new Date(Date.parse(`${hoje}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    agenda = await api.agenda(hoje, "minha", amanha);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const lista = agenda.eventos.filter((e) => e.tipo === "audiencia" || e.tipo === "pericia");
  if (!lista.length) return <Vazio texto="Nenhuma audiência sua hoje nem amanhã." />;
  return (
    <ul className="flex flex-col gap-3">
      {lista.map((e) => (
        <li key={e.id}>
          <Link href={`/audiencia/${e.id}`} className="block rounded-lg border border-borda bg-superficie px-4 py-3 hover:bg-fundo">
            <p className="text-lg font-semibold">{e.hora_inicio} · {e.data === hoje ? "hoje" : "amanhã"}</p>
            <p className="font-medium">{e.titulo}</p>
            <p className="text-sm text-texto-suave">{[e.numero_cnj, e.modalidade === "virtual" ? "virtual" : e.endereco].filter(Boolean).join(" · ")}</p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
