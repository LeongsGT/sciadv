import type { Metadata } from "next";
import { Suspense } from "react";
import { sairDoBoletim } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { apiPublica, ErroApi } from "@/lib/api";

// Saída do boletim pelo link do e-mail (backlog 290). A saída é um botão (POST), para os
// verificadores de link dos programas de e-mail não descadastrarem ninguém sozinhos.
export const metadata: Metadata = { title: "Boletim", robots: { index: false, follow: false } };

export default function SairDoBoletim({ params }: PageProps<"/boletim/sair/[token]">) {
  return (
    <main className="min-h-screen bg-fundo px-4 py-10 text-texto">
      <div className="mx-auto flex max-w-md flex-col gap-4">
        <Suspense fallback={<p className="text-center text-sm text-texto-suave">Abrindo…</p>}>
          <Conteudo params={params} />
        </Suspense>
      </div>
    </main>
  );
}

async function Conteudo({ params }: { params: PageProps<"/boletim/sair/[token]">["params"] }) {
  const { token } = await params;
  let d: { nome: string; escritorio: string; recebe: boolean };
  try {
    d = await apiPublica.boletim(token);
  } catch (erro) {
    return <p className="mt-20 rounded-lg border border-borda bg-superficie p-6 text-center">{erro instanceof ErroApi ? erro.message : "Não foi possível abrir."}</p>;
  }
  return (
    <section className="rounded-lg border border-borda bg-superficie p-6">
      <h1 className="text-xl font-semibold">Boletim de {d.escritorio}</h1>
      {d.recebe ? (
        <>
          <p className="mt-2 text-sm">{d.nome}, quer parar de receber o boletim por e-mail? Os avisos sobre os seus processos continuam.</p>
          <FormAcao acao={sairDoBoletim} rotulo="Não quero mais receber" variante="perigo" className="mt-4 flex flex-col gap-3">
            <input type="hidden" name="token" value={token} />
          </FormAcao>
        </>
      ) : (
        <p className="mt-2 text-sm">{d.nome}, você não recebe mais o boletim. Se mudar de ideia, ligue de novo no portal do cliente.</p>
      )}
    </section>
  );
}
