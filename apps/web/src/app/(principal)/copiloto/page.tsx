import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { marcarCopiloto, perguntarCopiloto, textoDaIa } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi, type FonteCopiloto } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";

export const metadata: Metadata = { title: "Copiloto" };

// Copiloto do escritório (backlog 321 e 325) e as ajudas de texto da IA (330, 334, 335 e 337).

const CAMINHO: Record<string, (id: string) => string> = {
  processo: (id) => `/processos/${id}`,
  prazo: () => "/prazos",
  tarefa: () => "/tarefas",
  cliente: (id) => `/clientes/${id}`,
  intimacao: (id) => `/intimacoes/${id}`,
  evento: () => "/agenda",
  lancamento: () => "/financeiro",
  conversa: (id) => `/atendimento?aba=caixa&conversa=${id}`,
};

function Fontes({ fontes }: { fontes: FonteCopiloto[] }) {
  if (!fontes.length) return null;
  return (
    <div className="mt-2">
      <p className="text-xs text-texto-suave">De onde veio a resposta (clique para conferir):</p>
      <ul className="mt-1 flex flex-wrap gap-1.5">
        {fontes.map((f) => (
          <li key={`${f.tipo}-${f.id}`}>
            <Link href={CAMINHO[f.tipo]?.(f.id) ?? "/"} className="rounded border border-borda px-1.5 py-0.5 text-[11px] text-destaque hover:underline">
              {f.rotulo}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function Copiloto() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Copiloto</h1>
        <p className="text-sm text-texto-suave">
          Pergunte em português sobre o que está no SciAdv. A resposta sai dos dados do escritório, com os links para conferir, e só mostra
          o que você já veria pelas telas.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

async function Conteudo() {
  let d: Awaited<ReturnType<typeof api.consultasCopiloto>>;
  try {
    d = await api.consultasCopiloto();
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const historico = await api.historicoCopiloto().catch(() => ({ itens: [] }));
  return (
    <>
      {!d.ligado ? (
        <Secao titulo="Copiloto desligado">
          <p className="px-4 py-3 text-sm text-texto-suave">
            Um sócio liga o copiloto em <Link href="/configuracoes#ia" className="text-destaque underline">Configurações → Assistente de IA</Link>.
            Enquanto estiver desligado, nada é enviado à IA.
          </p>
        </Secao>
      ) : (
        <Secao titulo="Perguntar">
          <div className="flex flex-col gap-3 px-4 py-3">
            <FormAcao acao={perguntarCopiloto} rotulo="Perguntar" pendente="Pensando…">
              <label className={rotuloCampo} htmlFor="pergunta">Sua pergunta</label>
              <input id="pergunta" name="pergunta" required maxLength={1000} className={campo}
                     placeholder="Ex.: quais prazos vencem nesta semana?" />
            </FormAcao>
            <details>
              <summary className="cursor-pointer text-xs text-texto-suave">O que o copiloto sabe responder</summary>
              <ul className="mt-1 flex flex-col gap-0.5 text-xs text-texto-suave">
                {d.itens.map((i) => <li key={i.nome}>· {i.descricao}</li>)}
              </ul>
              <p className="mt-1 text-xs text-texto-suave">
                Fora disso ele diz que não sabe, em vez de inventar. Ele também não dá conselho jurídico nem decide nada.
              </p>
            </details>
          </div>
        </Secao>
      )}
      <Secao titulo="Suas perguntas" contagem={historico.itens.length}>
        {!historico.itens.length ? <Vazio texto="Nada ainda. O que você perguntar fica só com você: ninguém mais vê o seu histórico." /> : (
          <ul className="divide-y divide-borda">
            {historico.itens.map((p) => (
              <li key={p.id} className="px-4 py-3">
                <p className="text-sm font-medium">{p.pergunta}</p>
                <p className="mt-1 whitespace-pre-wrap text-sm">{p.resposta}</p>
                <Fontes fontes={p.fontes} />
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-texto-suave">
                  <span>{p.consulta ? `${p.linhas} linha(s) de "${p.consulta}"` : "sem consulta"}</span>
                  {p.util === null ? (
                    <>
                      <FormAcao acao={marcarCopiloto} rotulo="Serviu" variante="secundario" className="contents">
                        <input type="hidden" name="id" value={p.id} /><input type="hidden" name="util" value="sim" />
                      </FormAcao>
                      <FormAcao acao={marcarCopiloto} rotulo="Não serviu" variante="secundario" className="contents">
                        <input type="hidden" name="id" value={p.id} /><input type="hidden" name="util" value="nao" />
                      </FormAcao>
                    </>
                  ) : <span>{p.util ? "você marcou que serviu" : "você marcou que não serviu"}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Secao>
      <FerramentasDeTexto />
    </>
  );
}

/** 330, 334, 335 e 337: texto entra, texto sai — e quem decide o que fazer é a pessoa. */
function FerramentasDeTexto() {
  const ferramentas = [
    { qual: "simples", titulo: "Reescrever em linguagem simples", ajuda: "Cole o trecho da decisão ou o recado; a IA devolve sem juridiquês, para você revisar antes de mandar ao cliente." },
    { qual: "contraponto", titulo: "O que o adversário vai dizer", ajuda: "Cole a sua tese; a IA lista os argumentos que a enfraquecem, para você se antecipar." },
    { qual: "transcricao", titulo: "Resumir uma transcrição", ajuda: "Cole a transcrição da audiência ou do atendimento; a IA resume e lista o que fazer." },
    { qual: "calculo", titulo: "Conferir o cálculo da outra parte", ajuda: "Cole a planilha da outra parte (e a sua, se tiver); a IA aponta onde os números divergem." },
  ];
  return (
    <Secao titulo="Ferramentas de texto da IA">
      <div className="flex flex-col gap-3 px-4 py-3">
        {ferramentas.map((f) => (
          <details key={f.qual} className="rounded border border-borda px-3 py-2">
            <summary className="cursor-pointer text-sm font-medium text-destaque">{f.titulo}</summary>
            <p className="mt-1 text-xs text-texto-suave">{f.ajuda}</p>
            <FormAcao acao={textoDaIa} rotulo="Pedir à IA" pendente="Pensando…" className="mt-2 flex flex-col gap-2">
              <input type="hidden" name="qual" value={f.qual} />
              <label className="sr-only" htmlFor={`texto-${f.qual}`}>Texto</label>
              <textarea id={`texto-${f.qual}`} name="texto" rows={4} required maxLength={30000} className={campo} />
              {f.qual === "calculo" ? (
                <>
                  <label className={rotuloCampo} htmlFor="nosso">O nosso cálculo (se tiver)</label>
                  <textarea id="nosso" name="nosso" rows={3} maxLength={30000} className={campo} />
                </>
              ) : null}
            </FormAcao>
          </details>
        ))}
        <p className="text-xs text-texto-suave">
          A IA ajuda a escrever e a conferir; ela não assina, não protocola e não manda nada ao cliente sozinha.
          A lista inteira do que ela não faz está em Configurações → Assistente de IA.
        </p>
      </div>
    </Secao>
  );
}
