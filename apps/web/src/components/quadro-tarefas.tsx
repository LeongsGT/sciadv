"use client";

// Quadro de tarefas (backlog 60, 62, 64, 61): arrastar entre colunas e reordenar dentro delas,
// e painel de detalhe com checklist, descrição, recorrência e comentários com @menção.
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { atualizarTarefa, carregarTarefa, comentarTarefa } from "@/app/acoes";
import { campo, rotuloCampo } from "@/components/formularios";
import type { TarefaDetalhe, TarefaQuadro, Usuario } from "@/lib/api";
import { BotaoCronometro } from "@/components/cronometro";
import { dataBr, dataCurta, dataLocal, diasAte, hora, prioridade, STATUS_TAREFA, statusTarefa, tomDias } from "@/lib/formato";

const COLUNAS = [
  { chave: "a_fazer", titulo: "A fazer", inclui: ["a_fazer", "bloqueada"] },
  { chave: "em_elaboracao", titulo: "Em elaboração", inclui: ["em_elaboracao"] },
  { chave: "em_revisao", titulo: "Em revisão", inclui: ["em_revisao"] },
  { chave: "aguardando_protocolo", titulo: "Aguardando protocolo", inclui: ["aguardando_protocolo"] },
  { chave: "concluida", titulo: "Concluídas (7 dias)", inclui: ["concluida"] },
];
const RECORRENCIA: Record<string, string> = { diaria: "todo dia", semanal: "toda semana", quinzenal: "a cada 15 dias", mensal: "todo mês" };

type Item = TarefaQuadro & { posicao_kanban: number; recorrencia: string | null; checklist_total: number; checklist_feitos: number; comentarios: number };

