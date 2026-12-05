"use client";

// Calendário da agenda, portado do SciLifeSpectrum: visões dia/semana/mês/ano, itens sobrepostos
// lado a lado, linha do "agora", clique no horário para criar, atalhos de teclado e aviso de conflito.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { cancelarEvento, criarEvento, type Estado } from "@/app/acoes";
import { BotaoEnviar, campo, Mensagem, rotuloCampo, useEnvio } from "@/components/formularios";
import type { Agenda, EventoAgenda, ProcessoResumo, Sala, Usuario } from "@/lib/api";
import {
  conflitos, COOKIE_VISAO, DIAS_SEMANA, deslocar, diaDaSemana, gradeDoMes, inicioDaSemana, type ItemCalendario, MESES, paraHora,
  paraIso, paraMinutos, partes, posicionarDia, ROTULO_VISAO, type Segmento, segmentosPorDia, somarDias, tituloPeriodo,
  type Visao, VISOES, dataPorExtenso,
} from "@/lib/calendario";

const HORA_PX = 48;

export const TIPOS: Record<string, string> = {
  audiencia: "Audiência", reuniao: "Reunião", pericia: "Perícia", diligencia: "Diligência",
  sustentacao_oral: "Sustentação oral", outro: "Outro",
};
const MODALIDADES: Record<string, string> = { presencial: "Presencial", virtual: "Virtual", hibrida: "Híbrida" };
const REPETICOES: Record<string, string> = { diaria: "Todo dia", semanal: "Toda semana", quinzenal: "A cada 2 semanas", mensal: "Todo mês" };

// Classes completas (o Tailwind só gera o que aparece literalmente no código).
const CORES: Record<string, { chip: string; bloco: string; ponto: string }> = {
  audiencia: { chip: "bg-rose-500/15 text-rose-700 dark:text-rose-200 border-rose-500/40", bloco: "bg-rose-600 text-white border-rose-300/40", ponto: "bg-rose-500" },
  reuniao: { chip: "bg-blue-500/15 text-blue-700 dark:text-blue-200 border-blue-500/40", bloco: "bg-blue-600 text-white border-blue-300/40", ponto: "bg-blue-500" },
  pericia: { chip: "bg-violet-500/15 text-violet-700 dark:text-violet-200 border-violet-500/40", bloco: "bg-violet-600 text-white border-violet-300/40", ponto: "bg-violet-500" },
  diligencia: { chip: "bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-500/40", bloco: "bg-amber-600 text-white border-amber-300/40", ponto: "bg-amber-500" },
  sustentacao_oral: { chip: "bg-sky-500/15 text-sky-700 dark:text-sky-200 border-sky-500/40", bloco: "bg-sky-600 text-white border-sky-300/40", ponto: "bg-sky-500" },
  outro: { chip: "bg-slate-500/15 text-slate-700 dark:text-slate-200 border-slate-500/40", bloco: "bg-slate-600 text-white border-slate-300/40", ponto: "bg-slate-500" },
  prazo: { chip: "bg-critico-fundo text-critico border-critico/50 font-medium", bloco: "", ponto: "bg-critico" },
  tarefa: { chip: "border-dashed border-texto-suave/60 text-texto-suave", bloco: "", ponto: "bg-texto-suave" },
  externo: { chip: "border-dashed border-teal-500/60 bg-teal-500/10 text-teal-800 dark:text-teal-200", bloco: "bg-teal-700/80 text-white border-teal-300/40 border-dashed", ponto: "bg-teal-500" },
};

type Dialogo =
  | { modo: "novo"; data: string; inicio?: string; fim?: string; participantes?: string[] }
  | { modo: "ver"; evento: EventoAgenda }
  | { modo: "editar"; evento: EventoAgenda }
  | null;

function minutosAgora() {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(new Date()).split(":").map(Number);
  return h! * 60 + m!;
}

