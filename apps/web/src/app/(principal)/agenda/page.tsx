import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";
import { Calendario } from "@/components/calendario";
import { Carregando, ErroCarga } from "@/components/estado";
import { api, ErroApi, type Agenda, type ProcessoResumo, type Usuario } from "@/lib/api";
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

  let agenda: Agenda, usuarios: Usuario[], processos: ProcessoResumo[];
  try {
    [agenda, usuarios, processos] = await Promise.all([api.agenda(de, escopo, ate), api.usuarios(), api.processos()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const eu = usuarios.find((u) => u.eu);

  return (
    <Calendario visao={visao} ancora={ancora} hoje={hoje} escopo={escopo} agenda={agenda}
                usuarios={usuarios} processos={processos} euId={eu?.id ?? ""} />
  );
}