export function QuadroTarefas({ tarefas, usuarios, hoje }: { tarefas: Item[]; usuarios: Usuario[]; hoje: string }) {
  const [itens, setItens] = useState(tarefas);
  const [arrastando, setArrastando] = useState<string | null>(null);
  const [alvo, setAlvo] = useState<{ coluna: string; antesDe: string | null } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aberta, setAberta] = useState<string | null>(null);
  const [, iniciar] = useTransition();
  // Dados novos do servidor (após salvar) substituem a cópia local otimista.
  const [origem, setOrigem] = useState(tarefas);
  if (origem !== tarefas) {
    setOrigem(tarefas);
    setItens(tarefas);
  }

  const porColuna = useMemo(() => Object.fromEntries(COLUNAS.map((c) => [c.chave,
    itens.filter((t) => c.inclui.includes(t.status)).sort((a, b) => a.posicao_kanban - b.posicao_kanban)])), [itens]);

  /** Solta a tarefa na coluna, antes de outra (ou no fim): calcula a posição entre as vizinhas. */
  function soltar(coluna: string, antesDe: string | null) {
    const id = arrastando;
    setArrastando(null);
    setAlvo(null);
    if (!id) return;
    const t = itens.find((x) => x.id === id)!;
    if (t.status === "bloqueada") { setErro("Etapa bloqueada: ela é liberada quando a anterior for concluída."); return; }
    const lista = (porColuna[coluna] ?? []).filter((x) => x.id !== id);
    const i = antesDe ? lista.findIndex((x) => x.id === antesDe) : lista.length;
    const anterior = lista[i - 1]?.posicao_kanban;
    const seguinte = lista[i]?.posicao_kanban;
    const posicao = anterior === undefined ? (seguinte === undefined ? 0 : seguinte - 1) : seguinte === undefined ? anterior + 1 : (anterior + seguinte) / 2;
    const mudaStatus = !COLUNAS.find((c) => c.chave === coluna)!.inclui.includes(t.status);
    const antes = itens;
    setItens((l) => l.map((x) => (x.id === id ? { ...x, posicao_kanban: posicao, ...(mudaStatus ? { status: coluna } : {}) } : x)));
    setErro(null);
    iniciar(async () => {
      const e = await atualizarTarefa(id, { posicao, ...(mudaStatus ? { status: coluna } : {}) });
      if (e) { setItens(antes); setErro(e); }
    });
  }

  return (
    <>
      {erro && <p role="alert" className="rounded-md bg-critico-fundo px-3 py-2 text-sm text-critico">{erro}</p>}
      <p className="text-xs text-texto-suave">Arraste os cartões entre as colunas e para reordenar. Clique num cartão para ver checklist e comentários.</p>
      {/* Cada coluna tem no mínimo 15rem: espremidas em cinco colunas, o título do cartão quebrava
          em três linhas. Quando não cabem todas, o quadro rola para o lado. */}
      <div className="grid gap-3 lg:auto-cols-[minmax(15rem,1fr)] lg:grid-flow-col lg:overflow-x-auto lg:pb-2">
        {COLUNAS.map((col) => {
          const lista = porColuna[col.chave] ?? [];
          return (
            <section key={col.chave}
                     onDragOver={(e) => { if (arrastando) { e.preventDefault(); if (alvo?.coluna !== col.chave || alvo.antesDe) setAlvo({ coluna: col.chave, antesDe: null }); } }}
                     onDrop={(e) => { e.preventDefault(); soltar(col.chave, alvo?.coluna === col.chave ? alvo.antesDe : null); }}
                     className={`flex min-w-0 flex-col rounded-lg border bg-superficie ${alvo?.coluna === col.chave ? "border-destaque" : "border-borda"}`}
                     aria-label={col.titulo}>
              <header className="flex items-baseline justify-between border-b border-borda px-3 py-2">
                <h2 className="text-sm font-semibold">{col.titulo}</h2>
                <span className="text-xs text-texto-suave">{lista.length}</span>
              </header>
              <ul className="flex min-h-24 flex-col gap-2 p-2">
                {lista.length === 0 && <li className="px-1 py-2 text-xs text-texto-suave">Vazio</li>}
                {lista.map((t) => {
                  const venc = t.data_interna ? diasAte(hoje, dataLocal(t.data_interna)) : null;
                  return (
                    <li key={t.id}
                        draggable={t.status !== "bloqueada"}
                        onDragStart={(e) => { setArrastando(t.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", t.id); }}
                        onDragEnd={() => { setArrastando(null); setAlvo(null); }}
                        onDragOver={(e) => { if (arrastando && arrastando !== t.id) { e.preventDefault(); e.stopPropagation(); setAlvo({ coluna: col.chave, antesDe: t.id }); } }}
                        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); soltar(col.chave, t.id); }}
                        className={`rounded-md border bg-fundo p-2.5 ${arrastando === t.id ? "opacity-40" : ""} ${alvo?.antesDe === t.id ? "border-t-2 border-t-destaque" : "border-borda"} ${t.status === "bloqueada" ? "border-dashed" : "cursor-grab"}`}>
                      <button type="button" onClick={() => setAberta(t.id)} className="w-full text-left">
                        <p className="text-sm font-medium leading-snug">{t.titulo}</p>
                      </button>
                      {t.numero_cnj && t.processo_id && (
                        <Link href={`/processos/${t.processo_id}`} className="break-all font-mono text-[11px] text-texto-suave hover:underline">{t.numero_cnj}</Link>
                      )}
                      {t.prazo && <p className="text-[11px] text-texto-suave">Prazo: {t.prazo}</p>}
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-texto-suave">
                        {t.prioridade === 1 && <span className="rounded bg-critico-fundo px-1.5 py-0.5 text-critico">urgente</span>}
                        {venc !== null && t.status !== "concluida" && <span className={`rounded px-1.5 py-0.5 ${tomDias(venc)}`}>até {dataCurta(dataLocal(t.data_interna!))}</span>}
                        {t.status === "bloqueada" && <span>🔒 aguardando etapa anterior</span>}
                        {t.checklist_total > 0 && <span>☑ {t.checklist_feitos}/{t.checklist_total}</span>}
                        {t.comentarios > 0 && <span>💬 {t.comentarios}</span>}
                        {t.recorrencia && <span title={`Repete ${RECORRENCIA[t.recorrencia]}`}>↻</span>}
                        <span>{t.responsavel ?? "sem responsável"}</span>
                        {t.revisor && <span>· revisão: {t.revisor}</span>}
                        {t.status !== "concluida" && t.status !== "bloqueada" && <span className="ml-auto"><BotaoCronometro tarefaId={t.id} rotulo="" /></span>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      {aberta && <PainelTarefa id={aberta} usuarios={usuarios} fechar={() => setAberta(null)} />}
    </>
  );
}

function PainelTarefa({ id, usuarios, fechar }: { id: string; usuarios: Usuario[]; fechar: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [t, setT] = useState<TarefaDetalhe | null>(null);
  const [checklist, setChecklist] = useState<{ texto: string; feito: boolean }[]>([]);
  const [novoItem, setNovoItem] = useState("");
  const [comentario, setComentario] = useState("");
  const [msg, setMsg] = useState<{ erro?: string; ok?: string } | null>(null);
  const [ocupado, iniciar] = useTransition();

  const recarregar = () => carregarTarefa(id).then((d) => { setT(d); setChecklist(d?.checklist ?? []); });
  useEffect(() => {
    ref.current?.showModal();
    void recarregar();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const salvar = (corpo: Record<string, unknown>, ok?: string) => iniciar(async () => {
    const e = await atualizarTarefa(id, corpo);
    setMsg(e ? { erro: e } : ok ? { ok } : null);
    if (!e) await recarregar();
  });
  const marcar = (lista: typeof checklist) => { setChecklist(lista); salvar({ checklist: lista }); };

  return (
    <dialog ref={ref} onClose={fechar} onClick={(e) => e.target === ref.current && ref.current?.close()}
            className="m-auto w-[min(42rem,calc(100vw-2rem))] rounded-lg border border-borda bg-superficie p-0 text-texto backdrop:bg-black/50">
      <header className="flex items-start justify-between gap-3 border-b border-borda px-5 py-3">
        <div className="min-w-0">
          <h2 className="font-semibold">{t?.titulo ?? "Carregando…"}</h2>
          {t && (
            <p className="text-xs text-texto-suave">
              {statusTarefa(t.status)} · {t.responsavel ?? "sem responsável"}{t.revisor ? ` · revisão: ${t.revisor}` : ""} · {prioridade(String(t.prioridade))}
              {t.numero_cnj && t.processo_id && <> · <Link href={`/processos/${t.processo_id}`} className="font-mono hover:underline">{t.numero_cnj}</Link></>}
              {t.devolucoes > 0 && ` · devolvida ${t.devolucoes}x`}
            </p>
          )}
        </div>
        <button type="button" onClick={() => ref.current?.close()} aria-label="Fechar" className="h-8 w-8 rounded-md text-xl leading-none text-texto-suave hover:bg-fundo">×</button>
      </header>
      {t && (
        <div className="flex max-h-[72vh] flex-col gap-4 overflow-y-auto px-5 py-4 text-sm">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className={rotuloCampo} htmlFor="pt-status">Situação</label>
              <select id="pt-status" value={t.status} disabled={t.status === "bloqueada" || ocupado} onChange={(e) => salvar({ status: e.target.value })} className={campo}>
                {t.status === "bloqueada" && <option value="bloqueada">Bloqueada</option>}
                {STATUS_TAREFA.map((s) => <option key={s} value={s}>{statusTarefa(s)}</option>)}
              </select>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="pt-resp">Responsável</label>
              <select id="pt-resp" value={t.responsavel_id ?? ""} disabled={ocupado} onChange={(e) => salvar({ responsavelId: e.target.value || null })} className={campo}>
                <option value="">Sem responsável</option>
                {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
              </select>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="pt-data">Fazer até</label>
              <input id="pt-data" type="date" defaultValue={t.data_interna ? dataLocal(t.data_interna) : ""} disabled={ocupado}
                     onBlur={(e) => { const v = e.target.value || null; if (v !== (t.data_interna ? dataLocal(t.data_interna) : null)) salvar({ dataInterna: v }); }} className={campo} />
            </div>
          </div>

          <div>
            <label className={rotuloCampo} htmlFor="pt-desc">Descrição</label>
            <textarea id="pt-desc" rows={3} defaultValue={t.descricao ?? ""} disabled={ocupado}
                      onBlur={(e) => { if (e.target.value !== (t.descricao ?? "")) salvar({ descricao: e.target.value }, "Descrição salva."); }} className={campo} />
          </div>

          <div>
            <p className={rotuloCampo}>Checklist {checklist.length > 0 && `(${checklist.filter((i) => i.feito).length}/${checklist.length})`}</p>
            <ul className="flex flex-col gap-1">
              {checklist.map((item, i) => (
                <li key={i} className="flex items-center gap-2">
                  <input type="checkbox" checked={item.feito} disabled={ocupado} aria-label={item.texto}
                         onChange={(e) => marcar(checklist.map((x, k) => (k === i ? { ...x, feito: e.target.checked } : x)))} />
                  <span className={item.feito ? "text-texto-suave line-through" : ""}>{item.texto}</span>
                  <button type="button" onClick={() => marcar(checklist.filter((_, k) => k !== i))} disabled={ocupado}
                          aria-label={`Remover ${item.texto}`} className="ml-auto text-xs text-texto-suave hover:text-critico">remover</button>
                </li>
              ))}
            </ul>
            <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (novoItem.trim()) { marcar([...checklist, { texto: novoItem.trim(), feito: false }]); setNovoItem(""); } }}>
              <input value={novoItem} onChange={(e) => setNovoItem(e.target.value)} placeholder="Novo item" aria-label="Novo item do checklist" className={campo} />
              <button className="shrink-0 rounded-md border border-borda px-3 text-sm hover:bg-fundo">Adicionar</button>
            </form>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={rotuloCampo} htmlFor="pt-rec">Repetir</label>
              <select id="pt-rec" value={t.recorrencia ?? ""} disabled={ocupado} onChange={(e) => salvar({ recorrencia: e.target.value || null }, e.target.value ? "Ao concluir, a próxima será criada." : "Não repete mais.")} className={campo}>
                <option value="">Não repete</option>
                {Object.entries(RECORRENCIA).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
          </div>

          {msg && <p role={msg.erro ? "alert" : "status"} className={msg.erro ? "text-critico" : "text-ok"}>{msg.erro ?? msg.ok}</p>}

          <div className="border-t border-borda pt-3">
            <p className={rotuloCampo}>Comentários</p>
            {t.comentarios.length === 0 && <p className="text-xs text-texto-suave">Nenhum comentário.</p>}
            <ul className="flex flex-col gap-2">
              {t.comentarios.map((c) => (
                <li key={c.id} className="rounded-md bg-fundo px-3 py-2">
                  <p className="text-xs text-texto-suave">{c.autor} · {dataBr(dataLocal(c.criado_em))} {hora(c.criado_em)}</p>
                  <p className="whitespace-pre-wrap">{c.corpo}</p>
                </li>
              ))}
            </ul>
            <form className="mt-2 flex flex-col gap-2" onSubmit={(e) => {
              e.preventDefault();
              const texto = comentario.trim();
              if (!texto) return;
              iniciar(async () => {
                const erro = await comentarTarefa(id, texto);
                if (erro) setMsg({ erro });
                else { setComentario(""); setMsg(null); await recarregar(); }
              });
            }}>
              <textarea value={comentario} onChange={(e) => setComentario(e.target.value)} rows={2} aria-label="Novo comentário"
                        placeholder="Escreva um comentário. Use @Nome para avisar alguém." className={campo} />
              <button disabled={ocupado || !comentario.trim()} className="self-start rounded-md bg-destaque px-3 py-1.5 text-sm font-medium text-superficie disabled:opacity-60">
                Comentar
              </button>
            </form>
          </div>
        </div>
      )}
    </dialog>
  );
}
