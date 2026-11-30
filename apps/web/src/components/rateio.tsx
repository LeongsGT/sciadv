"use client";

import { useState } from "react";
import { salvarRateio } from "@/app/acoes";
import { campo, FormAcao } from "@/components/formularios";
import type { ParticipanteRateio } from "@/lib/api";

export type OpcaoParticipante = { chave: string; nome: string; grupo: "Equipe do escritório" | "Correspondentes e parceiros" };
type Linha = { chave: string; percentual: string };

const chaveDe = (p: ParticipanteRateio) => (p.usuario_id ? `u:${p.usuario_id}` : `p:${p.pessoa_id}`);
const numero = (t: string) => Number(t.replace(",", ".")) || 0;

/**
 * Divisão de honorários do contrato (backlog 88): percentuais por sócio, advogado ou correspondente.
 * Vale para os próximos recebimentos; o que sobra fica com o escritório.
 */
export function EditorRateio({ contratoId, atual, opcoes }: { contratoId: string; atual: ParticipanteRateio[]; opcoes: OpcaoParticipante[] }) {
  const [linhas, setLinhas] = useState<Linha[]>(() =>
    atual.map((p) => ({ chave: chaveDe(p), percentual: Number(p.percentual).toLocaleString("pt-BR") })));
  const soma = linhas.reduce((s, l) => s + Math.round(numero(l.percentual) * 100), 0) / 100;
  const participantes = linhas.filter((l) => l.chave).map((l) => ({
    [l.chave.startsWith("u:") ? "usuarioId" : "pessoaId"]: l.chave.slice(2), percentual: l.percentual,
  }));
  const mudar = (i: number, parte: Partial<Linha>) => setLinhas((ls) => ls.map((l, j) => (j === i ? { ...l, ...parte } : l)));
  const grupos = ["Equipe do escritório", "Correspondentes e parceiros"] as const;
  // Quem já está na divisão aparece mesmo que tenha saído da lista (ex.: pessoa desativada).
  const todas = [...opcoes, ...atual.filter((p) => !opcoes.some((o) => o.chave === chaveDe(p)))
    .map((p): OpcaoParticipante => ({ chave: chaveDe(p), nome: p.nome, grupo: p.usuario_id ? "Equipe do escritório" : "Correspondentes e parceiros" }))];

  return (
    <FormAcao acao={salvarRateio} rotulo="Salvar divisão" pendente="Salvando…" className="flex flex-col gap-2">
      <input type="hidden" name="id" value={contratoId} />
      <input type="hidden" name="participantes" value={JSON.stringify(participantes)} />
      {linhas.map((l, i) => (
        <div key={i} className="flex items-center gap-2">
          <select value={l.chave} onChange={(e) => mudar(i, { chave: e.target.value })} aria-label="Participante" className={`${campo} min-w-0 flex-1`}>
            <option value="">Escolha…</option>
            {grupos.map((g) => (
              <optgroup key={g} label={g}>
                {todas.filter((o) => o.grupo === g).map((o) => <option key={o.chave} value={o.chave}>{o.nome}</option>)}
              </optgroup>
            ))}
          </select>
          <div className="w-20 shrink-0">
            <input value={l.percentual} onChange={(e) => mudar(i, { percentual: e.target.value })} inputMode="decimal"
                   aria-label="Percentual" className={`${campo} text-right`} />
          </div>
          <span className="text-texto-suave">%</span>
          <button type="button" onClick={() => setLinhas((ls) => ls.filter((_, j) => j !== i))}
                  aria-label="Tirar da divisão" className="px-1 text-texto-suave hover:text-critico">✕</button>
        </div>
      ))}
      <button type="button" onClick={() => setLinhas((ls) => [...ls, { chave: "", percentual: "" }])}
              className="self-start text-destaque hover:underline">+ Participante</button>
      <p className={soma > 100 ? "text-critico" : "text-texto-suave"}>
        {soma > 100 ? `A divisão soma ${soma.toLocaleString("pt-BR")}%: não pode passar de 100%.`
          : `Fica com o escritório: ${(100 - soma).toLocaleString("pt-BR")}% de cada recebimento. Vale para os próximos recebimentos.`}
      </p>
    </FormAcao>
  );
}