export function Calendario({ visao, ancora, hoje, escopo, agenda, usuarios, processos, euId, salas, novoInicial }: {
  visao: Visao; ancora: string; hoje: string; escopo: "minha" | "todos"; agenda: Agenda;
  usuarios: Usuario[]; processos: ProcessoResumo[]; euId: string; salas: Sala[];
  novoInicial?: { data: string; inicio: string; fim: string; participantes: string[] };
}) {
  const router = useRouter();
  const [mostrar, setMostrar] = useState({ evento: true, prazo: true, tarefa: true, externo: true });
  const [dialogo, setDialogo] = useState<Dialogo>(novoInicial ? { modo: "novo", ...novoInicial } : null);
  const [relogio, setRelogio] = useState(minutosAgora);

  useEffect(() => {
    const t = setInterval(() => setRelogio(minutosAgora()), 60_000);
    return () => clearInterval(t);
  }, []);

  function ir(novaVisao: Visao, data: string, novoEscopo = escopo) {
    document.cookie = `${COOKIE_VISAO}=${novaVisao}; path=/; max-age=31536000; samesite=lax`;
    const q = new URLSearchParams({ v: novaVisao, d: data, ...(novoEscopo === "minha" ? { escopo: "minha" } : {}) });
    router.push(`/agenda?${q}`);
  }

  const eventosPorId = useMemo(() => new Map(agenda.eventos.map((e) => [e.id, e])), [agenda.eventos]);
  const itens = useMemo<ItemCalendario[]>(() => [
    ...agenda.eventos.map((e) => ({
      chave: `e${e.id}`, tipo: "evento" as const, id: e.id, titulo: e.titulo, data: e.data, inicio: e.hora_inicio, fim: e.hora_fim,
      cor: e.tipo, participantes: (e.participantes ?? []).map((p) => p.id),
    })),
    ...agenda.prazos.map((p) => ({
      chave: `p${p.id}`, tipo: "prazo" as const, id: p.processo_id, titulo: `Prazo: ${p.descricao}`, data: p.data_vencimento.slice(0, 10),
      inicio: null, fim: null, cor: "prazo", participantes: [],
    })),
    ...agenda.tarefas.map((t) => ({
      chave: `t${t.id}`, tipo: "tarefa" as const, id: t.processo_id ?? "", titulo: t.titulo, data: t.data,
      inicio: null, fim: null, cor: "tarefa", participantes: [],
    })),
    // Agenda do Google/Outlook da própria pessoa: só leitura, conta para conflito com os compromissos dela.
    ...(agenda.externos ?? []).map((x) => ({
      chave: `x${x.id}`, tipo: "externo" as const, id: "", titulo: `${x.provedor === "google" ? "Google" : x.provedor === "outlook" ? "Outlook" : "Agenda"}: ${x.titulo}`,
      data: x.data, inicio: x.dia_inteiro ? null : x.hora_inicio, fim: x.dia_inteiro ? null : x.hora_fim, cor: "externo", participantes: [euId],
    })),
  ], [agenda, euId]);
  const visiveis = useMemo(() => itens.filter((i) => mostrar[i.tipo]), [itens, mostrar]);
  const segmentos = useMemo(() => segmentosPorDia(visiveis), [visiveis]);
  const choques = useMemo(() => conflitos(itens), [itens]);

  function abrir(item: ItemCalendario) {
    if (item.tipo === "externo") return; // vive na agenda do Google/Outlook
    if (item.tipo === "evento") {
      const ev = eventosPorId.get(item.id);
      if (ev) setDialogo({ modo: "ver", evento: ev });
    } else if (item.id) {
      router.push(`/processos/${item.id}`);
    } else {
      router.push("/tarefas");
    }
  }

  // Atalhos: T hoje, ←/→ navegar, D/S/M/A visão, N novo compromisso (fora de campos e diálogos).
  useEffect(() => {
    function tecla(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector("dialog[open]")) return;
      const k = e.key.toLowerCase();
      if (k === "t") ir(visao, hoje);
      else if (e.key === "ArrowLeft") ir(visao, deslocar(visao, ancora, -1));
      else if (e.key === "ArrowRight") ir(visao, deslocar(visao, ancora, 1));
      else if (k === "d") ir("dia", ancora);
      else if (k === "s") ir("semana", ancora);
      else if (k === "m") ir("mes", ancora);
      else if (k === "a") ir("ano", ancora);
      else if (k === "n") setDialogo({ modo: "novo", data: ancora });
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  });

  const { a, m } = partes(ancora);
  const novo = (data: string, inicio?: string, fim?: string) => setDialogo({ modo: "novo", data, inicio, fim });

  return (
    <div className="overflow-hidden rounded-lg border border-borda bg-superficie">
      <div className="flex flex-wrap items-center gap-2 border-b border-borda p-3">
        <button type="button" onClick={() => ir(visao, hoje)} title="Hoje (T)" className="rounded-md border border-borda px-3 py-1.5 text-sm hover:bg-fundo">Hoje</button>
        <div className="flex">
          <button type="button" aria-label="Anterior" title="Anterior (←)" onClick={() => ir(visao, deslocar(visao, ancora, -1))} className="h-8 w-8 rounded-md text-lg leading-none hover:bg-fundo">‹</button>
          <button type="button" aria-label="Próximo" title="Próximo (→)" onClick={() => ir(visao, deslocar(visao, ancora, 1))} className="h-8 w-8 rounded-md text-lg leading-none hover:bg-fundo">›</button>
        </div>
        <h1 className="min-w-48 text-lg font-semibold first-letter:uppercase" aria-live="polite">{tituloPeriodo(visao, ancora)}</h1>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <select aria-label="Mês" value={m} onChange={(e) => ir(visao, paraIso(a, Number(e.target.value), 1))} className="rounded-md border border-borda bg-superficie px-2 py-1.5 text-xs">
            {MESES.map((nome, i) => <option key={nome} value={i + 1}>{nome}</option>)}
          </select>
          <input aria-label="Ir para a data" type="date" value={ancora} onChange={(e) => e.target.value && ir(visao, e.target.value)}
                 className="rounded-md border border-borda bg-superficie px-2 py-1 font-mono text-xs" />
          <div className="flex rounded-md border border-borda p-0.5" role="tablist" aria-label="Visualização">
            {VISOES.map((v) => (
              <button key={v} type="button" role="tab" aria-selected={visao === v} onClick={() => ir(v, ancora)}
                      title={`${ROTULO_VISAO[v]} (${v === "semana" ? "S" : v === "mes" ? "M" : v === "ano" ? "A" : "D"})`}
                      className={`rounded px-3 py-1 text-xs font-medium ${visao === v ? "bg-destaque text-superficie" : "text-texto-suave hover:text-texto"}`}>
                {ROTULO_VISAO[v]}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-borda px-3 py-2 text-xs">
        {([["evento", "Compromissos"], ["prazo", "Prazos fatais"], ["tarefa", "Tarefas"], ["externo", "Google/Outlook"]] as const).map(([k, r]) => (
          <label key={k} className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={mostrar[k]} onChange={(e) => setMostrar({ ...mostrar, [k]: e.target.checked })} /> {r}
          </label>
        ))}
        <div className="flex overflow-hidden rounded-md border border-borda">
          <button type="button" onClick={() => ir(visao, ancora, "todos")} className={`px-2.5 py-1 ${escopo === "todos" ? "bg-destaque text-superficie" : "hover:bg-fundo"}`}>Escritório</button>
          <button type="button" onClick={() => ir(visao, ancora, "minha")} className={`px-2.5 py-1 ${escopo === "minha" ? "bg-destaque text-superficie" : "hover:bg-fundo"}`}>Minha</button>
        </div>
        {choques.size > 0 && <span className="rounded bg-atencao-fundo px-2 py-0.5 text-atencao">⚠ {Math.ceil(choques.size / 2)} conflito(s) de horário no período</span>}
        <Link href="/agenda/disponibilidade" className="ml-auto rounded-md border border-borda px-3 py-1.5 text-xs hover:bg-fundo">Achar horário livre</Link>
        <button type="button" onClick={() => novo(ancora)} title="Novo compromisso (N)" className="rounded-md bg-destaque px-3 py-1.5 text-xs font-medium text-superficie">+ Novo compromisso</button>
      </div>

      {visao === "mes" && <GradeMes ano={a} mes={m} hoje={hoje} segmentos={segmentos} choques={choques} abrir={abrir} novo={novo} abrirDia={(d) => ir("dia", d)} />}
      {(visao === "semana" || visao === "dia") && (
        <GradeHorario dias={visao === "semana" ? Array.from({ length: 7 }, (_, i) => somarDias(inicioDaSemana(ancora), i)) : [ancora]}
                      hoje={hoje} relogio={relogio} segmentos={segmentos} choques={choques} abrir={abrir} novo={novo} abrirDia={(d) => ir("dia", d)} />
      )}
      {visao === "ano" && <GradeAno ano={a} hoje={hoje} segmentos={segmentos} abrirDia={(d) => ir("dia", d)} abrirMes={(mm) => ir("mes", paraIso(a, mm, 1))} />}

      <DialogoCompromisso dialogo={dialogo} fechar={() => setDialogo(null)} editar={(ev) => setDialogo({ modo: "editar", evento: ev })}
                          usuarios={usuarios} processos={processos} euId={euId} eventos={agenda.eventos} choques={choques} salas={salas} />
    </div>
  );
}

function Chip({ seg, choque, abrir }: { seg: Segmento; choque: boolean; abrir: (i: ItemCalendario) => void }) {
  const cor = CORES[seg.item.cor] ?? CORES.outro!;
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); abrir(seg.item); }}
            title={`${seg.item.titulo}${seg.diaInteiro ? "" : ` · ${seg.item.inicio}–${seg.item.fim ?? ""}`}${choque ? " · conflito de horário" : ""}`}
            className={`w-full truncate rounded border px-1.5 py-0.5 text-left text-[11px] leading-tight ${cor.chip}`}>
      {choque && "⚠ "}
      {!seg.diaInteiro && <span className="mr-1 font-mono">{paraHora(seg.inicioMin)}</span>}
      {seg.item.tipo === "tarefa" && "☐ "}{seg.item.titulo}
    </button>
  );
}

