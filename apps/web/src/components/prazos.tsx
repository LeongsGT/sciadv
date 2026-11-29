"use client";

import { useRef, useState, useTransition } from "react";
import { criarEventoCalendario, importarCalendario, salvarEsteira, simularPrazo } from "@/app/acoes";
import { campo, FormAcao, intervalosExcluidos, rotuloCampo } from "@/components/formularios";
import type { CalculoPrazo, ModeloEsteira } from "@/lib/api";

const br = (d: string) => d.split("-").reverse().join("/");
const UFS = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB",
  "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SE", "SP", "TO"];
type Tribunal = { id: number; sigla: string; nome: string };

/** Calculadora avulsa: sem processo, escolhendo tribunal e comarca. Não grava nada. */
export function Calculadora({ tribunais, hoje }: { tribunais: Tribunal[]; hoje: string }) {
  const form = useRef<HTMLFormElement>(null);
  const [calculo, setCalculo] = useState<CalculoPrazo | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [calculando, iniciar] = useTransition();
  const calcular = (e: React.FormEvent) => {
    e.preventDefault();
    const fd = new FormData(form.current!);
    iniciar(async () => {
      const r = await simularPrazo(fd);
      setCalculo(r.calculo ?? null);
      setErro(r.erro ?? null);
    });
  };
  return (
    <form ref={form} onSubmit={calcular} onChange={() => setCalculo(null)} className="grid gap-3 sm:grid-cols-6">
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="calc-tribunal">Tribunal</label>
        <select id="calc-tribunal" name="tribunalId" defaultValue={tribunais.find((t) => t.sigla === "TJMG")?.id} className={campo}>
          {tribunais.map((t) => <option key={t.id} value={t.id}>{t.sigla} — {t.nome}</option>)}
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="calc-comarca">Comarca (para feriados locais)</label>
        <input id="calc-comarca" name="comarca" placeholder="Ex.: Uberaba" className={campo} />
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="calc-ref">A data é a de</label>
        <select id="calc-ref" name="referencia" defaultValue="disponibilizacao" className={campo}>
          <option value="disponibilizacao">disponibilização no Diário</option>
          <option value="publicacao">publicação</option>
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="calc-data">Data</label>
        <input id="calc-data" name="data" type="date" required defaultValue={hoje} className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="calc-qtd">Dias</label>
        <input id="calc-qtd" name="quantidade" type="number" min={1} max={3650} required defaultValue={15} className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="calc-un">Contagem</label>
        <select id="calc-un" name="unidade" defaultValue="dias_uteis" className={campo}>
          <option value="dias_uteis">úteis</option>
          <option value="dias_corridos">corridos</option>
        </select>
      </div>
      <label className="flex items-end gap-2 pb-2 text-sm sm:col-span-2">
        <input type="checkbox" name="emDobro" /> Em dobro (Fazenda, Defensoria, litisconsortes)
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-6">
        <button type="submit" disabled={calculando} className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie disabled:opacity-60">
          {calculando ? "Calculando…" : "Calcular"}
        </button>
        {erro && <p role="alert" className="text-sm text-critico">{erro}</p>}
      </div>
      {calculo && (
        <div className="rounded-md border border-borda bg-fundo p-3 text-sm sm:col-span-6" role="status">
          <p className="text-base">Vencimento fatal: <strong className="text-critico">{br(calculo.vencimento)}</strong></p>
          <p className="mt-1">
            Publicação {br(calculo.dataPublicacao)} · contagem a partir de {br(calculo.inicioContagem)} · {calculo.quantidadeEfetiva}{" "}
            {calculo.unidade === "dias_uteis" ? "dias úteis" : "dias corridos"}
          </p>
          {intervalosExcluidos(calculo.diasExcluidos).length > 0 && (
            <p className="mt-1 text-texto-suave">Não contados (além dos fins de semana): {intervalosExcluidos(calculo.diasExcluidos).join("; ")}</p>
          )}
          {calculo.prorrogacoes.map((p) => (
            <p key={p.de} className="mt-1 text-texto-suave">Prorrogado de {br(p.de)} para {br(p.para)} ({p.descricao ?? "dia não útil"}).</p>
          ))}
          <p className="mt-2 text-xs text-texto-suave">Cálculo informativo: confira as regras do caso concreto. Para controlar o prazo, cadastre-o no processo.</p>
        </div>
      )}
    </form>
  );
}

