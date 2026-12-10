"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { aplicarEdicaoMassaAcao, desfazerEdicaoMassaAcao, simularEdicaoMassaAcao } from "@/app/acoes";
import { AvisoDesfazer } from "@/components/aviso-desfazer";
import type { ItemDesfazerMassa, PreviaEdicaoMassa, ProcessoResumo, Usuario } from "@/lib/api";
import { campo } from "@/lib/estilos";
import { dataCurta, statusProcesso } from "@/lib/formato";

const RISCO: Record<string, string> = { provavel: "risco provável", possivel: "risco possível", remoto: "risco remoto" };

/**
 * Lista de processos com seleção e edição em massa (backlog 454) + desfazer (backlog 453).
 * Antes de alterar, o advogado confere quantos processos serão mudados e o que muda em cada um.
 */
export function ListaProcessosMassa({
  processos,
  usuarios,
}: {
  processos: ProcessoResumo[];
  usuarios: Usuario[];
}) {
  const [selecionados, setSelecionados] = useState<string[]>([]);
  const [responsavelId, setResponsavelId] = useState("");
  const [fase, setFase] = useState("");
  const [adicionarEtiquetas, setAdicionarEtiquetas] = useState("");
  const [removerEtiquetas, setRemoverEtiquetas] = useState("");
  const [previa, setPrevia] = useState<PreviaEdicaoMassa | null>(null);
  const [desfazerPendente, setDesfazerPendente] = useState<{ mensagem: string; itens: ItemDesfazerMassa[] } | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();

  const todosMarcados = processos.length > 0 && selecionados.length === processos.length;

  function alternarTodos() {
    setPrevia(null);
    setSelecionados(todosMarcados ? [] : processos.map((p) => p.id));
  }

  function alternarUm(id: string) {
    setPrevia(null);
    setSelecionados((atual) => (atual.includes(id) ? atual.filter((x) => x !== id) : [...atual, id]));
  }

  function montarPayload() {
    const add = adicionarEtiquetas.split(",").map((s) => s.trim()).filter(Boolean);
    const rem = removerEtiquetas.split(",").map((s) => s.trim()).filter(Boolean);
    return {
      ids: selecionados,
      ...(responsavelId ? { responsavelId: responsavelId === "__nenhum__" ? null : responsavelId } : {}),
      ...(fase.trim() ? { fase: fase.trim() } : {}),
      ...(add.length > 0 ? { adicionarEtiquetas: add } : {}),
      ...(rem.length > 0 ? { removerEtiquetas: rem } : {}),
    };
  }

  function conferir() {
    setErro(null);
    setFeedback(null);
    iniciar(async () => {
      const r = await simularEdicaoMassaAcao(montarPayload());
      if (r.erro) setErro(r.erro);
      else if (r.ok) setPrevia(r.ok);
    });
  }

  function confirmar() {
    setErro(null);
    setFeedback(null);
    iniciar(async () => {
      const r = await aplicarEdicaoMassaAcao(montarPayload());
      if (r.erro) {
        setErro(r.erro);
      } else {
        setPrevia(null);
        setSelecionados([]);
        setResponsavelId("");
        setFase("");
        setAdicionarEtiquetas("");
        setRemoverEtiquetas("");
        if (r.desfazer && r.desfazer.length > 0) {
          setDesfazerPendente({
            mensagem: `${r.atualizados ?? r.desfazer.length} processo(s) atualizado(s) em massa.`,
            itens: r.desfazer,
          });
        }
      }
    });
  }

  async function executarDesfazer() {
    if (!desfazerPendente) return;
    const res = await desfazerEdicaoMassaAcao(desfazerPendente.itens);
    setDesfazerPendente(null);
    if (res?.erro) setErro(res.erro);
    else setFeedback(res?.ok ?? "Alteração desfeita.");
  }

  const nomeUsuario = (id: string | null) =>
    id ? (usuarios.find((u) => u.id === id)?.nome ?? "Responsável") : "Sem responsável";

  return (
    <div className="flex flex-col gap-3">
      {desfazerPendente && (
        <AvisoDesfazer
          mensagem={desfazerPendente.mensagem}
          aoDesfazer={executarDesfazer}
          aoFechar={() => setDesfazerPendente(null)}
        />
      )}
      {feedback && <p role="status" className="rounded-md bg-fundo px-3 py-2 text-sm text-ok">{feedback}</p>}
      {erro && <p role="alert" className="rounded-md bg-critico-fundo px-3 py-2 text-sm text-critico">{erro}</p>}

      {selecionados.length > 0 && (
        <section aria-label="Edição em massa" className="rounded-lg border border-destaque/40 bg-superficie p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">{selecionados.length} processo(s) selecionado(s) para edição em massa</p>
            <button
              type="button"
              onClick={() => { setSelecionados([]); setPrevia(null); }}
              className="text-xs text-texto-suave hover:underline"
            >
              Limpar seleção
            </button>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <select
              value={responsavelId}
              onChange={(e) => { setResponsavelId(e.target.value); setPrevia(null); }}
              aria-label="Novo responsável em massa"
              className={campo}
            >
              <option value="">Manter responsável atual</option>
              <option value="__nenhum__">Remover responsável</option>
              {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
            </select>
            <input
              value={fase}
              onChange={(e) => { setFase(e.target.value); setPrevia(null); }}
              placeholder="Nova fase (opcional)"
              aria-label="Nova fase em massa"
              maxLength={80}
              className={campo}
            />
            <input
              value={adicionarEtiquetas}
              onChange={(e) => { setAdicionarEtiquetas(e.target.value); setPrevia(null); }}
              placeholder="Adicionar etiquetas (vírgula)"
              aria-label="Adicionar etiquetas em massa"
              className={campo}
            />
            <input
              value={removerEtiquetas}
              onChange={(e) => { setRemoverEtiquetas(e.target.value); setPrevia(null); }}
              placeholder="Remover etiquetas (vírgula)"
              aria-label="Remover etiquetas em massa"
              className={campo}
            />
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={pendente}
              onClick={conferir}
              className="rounded-md border border-borda px-3 py-1.5 text-sm hover:bg-fundo disabled:opacity-50"
            >
              {pendente ? "Conferindo…" : "Conferir antes de aplicar"}
            </button>
            {previa && (
              <button
                type="button"
                disabled={pendente}
                onClick={confirmar}
                className="rounded-md bg-destaque px-3 py-1.5 text-sm font-medium text-superficie disabled:opacity-50"
              >
                {pendente ? "Aplicando…" : `Confirmar alteração em ${previa.total} processo(s)`}
              </button>
            )}
          </div>

          {previa && (
            <div className="mt-3 rounded-md border border-borda bg-fundo p-3 text-xs">
              <p className="font-medium">Conferência ({previa.total} processo(s)):</p>
              <ul className="mt-1.5 max-h-40 space-y-1 overflow-auto">
                {previa.itens.map((it) => (
                  <li key={it.id}>
                    <span className="font-mono">{it.numero_cnj}</span>
                    {it.antes.responsavel_id !== it.depois.responsavel_id && (
                      <> · responsável: {nomeUsuario(it.antes.responsavel_id)} → <strong>{nomeUsuario(it.depois.responsavel_id)}</strong></>
                    )}
                    {it.antes.fase !== it.depois.fase && (
                      <> · fase: {it.antes.fase ?? "—"} → <strong>{it.depois.fase ?? "—"}</strong></>
                    )}
                    {it.antes.tags.join(",") !== it.depois.tags.join(",") && (
                      <> · etiquetas: {it.depois.tags.join(", ") || "nenhuma"}</>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <div className="overflow-hidden rounded-lg border border-borda bg-superficie">
        <div className="flex items-center justify-between border-b border-borda bg-fundo/50 px-4 py-2 text-xs text-texto-suave">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={todosMarcados}
              onChange={alternarTodos}
              aria-label="Selecionar todos os processos listados"
            />
            <span>Selecionar para edição em massa</span>
          </label>
          <span>{processos.length} processo(s)</span>
        </div>
        <ul className="divide-y divide-borda">
          {processos.map((p) => (
            <li key={p.id} className="flex items-start gap-3 px-4 py-3 hover:bg-fundo">
              <input
                type="checkbox"
                checked={selecionados.includes(p.id)}
                onChange={() => alternarUm(p.id)}
                aria-label={`Selecionar processo ${p.numero_cnj}`}
                className="mt-1"
              />
              <Link href={`/processos/${p.id}`} className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-mono text-sm">
                    {p.numero_cnj}
                    {p.sigiloso_interno && <span className="ml-2 font-sans text-[11px] text-atencao">🔒 sigiloso</span>}
                  </p>
                  <p className="truncate text-xs text-texto-suave">
                    {[p.clientes, p.tribunal, p.comarca, p.classe, p.responsavel, p.risco ? RISCO[p.risco] : null].filter(Boolean).join(" · ")}
                    {p.status !== "ativo" && ` · ${statusProcesso(p.status)}`}
                  </p>
                  {p.tags?.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {p.tags.map((t) => <span key={t} className="rounded bg-fundo px-1.5 py-0.5 text-[11px] text-texto-suave">#{t}</span>)}
                    </div>
                  )}
                </div>
                <p className="shrink-0 text-xs text-texto-suave">
                  {p.prazos_abertos > 0 && p.proximo_vencimento
                    ? `${p.prazos_abertos} prazo${p.prazos_abertos > 1 ? "s" : ""} · próximo ${dataCurta(p.proximo_vencimento)}`
                    : "sem prazos abertos"}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
