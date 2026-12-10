"use client";

import Link from "next/link";
import { useState } from "react";
import { criarAnotacaoLeituraAcao, excluirAnotacaoLeituraAcao } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import type { AnotacaoLeitura } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, hora } from "@/lib/formato";

/**
 * Modo de leitura em tela cheia para peça ou documento longo (backlog 456):
 * sem menu lateral, com ajuste de tamanho da fonte e painel de anotações pessoais.
 */
export function LeitorTelaCheia({
  tipo,
  alvoId,
  titulo,
  subtitulo,
  voltarHref,
  arquivoUrl,
  ehPdf,
  texto,
  anotacoes,
}: {
  tipo: "documento" | "peca";
  alvoId: string;
  titulo: string;
  subtitulo: string;
  voltarHref: string;
  arquivoUrl?: string;
  ehPdf?: boolean;
  texto: string | null;
  anotacoes: AnotacaoLeitura[];
}) {
  const [tamanhoFonte, setTamanhoFonte] = useState(17);
  const [mostrarNotas, setMostrarNotas] = useState(true);
  const [trechoSelecionado, setTrechoSelecionado] = useState("");

  function capturarSelecao() {
    const sel = window.getSelection?.()?.toString().trim() ?? "";
    if (sel.length >= 3 && sel.length <= 500) {
      setTrechoSelecionado(sel);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-fundo text-texto">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-borda bg-superficie px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <Link href={voltarHref} className="shrink-0 rounded-md border border-borda px-2.5 py-1 text-sm hover:bg-fundo">
            ← Voltar
          </Link>
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold">{titulo}</h1>
            <p className="truncate text-xs text-texto-suave">{subtitulo}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {!ehPdf && (
            <div className="flex items-center overflow-hidden rounded-md border border-borda">
              <button
                type="button"
                onClick={() => setTamanhoFonte((t) => Math.max(13, t - 2))}
                aria-label="Diminuir tamanho da letra"
                className="px-2.5 py-1 hover:bg-fundo"
              >
                A-
              </button>
              <button
                type="button"
                onClick={() => setTamanhoFonte((t) => Math.min(26, t + 2))}
                aria-label="Aumentar tamanho da letra"
                className="border-l border-borda px-2.5 py-1 hover:bg-fundo"
              >
                A+
              </button>
            </div>
          )}
          {arquivoUrl && (
            <a href={arquivoUrl} target="_blank" rel="noreferrer" className="rounded-md border border-borda px-2.5 py-1 hover:bg-fundo">
              Abrir original
            </a>
          )}
          <button
            type="button"
            onClick={() => setMostrarNotas((v) => !v)}
            aria-expanded={mostrarNotas}
            className="rounded-md bg-destaque px-3 py-1 font-medium text-superficie"
          >
            {mostrarNotas ? `Ocultar anotações (${anotacoes.length})` : `Anotações (${anotacoes.length})`}
          </button>
        </div>
      </header>

      <div className={`mx-auto grid w-full flex-1 gap-6 px-4 py-6 ${mostrarNotas ? "max-w-7xl lg:grid-cols-[1fr_22rem]" : "max-w-4xl"}`}>
        <main onMouseUp={capturarSelecao} className="min-w-0 rounded-lg border border-borda bg-superficie p-6 sm:p-10">
          {ehPdf && arquivoUrl ? (
            <iframe
              src={arquivoUrl}
              title={titulo}
              className="h-[80vh] w-full rounded border border-borda"
            />
          ) : texto && texto.trim().length > 0 ? (
            <article
              className="mx-auto max-w-prose whitespace-pre-wrap font-serif leading-relaxed"
              style={{ fontSize: `${tamanhoFonte}px` }}
            >
              {texto}
            </article>
          ) : (
            <div className="py-12 text-center text-sm text-texto-suave">
              <p>Este documento ainda não tem texto extraído para leitura direta.</p>
              {arquivoUrl && (
                <p className="mt-2">
                  <a href={arquivoUrl} target="_blank" rel="noreferrer" className="text-destaque underline">
                    Abrir o arquivo original em outra aba
                  </a>
                </p>
              )}
            </div>
          )}
        </main>

        {mostrarNotas && (
          <aside aria-label="Anotações de leitura" className="flex flex-col gap-4">
            <section className="rounded-lg border border-borda bg-superficie p-4">
              <h2 className="text-sm font-semibold">Nova anotação</h2>
              <p className="mt-0.5 text-xs text-texto-suave">Selecione um trecho do texto ou escreva sua observação. Só você vê suas anotações.</p>
              <FormAcao acao={criarAnotacaoLeituraAcao} rotulo="Salvar anotação" pendente="Salvando…" limparAoSalvar className="mt-3 flex flex-col gap-2">
                <input type="hidden" name="tipo" value={tipo} />
                <input type="hidden" name="alvoId" value={alvoId} />
                <div>
                  <label htmlFor="nota-trecho" className={rotuloCampo}>Trecho citado (opcional)</label>
                  <input
                    id="nota-trecho"
                    name="trecho"
                    maxLength={500}
                    value={trechoSelecionado}
                    onChange={(e) => setTrechoSelecionado(e.target.value)}
                    placeholder="Ex.: Cláusula 4ª ou trecho selecionado"
                    className={campo}
                  />
                </div>
                <div>
                  <label htmlFor="nota-texto" className={rotuloCampo}>Anotação *</label>
                  <textarea
                    id="nota-texto"
                    name="nota"
                    required
                    rows={3}
                    maxLength={4000}
                    placeholder="Escreva sua observação, dúvida ou ponto para impugnar…"
                    className={campo}
                  />
                </div>
              </FormAcao>
            </section>

            <section className="rounded-lg border border-borda bg-superficie p-4">
              <h2 className="text-sm font-semibold">Suas anotações ({anotacoes.length})</h2>
              {anotacoes.length === 0 ? (
                <p className="mt-2 text-xs text-texto-suave">Nenhuma anotação ainda.</p>
              ) : (
                <ul className="mt-3 divide-y divide-borda">
                  {anotacoes.map((a) => (
                    <li key={a.id} className="py-2.5 text-sm first:pt-0 last:pb-0">
                      {a.trecho && (
                        <blockquote className="mb-1 border-l-2 border-destaque pl-2 text-xs italic text-texto-suave">
                          “{a.trecho}”
                        </blockquote>
                      )}
                      <p className="whitespace-pre-wrap">{a.nota}</p>
                      <div className="mt-1.5 flex items-center justify-between text-xs text-texto-suave">
                        <span>{dataBr(dataLocal(a.criado_em))} {hora(a.criado_em)}</span>
                        <FormAcao acao={excluirAnotacaoLeituraAcao} rotulo="Excluir" variante="secundario" className="flex [&_button]:border-0 [&_button]:px-1.5 [&_button]:py-0.5 [&_button]:text-xs">
                          <input type="hidden" name="id" value={a.id} />
                        </FormAcao>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </aside>
        )}
      </div>
    </div>
  );
}
