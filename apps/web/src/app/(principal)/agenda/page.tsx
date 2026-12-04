import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import Link from "next/link";
import { Suspense } from "react";
import { Calendario } from "@/components/calendario";
import { Carregando, ErroCarga } from "@/components/estado";
import { api, ErroApi, type Agenda, type ProcessoResumo, type Sala, type Usuario } from "@/lib/api";
import { COOKIE_VISAO, ehData, ehVisao, periodo } from "@/lib/calendario";
import { hojeLocal } from "@/lib/formato";

export const metadata: Metadata = { title: "Agenda" };

export default function PaginaAgenda({ searchParams }: PageProps<"/agenda">) {
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <Suspense fallback={<Carregando texto="Abrindo a agenda…" />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/agenda">["searchParams"] }) {
  const sp = await searchParams;
  await connection(); // "hoje" é do momento da requisição, não do build
  const hoje = hojeLocal();
  const lembrada = (await cookies()).get(COOKIE_VISAO)?.value;
  const visao = ehVisao(sp.v) ? sp.v : ehVisao(lembrada) ? lembrada : "mes";
  const ancora = ehData(sp.d) ? sp.d : hoje;
  const escopo = sp.escopo === "minha" ? "minha" : "todos";
  const { de, ate } = periodo(visao, ancora);

  let agenda: Agenda, usuarios: Usuario[], processos: ProcessoResumo[], salas: Sala[];
  try {
    [agenda, usuarios, processos, salas] = await Promise.all([api.agenda(de, escopo, ate), api.usuarios(), api.processos(), api.salas()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const eu = usuarios.find((u) => u.eu);
  // Vindo de "Achar horário livre": abre o novo compromisso já com data, horário e pessoas.
  const faixa = typeof sp.novo === "string" ? /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(sp.novo) : null;
  const novoInicial = faixa && ehData(sp.d) ? {
    data: sp.d, inicio: faixa[1]!, fim: faixa[2]!,
    participantes: (typeof sp.p === "string" ? sp.p.split(",") : []).filter((id) => usuarios.some((u) => u.id === id)),
  } : undefined;

  return (
    <>
      <p className="flex justify-end text-sm print:hidden">
        <Link href={`/imprimir/pauta?inicio=${ancora}${eu ? `&pessoa=${eu.id}` : ""}`} className="text-destaque underline">Pauta da semana para imprimir</Link>
      </p>
      <Calendario visao={visao} ancora={ancora} hoje={hoje} escopo={escopo} agenda={agenda}
                  usuarios={usuarios} processos={processos} euId={eu?.id ?? ""} salas={salas} novoInicial={novoInicial} />
    </>
  );
}
