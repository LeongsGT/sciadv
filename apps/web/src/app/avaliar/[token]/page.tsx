import type { Metadata } from "next";
import { Suspense } from "react";
import { avaliarAtendimento } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { apiPublica, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";

// Pesquisa de satisfação (backlog 185): uma pergunta, nota de 0 a 10, e um comentário opcional.
export const metadata: Metadata = { title: "Avaliação", robots: { index: false, follow: false } };

export default function PaginaAvaliacao({ params }: PageProps<"/avaliar/[token]">) {
  return (
    <main className="min-h-screen bg-fundo px-4 py-10 text-texto">
      <div className="mx-auto flex max-w-xl flex-col gap-5">
        <Suspense fallback={<p className="text-center text-sm text-texto-suave">Abrindo…</p>}>
          <Conteudo params={params} />
        </Suspense>
      </div>
    </main>
  );
}

async function Conteudo({ params }: { params: PageProps<"/avaliar/[token]">["params"] }) {
  const { token } = await params;
  let d: { escritorio: string; respondida: boolean };
  try {
    d = await apiPublica.avaliacao(token);
  } catch (erro) {
    return <p className="mt-20 rounded-lg border border-borda bg-superficie p-6 text-center">{erro instanceof ErroApi ? erro.message : "Não foi possível abrir."}</p>;
  }
  if (d.respondida) return <p className="mt-20 rounded-lg border border-borda bg-superficie p-6 text-center">Você já respondeu. Obrigado!</p>;
  return (
    <>
      <header>
        <p className="text-sm text-texto-suave">{d.escritorio}</p>
        <h1 className="text-2xl font-semibold tracking-tight">Como foi o nosso atendimento?</h1>
      </header>
      <FormAcao acao={avaliarAtendimento} rotulo="Enviar avaliação" pendente="Enviando…" className="flex flex-col gap-4 rounded-lg border border-borda bg-superficie p-4">
        <input type="hidden" name="token" value={token} />
        <fieldset>
          <legend className="mb-2 text-sm">De 0 a 10, quanto você recomendaria o escritório a um amigo ou familiar?</legend>
          <div className="grid grid-cols-6 gap-2 sm:grid-cols-11">
            {Array.from({ length: 11 }, (_, n) => (
              <label key={n} className="flex cursor-pointer flex-col items-center rounded-md border border-borda py-2 text-sm has-[:checked]:border-destaque has-[:checked]:bg-destaque has-[:checked]:text-superficie">
                <input type="radio" name="nota" value={n} required className="sr-only" />{n}
              </label>
            ))}
          </div>
          <p className="mt-1 flex justify-between text-xs text-texto-suave"><span>0 = nada provável</span><span>10 = com certeza</span></p>
        </fieldset>
        <div>
          <label className={rotuloCampo} htmlFor="comentario">Quer contar o porquê? (opcional)</label>
          <textarea id="comentario" name="comentario" rows={3} maxLength={2000} className={campo} />
        </div>
      </FormAcao>
    </>
  );
}