// ---------------------------------------------------------------------------- Mês
function GradeMes({ ano, mes, hoje, segmentos, choques, abrir, novo, abrirDia }: {
  ano: number; mes: number; hoje: string; segmentos: Map<string, Segmento[]>; choques: Map<string, string[]>;
  abrir: (i: ItemCalendario) => void; novo: (d: string) => void; abrirDia: (d: string) => void;
}) {
  const MAX = 3;
  return (
    <div>
      <div className="grid grid-cols-7 border-b border-borda">
        {DIAS_SEMANA.map((d) => <div key={d} className="py-2 text-center text-[11px] font-medium uppercase tracking-wide text-texto-suave">{d}</div>)}
      </div>
      <div className="grid grid-cols-7">
        {gradeDoMes(ano, mes).flat().map((dia) => {
          const { m, d } = partes(dia);
          const segs = segmentos.get(dia) ?? [];
          const ocultos = segs.length - MAX;
          return (
            <div key={dia} onClick={(e) => e.target === e.currentTarget && novo(dia)}
                 className={`flex min-h-26 cursor-pointer flex-col gap-1 border-b border-r border-borda p-1.5 hover:bg-fundo/60 ${m === mes ? "" : "bg-fundo/50"}`}>
              <button type="button" onClick={() => abrirDia(dia)} aria-label={`${d}: abrir o dia ${dia.split("-").reverse().join("/")}`}
                      className={`flex h-6 w-6 items-center justify-center self-start rounded-full text-xs font-medium ${dia === hoje ? "bg-destaque text-superficie" : m === mes ? "hover:bg-borda" : "text-texto-suave hover:bg-borda"}`}>
                {d}
              </button>
              {segs.slice(0, MAX).map((s) => <Chip key={s.item.chave} seg={s} choque={choques.has(s.item.chave)} abrir={abrir} />)}
              {ocultos > 0 && (
                <button type="button" onClick={() => abrirDia(dia)} className="px-1 text-left text-[11px] font-medium text-texto-suave hover:text-texto">+{ocultos} mais</button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- Semana / Dia
function GradeHorario({ dias, hoje, relogio, segmentos, choques, abrir, novo, abrirDia }: {
  dias: string[]; hoje: string; relogio: number; segmentos: Map<string, Segmento[]>; choques: Map<string, string[]>;
  abrir: (i: ItemCalendario) => void; novo: (d: string, inicio?: string, fim?: string) => void; abrirDia: (d: string) => void;
}) {
  const rolagem = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (rolagem.current) rolagem.current.scrollTop = 7 * HORA_PX - 8; // começa às 7h
  }, [dias.length]);
  const colunas = `3.5rem repeat(${dias.length}, minmax(0, 1fr))`;

  function cliqueNaGrade(e: React.MouseEvent<HTMLDivElement>, dia: string) {
    if (e.target !== e.currentTarget) return;
    const r = e.currentTarget.getBoundingClientRect();
    const inicio = Math.max(0, Math.min(23 * 60 + 30, Math.floor(((e.clientY - r.top) / HORA_PX) * 2) * 30)); // meia hora
    novo(dia, paraHora(inicio), paraHora(Math.min(inicio + 60, 23 * 60 + 59)));
  }

  return (
    <div>
      <div className="grid border-b border-borda" style={{ gridTemplateColumns: colunas }}>
        <div />
        {dias.map((dia) => (
          <button key={dia} type="button" onClick={() => abrirDia(dia)} className="flex flex-col items-center py-2 hover:bg-fundo">
            <span className={`text-[11px] font-medium uppercase ${dia === hoje ? "text-destaque" : "text-texto-suave"}`}>{DIAS_SEMANA[diaDaSemana(dia)]}</span>
            <span className={`flex h-9 w-9 items-center justify-center rounded-full text-lg font-semibold ${dia === hoje ? "bg-destaque text-superficie" : ""}`}>{partes(dia).d}</span>
            <span className="sr-only">: abrir {dataPorExtenso(dia)}</span>
          </button>
        ))}
      </div>
      <div className="grid border-b border-borda" style={{ gridTemplateColumns: colunas }}>
        <div className="pr-1.5 pt-1 text-right text-[10px] text-texto-suave">dia todo</div>
        {dias.map((dia) => (
          <div key={dia} className="min-h-7 space-y-0.5 border-l border-borda p-1">
            {(segmentos.get(dia) ?? []).filter((s) => s.diaInteiro).map((s) => <Chip key={s.item.chave} seg={s} choque={false} abrir={abrir} />)}
          </div>
        ))}
      </div>
      <div ref={rolagem} className="max-h-[65vh] overflow-y-auto">
        <div className="relative grid" style={{ gridTemplateColumns: colunas, height: 24 * HORA_PX }}>
          <div className="relative">
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className="absolute right-1.5 -translate-y-1/2 font-mono text-[10px] text-texto-suave" style={{ top: h * HORA_PX }}>
                {h === 0 ? "" : `${String(h).padStart(2, "0")}:00`}
              </div>
            ))}
          </div>
          {dias.map((dia) => (
            <div key={dia} onClick={(e) => cliqueNaGrade(e, dia)} aria-label={`Horários de ${dia.split("-").reverse().join("/")}`}
                 className="relative cursor-pointer border-l border-borda"
                 style={{ backgroundImage: `repeating-linear-gradient(to bottom, var(--borda) 0 1px, transparent 1px ${HORA_PX}px)` }}>
              {posicionarDia(segmentos.get(dia) ?? []).map((p) => {
                const topo = (p.inicioMin / 60) * HORA_PX;
                const altura = Math.max(18, ((p.fimMin - p.inicioMin) / 60) * HORA_PX - 2);
                const largura = 100 / p.colunas;
                const choque = choques.get(p.item.chave);
                return (
                  <button key={p.item.chave} type="button" onClick={() => abrir(p.item)}
                          title={`${p.item.titulo} · ${p.item.inicio}–${p.item.fim ?? ""}${choque ? ` · conflita com ${choque.join(", ")}` : ""}`}
                          className={`absolute flex flex-col overflow-hidden rounded-md border px-1.5 py-0.5 text-left shadow-sm hover:brightness-110 ${(CORES[p.item.cor] ?? CORES.outro!).bloco} ${choque ? "ring-2 ring-atencao" : ""}`}
                          style={{ top: topo, height: altura, left: `calc(${p.coluna * largura}% + 2px)`, width: `calc(${largura}% - 4px)` }}>
                    <span className="truncate text-[11px] font-semibold leading-tight">{choque && "⚠ "}{p.item.titulo}</span>
                    {altura > 30 && <span className="truncate font-mono text-[10px]">{p.item.inicio}–{p.item.fim}</span>}
                  </button>
                );
              })}
              {dia === hoje && (
                <div className="pointer-events-none absolute left-0 right-0" style={{ top: (relogio / 60) * HORA_PX }}>
                  <div className="relative h-0.5 bg-critico"><span className="absolute -left-1 -top-1 h-2.5 w-2.5 rounded-full bg-critico" /></div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------- Ano
function GradeAno({ ano, hoje, segmentos, abrirDia, abrirMes }: {
  ano: number; hoje: string; segmentos: Map<string, Segmento[]>; abrirDia: (d: string) => void; abrirMes: (m: number) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {MESES.map((nome, i) => (
        <div key={nome} className="rounded-lg border border-borda p-3">
          <button type="button" onClick={() => abrirMes(i + 1)} className="mb-2 text-sm font-semibold text-destaque hover:underline">{nome}</button>
          <div className="grid grid-cols-7 gap-0.5 text-center">
            {DIAS_SEMANA.map((d) => <span key={d} className="text-[10px] text-texto-suave">{d[0]}</span>)}
            {gradeDoMes(ano, i + 1).flat().map((dia) => {
              const { m, d } = partes(dia);
              if (m !== i + 1) return <span key={dia} />;
              const segs = segmentos.get(dia) ?? [];
              const temPrazo = segs.some((s) => s.item.tipo === "prazo");
              return (
                <button key={dia} type="button" onClick={() => abrirDia(dia)} title={segs.length ? `${segs.length} item(ns)` : undefined}
                        className={`relative h-6 rounded text-[11px] ${dia === hoje ? "bg-destaque font-semibold text-superficie" : segs.length ? "font-semibold hover:bg-borda" : "text-texto-suave hover:bg-fundo"}`}>
                  {d}
                  {segs.length > 0 && dia !== hoje && <span className={`absolute bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full ${temPrazo ? "bg-critico" : "bg-destaque"}`} />}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ Diálogo
function DialogoCompromisso({ dialogo, fechar, editar, usuarios, processos, euId, eventos, choques, salas }: {
  dialogo: Dialogo; fechar: () => void; editar: (ev: EventoAgenda) => void; usuarios: Usuario[]; processos: ProcessoResumo[];
  euId: string; eventos: EventoAgenda[]; choques: Map<string, string[]>; salas: Sala[];
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (dialogo && !d.open) d.showModal();
    if (!dialogo && d.open) d.close();
  }, [dialogo]);
  const chave = dialogo ? (dialogo.modo === "novo" ? `n${dialogo.data}${dialogo.inicio}` : `${dialogo.modo}${dialogo.evento.id}`) : "fechado";

  return (
    <dialog ref={ref} onClose={fechar} onClick={(e) => e.target === ref.current && fechar()}
            className="m-auto w-[min(40rem,calc(100vw-2rem))] rounded-lg border border-borda bg-superficie p-0 text-texto backdrop:bg-black/50">
      {dialogo?.modo === "ver" && <Detalhes key={chave} ev={dialogo.evento} choque={choques.get(`e${dialogo.evento.id}`)} fechar={fechar} editar={editar} />}
      {(dialogo?.modo === "novo" || dialogo?.modo === "editar") && (
        <Formulario key={chave} dialogo={dialogo} fechar={fechar} usuarios={usuarios} processos={processos} euId={euId} eventos={eventos} salas={salas} />
      )}
    </dialog>
  );
}

function Cabecalho({ titulo, fechar }: { titulo: string; fechar: () => void }) {
  return (
    <header className="flex items-center justify-between border-b border-borda px-5 py-3">
      <h2 className="font-semibold">{titulo}</h2>
      <button type="button" onClick={fechar} aria-label="Fechar" className="h-8 w-8 rounded-md text-xl leading-none text-texto-suave hover:bg-fundo">×</button>
    </header>
  );
}

function Detalhes({ ev, choque, fechar, editar }: { ev: EventoAgenda; choque?: string[]; fechar: () => void; editar: (ev: EventoAgenda) => void }) {
  const [estado, acao] = useActionState(async (e: Estado, fd: FormData) => {
    const r = await cancelarEvento(e, fd);
    if (r?.ok) fechar();
    return r;
  }, null);
  return (
    <div>
      <Cabecalho titulo={ev.titulo} fechar={fechar} />
      <div className="flex flex-col gap-2 px-5 py-4 text-sm">
        <p className="first-letter:uppercase">{dataPorExtenso(ev.data)} · {ev.hora_inicio}–{ev.hora_fim}</p>
        <p className="text-texto-suave">{[TIPOS[ev.tipo], ev.modalidade ? MODALIDADES[ev.modalidade] : null, ev.sala ? `sala ${ev.sala}` : null,
          ev.recorrencia ? `repete ${REPETICOES[ev.recorrencia]?.toLowerCase()}` : null].filter(Boolean).join(" · ")}</p>
        {choque && <p className="rounded bg-atencao-fundo px-2 py-1 text-atencao">⚠ Conflita com: {choque.join(", ")}</p>}
        {ev.participantes?.length ? <p><span className="text-texto-suave">Participantes:</span> {ev.participantes.map((p) => p.nome).join(", ")}</p> : null}
        {ev.numero_cnj && ev.processo_id && (
          <p><span className="text-texto-suave">Processo:</span> <Link href={`/processos/${ev.processo_id}`} className="font-mono text-destaque hover:underline">{ev.numero_cnj}</Link></p>
        )}
        {ev.endereco && <p><span className="text-texto-suave">Endereço:</span> {ev.endereco}</p>}
        {ev.observacoes && <p className="whitespace-pre-wrap">{ev.observacoes}</p>}
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t border-borda px-5 py-3">
        {ev.link_sala && <a href={ev.link_sala} target="_blank" rel="noreferrer" className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Entrar na sala</a>}
        {ev.endereco && <a href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(ev.endereco)}`} target="_blank" rel="noreferrer" className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Rota</a>}
        {(ev.tipo === "audiencia" || ev.tipo === "pericia") && <a href={`/audiencia/${ev.id}`} className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Modo audiência</a>}
        <button type="button" onClick={() => editar(ev)} className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Editar</button>
        <form action={acao} className="ml-auto flex flex-wrap items-center gap-2">
          <input type="hidden" name="id" value={ev.id} />
          {ev.serie_id && (
            <select name="escopo" aria-label="Cancelar quais" className="rounded-md border border-borda bg-superficie px-2 py-2 text-xs">
              <option value="este">Só este</option>
              <option value="seguintes">Este e os seguintes</option>
            </select>
          )}
          <Mensagem estado={estado} />
          <BotaoEnviar rotulo="Cancelar compromisso" pendente="Cancelando…" variante="perigo" />
        </form>
      </footer>
    </div>
  );
}

function Formulario({ dialogo, fechar, usuarios, processos, euId, eventos, salas }: {
  dialogo: Exclude<Dialogo, null | { modo: "ver" }>; fechar: () => void; usuarios: Usuario[]; processos: ProcessoResumo[];
  euId: string; eventos: EventoAgenda[]; salas: Sala[];
}) {
  const [repetir, setRepetir] = useState("");
  const ev = dialogo.modo === "editar" ? dialogo.evento : null;
  const [data, setData] = useState(ev?.data ?? (dialogo.modo === "novo" ? dialogo.data : ""));
  const [inicio, setInicio] = useState(ev?.hora_inicio ?? (dialogo.modo === "novo" ? dialogo.inicio : undefined) ?? "14:00");
  const [fim, setFim] = useState(ev?.hora_fim ?? (dialogo.modo === "novo" ? dialogo.fim : undefined) ?? "");
  const [participantes, setParticipantes] = useState<string[]>(ev?.participantes?.map((p) => p.id) ?? (dialogo.modo === "novo" && dialogo.participantes?.length ? dialogo.participantes : [euId]));
  const { ref, estado, ocupado, aoEnviar } = useEnvio(criarEvento, { aoSalvar: fechar });

  // Conflito com outros compromissos do período que tenham algum participante em comum.
  const choque = useMemo(() => {
    const s = paraMinutos(inicio);
    if (s === null || !data) return [];
    const f = paraMinutos(fim) ?? s + 60;
    return eventos.filter((o) => {
      if (o.id === ev?.id || o.data !== data) return false;
      const os = paraMinutos(o.hora_inicio)!;
      const of = paraMinutos(o.hora_fim) ?? os + 60;
      return os < f && s < of && (o.participantes ?? []).some((p) => participantes.includes(p.id));
    });
  }, [data, inicio, fim, participantes, eventos, ev?.id]);

  return (
    <form ref={ref} onSubmit={aoEnviar}>
      <Cabecalho titulo={ev ? "Editar compromisso" : "Novo compromisso"} fechar={fechar} />
      <div className="grid max-h-[70vh] gap-3 overflow-y-auto px-5 py-4 sm:grid-cols-4">
        {ev && <input type="hidden" name="id" value={ev.id} />}
        <div>
          <label className={rotuloCampo} htmlFor="c-tipo">Tipo</label>
          <select id="c-tipo" name="tipo" defaultValue={ev?.tipo ?? "audiencia"} className={campo}>
            {Object.entries(TIPOS).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
          </select>
        </div>
        <div className="sm:col-span-3">
          <label className={rotuloCampo} htmlFor="c-titulo">Título *</label>
          <input id="c-titulo" name="titulo" required autoFocus defaultValue={ev?.titulo} placeholder="Ex.: Audiência de conciliação" className={campo} />
        </div>
        <div className="sm:col-span-2">
          <label className={rotuloCampo} htmlFor="c-data">Data *</label>
          <input id="c-data" name="data" type="date" required value={data} onChange={(e) => setData(e.target.value)} className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="c-inicio">Início *</label>
          <input id="c-inicio" name="horaInicio" type="time" required value={inicio} onChange={(e) => setInicio(e.target.value)} className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="c-fim">Término</label>
          <input id="c-fim" name="horaFim" type="time" value={fim} onChange={(e) => setFim(e.target.value)} className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="c-modalidade">Modalidade</label>
          <select id="c-modalidade" name="modalidade" defaultValue={ev?.modalidade ?? "virtual"} className={campo}>
            {Object.entries(MODALIDADES).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
          </select>
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="c-sala">Sala do escritório</label>
          <select id="c-sala" name="salaId" defaultValue={ev?.sala_id ?? ""} className={campo}>
            <option value="">Nenhuma</option>
            {salas.filter((s) => s.ativa || s.id === ev?.sala_id).map((s) => <option key={s.id} value={s.id}>{s.nome}{s.capacidade ? ` (${s.capacidade} lugares)` : ""}</option>)}
          </select>
        </div>
        {!ev ? (
          <>
            <div>
              <label className={rotuloCampo} htmlFor="c-repetir">Repetir</label>
              <select id="c-repetir" name="recorrencia" value={repetir} onChange={(e) => setRepetir(e.target.value)} className={campo}>
                <option value="">Não repete</option>
                {Object.entries(REPETICOES).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="c-ate">Até</label>
              <input id="c-ate" name="repetirAte" type="date" disabled={!repetir} required={!!repetir} min={data} className={campo} />
            </div>
          </>
        ) : ev.serie_id ? (
          <fieldset className="sm:col-span-2">
            <legend className={rotuloCampo}>Repete. Alterar:</legend>
            <div className="flex gap-4 pt-1 text-sm">
              <label className="flex items-center gap-1.5"><input type="radio" name="escopo" value="este" defaultChecked /> Só este</label>
              <label className="flex items-center gap-1.5"><input type="radio" name="escopo" value="seguintes" /> Este e os seguintes</label>
            </div>
          </fieldset>
        ) : <div className="sm:col-span-2" />}
        <div className="sm:col-span-4">
          <label className={rotuloCampo} htmlFor="c-processo">Processo</label>
          <select id="c-processo" name="processoId" defaultValue={ev?.processo_id ?? ""} className={campo}>
            <option value="">Sem processo</option>
            {processos.map((p) => <option key={p.id} value={p.id}>{p.numero_cnj} · {p.clientes ?? p.classe ?? ""}</option>)}
          </select>
        </div>
        <div className="sm:col-span-4">
          <label className={rotuloCampo} htmlFor="c-link">Link da sala (virtual)</label>
          <input id="c-link" name="linkSala" type="url" defaultValue={ev?.link_sala ?? ""} placeholder="https://" className={campo} />
        </div>
        <div className="sm:col-span-4">
          <label className={rotuloCampo} htmlFor="c-endereco">Endereço (presencial)</label>
          <input id="c-endereco" name="endereco" defaultValue={ev?.endereco ?? ""} className={campo} />
        </div>
        <fieldset className="sm:col-span-4">
          <legend className={rotuloCampo}>Participantes</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {usuarios.map((u) => (
              <label key={u.id} className="flex items-center gap-1.5">
                <input type="checkbox" name="participantes" value={u.id} checked={participantes.includes(u.id)}
                       onChange={(e) => setParticipantes(e.target.checked ? [...participantes, u.id] : participantes.filter((p) => p !== u.id))} />
                {u.nome}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="sm:col-span-4">
          <label className={rotuloCampo} htmlFor="c-obs">Observações</label>
          <textarea id="c-obs" name="observacoes" rows={2} defaultValue={ev?.observacoes ?? ""} className={campo} />
        </div>
        {choque.length > 0 && (
          <p className="rounded bg-atencao-fundo px-3 py-2 text-sm text-atencao sm:col-span-4">
            ⚠ Conflito de horário: {choque.map((o) => `${o.titulo} (${o.hora_inicio}–${o.hora_fim}, ${(o.participantes ?? []).filter((p) => participantes.includes(p.id)).map((p) => p.nome).join(", ")})`).join("; ")}.
            Dá para salvar assim mesmo.
          </p>
        )}
      </div>
      <footer className="flex flex-wrap items-center gap-3 border-t border-borda px-5 py-3">
        <BotaoEnviar rotulo={ev ? "Salvar" : "Agendar"} pendente="Salvando…" ocupado={ocupado} />
        <button type="button" onClick={fechar} className="rounded-md px-3 py-2 text-sm text-texto-suave hover:bg-fundo">Cancelar</button>
        <Mensagem estado={estado} />
      </footer>
    </form>
  );
}