/** Campos de abrangência (todos, UF, tribunal, comarca), efeito e fonte, comuns ao cadastro e à importação. */
function Escopo({ tribunais, prefixo }: { tribunais: Tribunal[]; prefixo: string }) {
  const [abrangencia, setAbrangencia] = useState("comarca");
  return (
    <>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor={`${prefixo}-abr`}>Vale para</label>
        <select id={`${prefixo}-abr`} name="abrangencia" value={abrangencia} onChange={(e) => setAbrangencia(e.target.value)} className={campo}>
          <option value="comarca">uma comarca (feriado municipal)</option>
          <option value="tribunal">um tribunal inteiro (portaria)</option>
          <option value="uf">um estado (feriado estadual)</option>
          <option value="todos">todos os processos do escritório</option>
        </select>
      </div>
      {abrangencia === "uf" && (
        <div>
          <label className={rotuloCampo} htmlFor={`${prefixo}-uf`}>UF</label>
          <select id={`${prefixo}-uf`} name="uf" defaultValue="MG" className={campo}>{UFS.map((u) => <option key={u}>{u}</option>)}</select>
        </div>
      )}
      {(abrangencia === "tribunal" || abrangencia === "comarca") && (
        <div className="sm:col-span-2">
          <label className={rotuloCampo} htmlFor={`${prefixo}-trib`}>Tribunal</label>
          <select id={`${prefixo}-trib`} name="tribunalId" defaultValue={tribunais.find((t) => t.sigla === "TJMG")?.id} className={campo}>
            {tribunais.map((t) => <option key={t.id} value={t.id}>{t.sigla}</option>)}
          </select>
        </div>
      )}
      {abrangencia === "comarca" && (
        <div className="sm:col-span-2">
          <label className={rotuloCampo} htmlFor={`${prefixo}-com`}>Comarca *</label>
          <input id={`${prefixo}-com`} name="comarca" required placeholder="Ex.: Uberaba" className={campo} />
        </div>
      )}
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor={`${prefixo}-ef`}>Efeito</label>
        <select id={`${prefixo}-ef`} name="efeito" defaultValue="dia_nao_util" className={campo}>
          <option value="dia_nao_util">feriado / sem expediente</option>
          <option value="suspensao_prazos">suspensão de prazos</option>
          <option value="indisponibilidade_sistema">sistema fora do ar</option>
        </select>
      </div>
      <div className="sm:col-span-4">
        <label className={rotuloCampo} htmlFor={`${prefixo}-fonte`}>Fonte (lei, portaria, ato)</label>
        <input id={`${prefixo}-fonte`} name="fonte" placeholder="Ex.: Portaria TJMG nº 1.234/2026 ou Lei Municipal 5.678" className={campo} />
      </div>
    </>
  );
}

export function FormCalendario({ tribunais }: { tribunais: Tribunal[] }) {
  return (
    <FormAcao acao={criarEventoCalendario} rotulo="Cadastrar data" pendente="Cadastrando…" limparAoSalvar className="grid gap-3 sm:grid-cols-6">
      <div className="sm:col-span-6">
        <label className={rotuloCampo} htmlFor="cal-desc">Descrição *</label>
        <input id="cal-desc" name="descricao" required placeholder="Ex.: Aniversário de Uberaba" className={campo} />
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="cal-ini">Data *</label>
        <input id="cal-ini" name="dataInicio" type="date" required className={campo} />
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="cal-fim">Até (se for um período)</label>
        <input id="cal-fim" name="dataFim" type="date" className={campo} />
      </div>
      <div className="sm:col-span-2" />
      <Escopo tribunais={tribunais} prefixo="cal" />
    </FormAcao>
  );
}

