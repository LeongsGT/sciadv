import type { Metadata } from "next";
import { Suspense } from "react";
import { consultarDenuncia, enviarDenuncia } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { apiPublica, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";

// Canal de denúncia (backlog 398): página aberta, sem login. Quem denuncia pode ser anônimo e
// acompanha depois pelo protocolo — é o único jeito de dar retorno sem pedir identificação.
export const metadata: Metadata = { title: "Canal de denúncia", robots: { index: false, follow: false } };

const CATEGORIAS = [
  ["assedio", "Assédio"], ["fraude", "Fraude"], ["corrupcao", "Corrupção"], ["discriminacao", "Discriminação"],
  ["seguranca", "Segurança do trabalho"], ["ambiental", "Ambiental"], ["outro", "Outro"],
] as const;

export default function PaginaDenuncia({ params }: PageProps<"/denuncia/[token]">) {
  return (
    <main className="min-h-screen bg-fundo px-4 py-10 text-texto">
      <div className="mx-auto flex max-w-2xl flex-col gap-5">
        <Suspense fallback={<p className="text-center text-sm text-texto-suave">Abrindo…</p>}>
          <Conteudo params={params} />
        </Suspense>
      </div>
    </main>
  );
}

async function Conteudo({ params }: { params: PageProps<"/denuncia/[token]">["params"] }) {
  const { token } = await params;
  let d: { nome: string; aceitaAnonima: boolean; texto: string | null; escritorio: string };
  try {
    d = await apiPublica.canalDenuncia(token);
  } catch (erro) {
    return (
      <p className="mt-20 rounded-lg border border-borda bg-superficie p-6 text-center">
        {erro instanceof ErroApi ? erro.message : "Este canal não está disponível."}
      </p>
    );
  }
  return (
    <>
      <header>
        <p className="text-sm text-texto-suave">{d.escritorio}</p>
        <h1 className="text-2xl font-semibold tracking-tight">{d.nome}</h1>
        {d.texto && <p className="mt-2 text-sm whitespace-pre-wrap">{d.texto}</p>}
      </header>

      <section className="rounded-lg border border-borda bg-superficie p-4">
        <h2 className="text-sm font-semibold">Relatar</h2>
        <p className="mt-1 text-xs text-texto-suave">
          {d.aceitaAnonima
            ? "Você pode relatar sem se identificar. Em qualquer caso, você recebe um protocolo para acompanhar a apuração."
            : "Este canal pede identificação. Você recebe um protocolo para acompanhar a apuração."}
        </p>
        <div className="mt-3">
          <FormAcao acao={enviarDenuncia} rotulo="Enviar relato" pendente="Enviando…" limparAoSalvar>
            <input type="hidden" name="token" value={token} />
            {d.aceitaAnonima
              ? (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="anonima" value="sim" defaultChecked />
                  Quero relatar sem me identificar
                </label>
              )
              : <input type="hidden" name="anonima" value="nao" />}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="nome" className={rotuloCampo}>Nome (se quiser se identificar)</label>
                <input id="nome" name="nome" className={campo} maxLength={160} />
              </div>
              <div>
                <label htmlFor="contato" className={rotuloCampo}>Como falar com você</label>
                <input id="contato" name="contato" className={campo} maxLength={200} placeholder="e-mail ou telefone" />
              </div>
            </div>
            <div>
              <label htmlFor="categoria" className={rotuloCampo}>Do que se trata</label>
              <select id="categoria" name="categoria" className={campo} defaultValue="outro">
                {CATEGORIAS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="relato" className={rotuloCampo}>O que aconteceu *</label>
              <textarea
                id="relato" name="relato" rows={7} required minLength={20} maxLength={20_000} className={campo}
                placeholder="Conte o que aconteceu, quando, onde e quem estava envolvido. Quanto mais detalhe, melhor a apuração."
              />
              <p className="mt-1 text-xs text-texto-suave">Pelo menos 20 caracteres.</p>
            </div>
          </FormAcao>
        </div>
      </section>

      <section className="rounded-lg border border-borda bg-superficie p-4">
        <h2 className="text-sm font-semibold">Acompanhar um relato</h2>
        <p className="mt-1 text-xs text-texto-suave">Use o protocolo que você recebeu. Não é preciso se identificar.</p>
        <div className="mt-3">
          <FormAcao acao={consultarDenuncia} rotulo="Consultar" variante="secundario" pendente="Consultando…">
            <input type="hidden" name="token" value={token} />
            <div>
              <label htmlFor="protocolo" className={rotuloCampo}>Protocolo *</label>
              <input id="protocolo" name="protocolo" className={`${campo} font-mono`} required maxLength={20} />
            </div>
          </FormAcao>
        </div>
      </section>

      <p className="text-center text-xs text-texto-suave">
        O relato é lido apenas por quem apura. O escritório não tem como saber quem enviou um relato anônimo.
      </p>
    </>
  );
}
