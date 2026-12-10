import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { escreverConversa } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi, type ConversaEquipe, type FioConversa } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, hora } from "@/lib/formato";

export const metadata: Metadata = { title: "Conversas" };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const quando = (i: string) => `${dataBr(dataLocal(i))} ${hora(i)}`;

/**
 * Conversa interna da equipe (backlog 349): as conversas de cada processo e tarefa em que a pessoa
 * está, o que ainda não leu e a resposta a uma mensagem específica. O histórico fica no processo.
 */
export default function PaginaConversas({ searchParams }: PageProps<"/conversas">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Conversas</h1>
        <p className="text-sm text-texto-suave">
          As conversas dos processos e tarefas em que você escreveu, foi citado ou é responsável. Cite um colega com @Nome.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/conversas">["searchParams"] }) {
  const sp = await searchParams;
  const tipo = um(sp.tipo);
  const id = um(sp.id);
  let fio: FioConversa | null = null;
  if (tipo && id) {
    try {
      // Abrir o fio marca as mensagens como lidas; por isso vem antes da lista.
      fio = await api.fioConversa(tipo, id);
    } catch (e) {
      if (e instanceof ErroApi && e.status === 404) notFound();
      if (e instanceof ErroApi) return <ErroCarga mensagem={e.message} />;
      throw e;
    }
  }
  let lista: ConversaEquipe[];
  try {
    lista = await api.conversas();
  } catch (e) {
    if (e instanceof ErroApi) return <ErroCarga mensagem={e.message} />;
    throw e;
  }
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <Secao titulo="Suas conversas" contagem={lista.length}>
        {lista.length === 0 ? <Vazio texto="Nenhuma conversa ainda. Escreva na aba de notas de um processo ou nos comentários de uma tarefa." /> : (
          <ul className="divide-y divide-borda">
            {lista.map((c) => {
              const ativa = fio?.tipo === c.tipo && fio.id === c.id;
              return (
                <li key={`${c.tipo}-${c.id}`} className={ativa ? "bg-fundo" : ""}>
                  <Link href={`/conversas?${new URLSearchParams({ tipo: c.tipo, id: c.id })}`} className="flex flex-col gap-0.5 px-4 py-2.5 hover:bg-fundo" aria-current={ativa ? "page" : undefined}>
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={`truncate text-sm ${c.nao_lidas ? "font-semibold" : ""}`}>
                        {c.tipo === "processo" ? "Processo " : "Tarefa: "}{c.titulo}
                      </span>
                      {c.nao_lidas > 0 && (
                        <span className={`shrink-0 rounded-full px-1.5 text-[11px] font-semibold text-superficie ${c.mencoes_nao_lidas ? "bg-critico" : "bg-destaque"}`}>
                          {c.nao_lidas} não lida{c.nao_lidas > 1 ? "s" : ""}{c.mencoes_nao_lidas ? " · citou você" : ""}
                        </span>
                      )}
                    </span>
                    <span className="truncate text-xs text-texto-suave">{c.ultimo_autor}: {c.ultima}</span>
                    <span className="text-[11px] text-texto-suave">{quando(c.ultima_em)}{c.processo ? ` · processo ${c.processo}` : ""}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Secao>
      {fio ? <Fio fio={fio} responder={um(sp.responder)} /> : (
        <Secao titulo="Conversa"><Vazio texto="Escolha uma conversa à esquerda." /></Secao>
      )}
    </div>
  );
}

function Fio({ fio, responder }: { fio: FioConversa; responder: string }) {
  const respondida = fio.mensagens.find((m) => m.id === responder) ?? null;
  const base = new URLSearchParams({ tipo: fio.tipo, id: fio.id });
  const link = fio.tipo === "processo" ? `/processos/${fio.id}` : "/tarefas";
  return (
    <Secao titulo={`${fio.tipo === "processo" ? "Processo" : "Tarefa"}: ${fio.titulo}`} contagem={fio.mensagens.length}>
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-xs"><Link href={link} className="text-destaque hover:underline">{fio.tipo === "processo" ? "Abrir o processo" : "Ir para as tarefas"}</Link></p>
        <ol className="flex flex-col gap-2">
          {fio.mensagens.map((m) => (
            <li key={m.id} id={`m-${m.id}`} className={`rounded-md border px-3 py-2 ${m.nova ? "border-destaque" : "border-borda"} ${m.minha ? "bg-fundo" : ""}`}>
              <p className="text-xs text-texto-suave">
                <span className="font-medium text-texto">{m.autor}</span> · {quando(m.criado_em)}
                {m.nova && <span className="ml-1 font-semibold text-destaque">· nova</span>}
                {m.me_citou && <span className="ml-1 text-critico">· citou você</span>}
              </p>
              {m.respondendo_a && (
                <p className="mt-1 border-l-2 border-borda pl-2 text-xs text-texto-suave">
                  <a href={`#m-${m.respondendo_a}`} className="hover:underline">Respondendo a {m.respondendo_a_autor ?? "mensagem apagada"}</a>
                  {m.respondendo_a_trecho ? `: “${m.respondendo_a_trecho}”` : ""}
                </p>
              )}
              <p className="mt-1 whitespace-pre-wrap">{m.corpo}</p>
              <p className="mt-1 flex flex-wrap justify-between gap-2 text-[11px] text-texto-suave">
                <span>{m.lida_por.length ? `Lida por ${m.lida_por.join(", ")}` : m.minha ? "Ninguém leu ainda" : ""}</span>
                <Link href={`/conversas?${base}&${new URLSearchParams({ responder: m.id })}#escrever`} className="text-destaque hover:underline">Responder</Link>
              </p>
            </li>
          ))}
        </ol>
        <FormAcao acao={escreverConversa} rotulo="Enviar" pendente="Enviando…" limparAoSalvar className="flex flex-col gap-2">
          <input type="hidden" name="tipo" value={fio.tipo} />
          <input type="hidden" name="id" value={fio.id} />
          {respondida && <input type="hidden" name="respondendoA" value={respondida.id} />}
          <label className={rotuloCampo} htmlFor="escrever">
            {respondida ? `Respondendo a ${respondida.autor}: “${respondida.corpo.slice(0, 80)}${respondida.corpo.length > 80 ? "…" : ""}”` : "Nova mensagem"}
          </label>
          <textarea id="escrever" name="corpo" required maxLength={5000} rows={3} className={campo} placeholder="Escreva… use @Nome para citar um colega" />
          {respondida && <Link href={`/conversas?${base}`} className="text-xs text-destaque hover:underline">Não responder a essa mensagem</Link>}
        </FormAcao>
      </div>
    </Secao>
  );
}