export function ImportarCalendario({ tribunais }: { tribunais: Tribunal[] }) {
  return (
    <FormAcao acao={importarCalendario} rotulo="Importar" pendente="Importando…" limparAoSalvar className="grid gap-3 sm:grid-cols-6">
      <div className="sm:col-span-6">
        <label className={rotuloCampo} htmlFor="imp-texto">Uma data por linha *</label>
        <textarea id="imp-texto" name="texto" required rows={5} className={`${campo} font-mono`}
                  placeholder={"02/05/2027 Aniversário da cidade\n20/12/2027 a 06/01/2028 Recesso local\n2027-06-03; Corpus Christi (ponto facultativo)"} />
        <p className="mt-1 text-xs text-texto-suave">Se uma linha não for entendida, nada é importado e a linha é apontada.</p>
      </div>
      <Escopo tribunais={tribunais} prefixo="imp" />
    </FormAcao>
  );
}

const PAPEIS = [["", "—"], ["socio_admin", "Sócio"], ["coordenador", "Coordenação"], ["associado", "Associado"], ["estagiario", "Estagiário"]];

/** Editor das etapas de um modelo de esteira: adicionar, remover, reordenar. */
export function EditorEsteira({ modelo }: { modelo: ModeloEsteira }) {
  const [etapas, setEtapas] = useState(modelo.etapas.map((e, i) => ({ chave: i, ...e })));
  const [proxima, setProxima] = useState(modelo.etapas.length);
  const mover = (i: number, d: -1 | 1) => setEtapas((l) => {
    const n = [...l];
    [n[i], n[i + d]] = [n[i + d]!, n[i]!];
    return n;
  });
  return (
    <FormAcao acao={salvarEsteira} rotulo="Salvar esteira" pendente="Salvando…">
      <input type="hidden" name="id" value={modelo.id} />
      <ol className="flex flex-col gap-2">
        {etapas.map((e, i) => (
          <li key={e.chave} className="grid items-end gap-2 sm:grid-cols-[1.5rem_1fr_9rem_7rem_auto]">
            <span className="pb-2 text-sm text-texto-suave">{i + 1}.</span>
            <div>
              <label className="sr-only" htmlFor={`et-${modelo.id}-${e.chave}`}>Etapa {i + 1}</label>
              <input id={`et-${modelo.id}-${e.chave}`} name="titulo" defaultValue={e.titulo} required minLength={3} className={campo} />
            </div>
            <select name="papel" defaultValue={e.papel ?? ""} aria-label={`Papel sugerido na etapa ${i + 1}`} className={campo}>
              {PAPEIS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
            </select>
            <label className="flex items-center gap-1 text-xs text-texto-suave">
              <input name="dias" type="number" min={0} max={60} defaultValue={e.dias} required className={`${campo} w-16`} aria-label={`Dias úteis antes do fatal na etapa ${i + 1}`} />
              d.ú. antes
            </label>
            <div className="flex gap-1 pb-1 text-sm">
              <button type="button" disabled={i === 0} onClick={() => mover(i, -1)} aria-label="Subir" className="rounded px-1.5 hover:bg-fundo disabled:opacity-30">↑</button>
              <button type="button" disabled={i === etapas.length - 1} onClick={() => mover(i, 1)} aria-label="Descer" className="rounded px-1.5 hover:bg-fundo disabled:opacity-30">↓</button>
              <button type="button" disabled={etapas.length === 1} onClick={() => setEtapas((l) => l.filter((x) => x.chave !== e.chave))} aria-label="Remover" className="rounded px-1.5 text-critico hover:bg-critico-fundo disabled:opacity-30">×</button>
            </div>
          </li>
        ))}
      </ol>
      {etapas.length < 8 && (
        <button type="button" onClick={() => { setEtapas((l) => [...l, { chave: proxima, ordem: l.length + 1, titulo: "", papel: null, dias: Math.max(0, (l.at(-1)?.dias ?? 2) - 1) }]); setProxima((n) => n + 1); }}
                className="self-start text-sm text-destaque hover:underline">+ Etapa</button>
      )}
      <p className="text-xs text-texto-suave">A primeira etapa começa liberada; as seguintes, quando a anterior for concluída. Prazos já criados não mudam.</p>
    </FormAcao>
  );
}
