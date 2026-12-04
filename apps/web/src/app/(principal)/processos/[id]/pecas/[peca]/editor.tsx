"use client";

import { useState, useTransition } from "react";
import { revisarPecaAgora, salvarPeca, usarDaBiblioteca } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import type { ItemBiblioteca, PontoPeca } from "@/lib/api";
import { botaoSecundario, campo, rotuloCampo } from "@/lib/estilos";

const TOM: Record<PontoPeca["situacao"], string> = { ok: "text-ok", atencao: "text-atencao", falta: "text-critico" };
const SITUACAO: Record<PontoPeca["situacao"], string> = { ok: "ok", atencao: "atenção", falta: "falta" };

/** Insere no ponto do cursor do campo da peça (ou no fim) e devolve o foco ao texto. */
function inserirNoTexto(trecho: string) {
  const t = document.getElementById("texto-peca") as HTMLTextAreaElement | null;
  if (!t) return;
  const ini = t.selectionStart ?? t.value.length;
  const fim = t.selectionEnd ?? ini;
  const antes = t.value.slice(0, ini);
  const bloco = `${antes && !antes.endsWith("\n") ? "\n\n" : ""}${trecho}\n`;
  t.setRangeText(bloco, ini, fim, "end");
  t.dispatchEvent(new Event("input", { bubbles: true }));
  t.focus();
}

function Pontos({ titulo, pontos }: { titulo: string; pontos: PontoPeca[] }) {
  return (
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-texto-suave">{titulo}</h3>
      <ul className="mt-1 flex flex-col gap-1.5">
        {pontos.map((p, i) => (
          <li key={i} className="text-sm">
            <span className={`font-medium ${TOM[p.situacao]}`}>{SITUACAO[p.situacao]}</span> · {p.ponto}: {p.comentario}
            {p.trecho && <span className="block text-xs text-texto-suave">“{p.trecho}”</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Editor da peça (backlog 241, 244 e 245): texto, biblioteca ao lado e revisão antes de protocolar. */
export function EditorPeca({ id, titulo, texto, travada, biblioteca }: { id: string; titulo: string; texto: string; travada: boolean; biblioteca: ItemBiblioteca[] }) {
  const [revisao, setRevisao] = useState<Awaited<ReturnType<typeof revisarPecaAgora>> | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, iniciar] = useTransition();

  const revisar = (ia: boolean) => iniciar(async () => setRevisao(await revisarPecaAgora(id, ia)));
  const usar = (item: string) => iniciar(async () => {
    const r = await usarDaBiblioteca(item);
    if ("erro" in r) setAviso(r.erro); else { inserirNoTexto(r.texto); setAviso("Inserido no texto. Salve para guardar a versão."); }
  });

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
      <div className="flex flex-col gap-3">
        <FormAcao acao={salvarPeca} rotulo="Salvar versão" className="flex flex-col gap-3">
          <input type="hidden" name="id" value={id} />
          <div><label className={rotuloCampo} htmlFor="titulo-peca">Título</label><input id="titulo-peca" name="titulo" defaultValue={titulo} disabled={travada} maxLength={200} className={campo} /></div>
          <div>
            <label className={rotuloCampo} htmlFor="texto-peca">Texto (use **negrito**, # título e linhas em branco entre parágrafos)</label>
            <textarea id="texto-peca" name="texto" defaultValue={texto} readOnly={travada} rows={28} className={`${campo} font-serif leading-relaxed`} />
          </div>
        </FormAcao>
        <section className="rounded-lg border border-borda bg-superficie px-4 py-3" aria-labelledby="revisao-peca">
          <h2 id="revisao-peca" className="text-sm font-semibold">Revisar antes de protocolar</h2>
          <p className="text-xs text-texto-suave">Confere o texto salvo com a ficha do processo: número, partes, juízo, campos por preencher, pedidos e assinatura.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={ocupado} onClick={() => revisar(false)} className={botaoSecundario}>Conferir com a ficha</button>
            <button type="button" disabled={ocupado} onClick={() => revisar(true)} className={botaoSecundario}>Conferir com a ficha e a IA</button>
          </div>
          {revisao && "erro" in revisao && <p role="alert" className="mt-2 text-sm text-critico">{revisao.erro}</p>}
          {revisao && !("erro" in revisao) && (
            <div className="mt-3 flex flex-col gap-3" role="status">
              <Pontos titulo="Conferência com a ficha" pontos={revisao.pontos} />
              {revisao.ia && (revisao.ia.erro
                ? <p className="text-sm text-atencao">IA: {revisao.ia.erro}</p>
                : <Pontos titulo="Pontos da IA (confira sempre)" pontos={revisao.ia.pontos} />)}
            </div>
          )}
        </section>
      </div>
      <aside className="flex flex-col gap-2 rounded-lg border border-borda bg-superficie px-3 py-3" aria-labelledby="bib-lado">
        <h2 id="bib-lado" className="text-sm font-semibold">Biblioteca</h2>
        <form className="flex gap-2" aria-label="Buscar na biblioteca">
          <input name="busca" aria-label="Buscar tese, trecho ou julgado" placeholder="Buscar…" className={campo} />
          <button className={botaoSecundario}>Buscar</button>
        </form>
        {aviso && <p role="status" className="text-xs text-ok">{aviso}</p>}
        {biblioteca.length === 0 ? <p className="text-xs text-texto-suave">Nada encontrado.</p> : (
          <ul className="flex flex-col divide-y divide-borda text-sm">
            {biblioteca.map((b) => (
              <li key={b.id} className="py-2">
                <p className="font-medium">{b.titulo}</p>
                <p className="line-clamp-3 text-xs text-texto-suave">{b.tipo === "julgado" ? `${b.tribunal}${b.numero ? ` · ${b.numero}` : ""} · ` : ""}{b.texto}</p>
                <button type="button" disabled={ocupado || travada} onClick={() => usar(b.id)} className="mt-1 text-xs font-medium text-destaque underline disabled:opacity-50">Inserir no cursor</button>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}
