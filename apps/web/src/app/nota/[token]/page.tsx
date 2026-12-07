import type { Metadata } from "next";
import { Suspense } from "react";
import { darNotaAtendimento } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { apiPublica, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";

// Nota do atendimento (backlog 315): uma pergunta de 1 a 5 logo depois da conversa, inclusive
// para quem não virou cliente. É diferente da pesquisa de satisfação do caso (/avaliar, item 185).
export const metadata: Metadata = { title: "Como foi o atendimento", robots: { index: false, follow: false } };

const CARINHAS = [
  { nota: 1, rotulo: "Muito ruim" },
  { nota: 2, rotulo: "Ruim" },
  { nota: 3, rotulo: "Mais ou menos" },
  { nota: 4, rotulo: "Bom" },
  { nota: 5, rotulo: "Muito bom" },
];

export default function PaginaNota({ params }: PageProps<"/nota/[token]">) {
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

async function Conteudo({ params }: { params: PageProps<"/nota/[token]">["params"] }) {
  const { token } = await params;
  let d: { escritorio: string; respondida: boolean };
  try {
    d = await apiPublica.notaAtendimento(token);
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
      <FormAcao acao={darNotaAtendimento} rotulo="Enviar" pendente="Enviando…" className="flex flex-col gap-4 rounded-lg border border-borda bg-superficie p-4">
        <input type="hidden" name="token" value={token} />
        <fieldset>
          <legend className="mb-2 text-sm">De 1 a 5, como foi o atendimento que você recebeu?</legend>
          <div className="grid grid-cols-5 gap-2">
            {CARINHAS.map((c) => (
              <label key={c.nota} className="flex cursor-pointer flex-col items-center gap-0.5 rounded-md border border-borda px-1 py-2 text-center text-sm has-[:checked]:border-destaque has-[:checked]:bg-destaque has-[:checked]:text-superficie">
                <input type="radio" name="nota" value={c.nota} required className="sr-only" />
                <span className="text-base font-semibold">{c.nota}</span>
                <span className="text-[11px] leading-tight">{c.rotulo}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label className={rotuloCampo} htmlFor="comentario">Quer contar o porquê? (opcional)</label>
          <textarea id="comentario" name="comentario" rows={3} maxLength={1000} className={campo} />
        </div>
      </FormAcao>
    </>
  );
}
