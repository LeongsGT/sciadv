"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { consultarCarteira, importarProcessos } from "@/app/acoes";
import { campo, rotuloCampo } from "@/components/formularios";
import type { CarteiraOab, ResultadoImportacao } from "@/lib/api";
import { dataBr } from "@/lib/formato";

type Pessoa = { id: string; nome: string };
type Oab = { id: string; numero: string; uf: string; nome_advogado: string };

function Resultado({ r, simulado }: { r: ResultadoImportacao; simulado: boolean }) {
  return (
    <div className="rounded-md border border-borda bg-fundo p-3 text-sm" role="status">
      <p>
        {simulado
          ? <>Validação: <strong>{r.resultados.filter((x) => x.ok).length}</strong> linha(s) pronta(s), <strong className={r.erros ? "text-critico" : ""}>{r.erros}</strong> com erro.</>
          : <><strong className="text-ok">{r.importados}</strong> processo(s) cadastrado(s){r.erros ? <>, <strong className="text-critico">{r.erros}</strong> com erro</> : null}. Os andamentos chegam do DataJud em seguida.</>}
      </p>
      {r.erros > 0 && (
        <ul className="mt-2 list-disc pl-5 text-xs text-critico">
          {r.resultados.filter((x) => !x.ok).map((x) => <li key={x.linha}>Linha {x.linha} ({x.numeroCnj || "sem número"}): {x.erro}</li>)}
        </ul>
      )}
      {!simulado && r.importados > 0 && <Link href="/processos" className="mt-2 inline-block text-destaque hover:underline">Ver processos</Link>}
    </div>
  );
}

/** Importação a partir das publicações da OAB no DJEN (últimos 90 dias). */
export function ImportarPorOab({ oabs, usuarios, euId, oabInicial }: { oabs: Oab[]; usuarios: Pessoa[]; euId: string; oabInicial?: string }) {
  const [oab, setOab] = useState(oabInicial && oabs.some((o) => o.id === oabInicial) ? oabInicial : oabs[0]?.id ?? "");
  const [carteira, setCarteira] = useState<CarteiraOab | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [escolhas, setEscolhas] = useState<Record<string, { marcado: boolean; cliente: string; outro: string; polo: string; responsavel: string }>>({});
  const [resultado, setResultado] = useState<ResultadoImportacao | null>(null);
  const [ocupado, iniciar] = useTransition();
  const novos = carteira?.processos.filter((p) => !p.jaCadastrado) ?? [];

  const consultar = () => iniciar(async () => {
    setErro(null); setResultado(null);
    const r = await consultarCarteira(oab);
    if (r.erro || !r.carteira) { setErro(r.erro ?? "Falha na consulta."); setCarteira(null); return; }
    setCarteira(r.carteira);
    setEscolhas(Object.fromEntries(r.carteira.processos.filter((p) => !p.jaCadastrado).map((p) => [p.numeroCnj,
      { marcado: false, cliente: p.partes[0] ?? "", outro: "", polo: "ativo", responsavel: euId }])));
  });
  const marcados = novos.filter((p) => escolhas[p.numeroCnj]?.marcado);
  const importar = () => iniciar(async () => {
    const linhas = marcados.map((p) => {
      const e = escolhas[p.numeroCnj]!;
      return { numeroCnj: p.numeroCnj, cliente: e.cliente === "__outro" ? e.outro : e.cliente, poloCliente: e.polo, responsavelId: e.responsavel };
    });
    const r = await importarProcessos(linhas, false, "oab");
    if (r.erro) setErro(r.erro);
    else { setResultado(r.resultado!); consultar(); }
  });
  const alterar = (n: string, campoNome: string, v: string | boolean) => setEscolhas((e) => ({ ...e, [n]: { ...e[n]!, [campoNome]: v } }));

  if (!oabs.length) return <p className="text-sm text-texto-suave">Cadastre uma OAB em Configurações primeiro.</p>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label className={rotuloCampo} htmlFor="imp-oab">OAB</label>
          <select id="imp-oab" value={oab} onChange={(e) => setOab(e.target.value)} className={campo}>
            {oabs.map((o) => <option key={o.id} value={o.id}>{o.numero}/{o.uf} · {o.nome_advogado}</option>)}
          </select>
        </div>
        <button type="button" disabled={ocupado} onClick={consultar} className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie disabled:opacity-60">
          {ocupado && !carteira ? "Consultando o DJEN…" : "Consultar os últimos 90 dias"}
        </button>
      </div>
      {erro && <p role="alert" className="text-sm text-critico">{erro}</p>}
      {carteira && (
        <>
          <p className="text-sm text-texto-suave">
            {carteira.publicacoes} publicação(ões) de {dataBr(carteira.de)} a {dataBr(carteira.ate)} em {carteira.processos.length} processo(s);
            {" "}{carteira.processos.length - novos.length} já cadastrado(s). Marque os que são do escritório e diga quem é o cliente.
          </p>
          {novos.length === 0 ? <p className="text-sm">Todos já estão cadastrados.</p> : (
            <ul className="divide-y divide-borda rounded-lg border border-borda">
              {novos.map((p) => {
                const e = escolhas[p.numeroCnj]!;
                return (
                  <li key={p.numeroCnj} className={`grid gap-2 px-3 py-2.5 text-sm lg:grid-cols-[auto_1fr_14rem_9rem_10rem] lg:items-center ${e.marcado ? "bg-fundo" : ""}`}>
                    <input type="checkbox" checked={e.marcado} onChange={(ev) => alterar(p.numeroCnj, "marcado", ev.target.checked)} aria-label={`Importar ${p.numeroCnj}`} />
                    <div className="min-w-0">
                      <p className="font-mono">{p.numeroCnj.replace(/^(\d{7})(\d{2})(\d{4})(\d)(\d{2})(\d{4})$/, "$1-$2.$3.$4.$5.$6")}</p>
                      <p className="truncate text-xs text-texto-suave">{[p.tribunal, p.orgao, `${p.publicacoes} publicação(ões), última ${dataBr(p.ultima)}`].filter(Boolean).join(" · ")}</p>
                    </div>
                    <div>
                      <select value={e.cliente} onChange={(ev) => alterar(p.numeroCnj, "cliente", ev.target.value)} aria-label="Cliente" className={campo} disabled={!e.marcado}>
                        {p.partes.map((n) => <option key={n} value={n}>{n}</option>)}
                        <option value="__outro">Outro nome…</option>
                      </select>
                      {e.cliente === "__outro" && <input value={e.outro} onChange={(ev) => alterar(p.numeroCnj, "outro", ev.target.value)} placeholder="Nome do cliente" aria-label="Nome do cliente" className={`${campo} mt-1`} />}
                    </div>
                    <select value={e.polo} onChange={(ev) => alterar(p.numeroCnj, "polo", ev.target.value)} aria-label="Polo do cliente" className={campo} disabled={!e.marcado}>
                      <option value="ativo">cliente é autor</option><option value="passivo">cliente é réu</option>
                    </select>
                    <select value={e.responsavel} onChange={(ev) => alterar(p.numeroCnj, "responsavel", ev.target.value)} aria-label="Responsável" className={campo} disabled={!e.marcado}>
                      {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
                    </select>
                  </li>
                );
              })}
            </ul>
          )}
          {marcados.length > 0 && (
            <button type="button" disabled={ocupado} onClick={importar} className="self-start rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie disabled:opacity-60">
              {ocupado ? "Importando…" : `Importar ${marcados.length} processo(s)`}
            </button>
          )}
        </>
      )}
      {resultado && <Resultado r={resultado} simulado={false} />}
    </div>
  );
}

const COLUNAS: [RegExp, string][] = [
  [/^(numero|n[uú]mero|cnj|processo|n[uú]mero do processo|n[uú]mero cnj)$/, "numeroCnj"],
  [/^(cliente|nome do cliente)$/, "cliente"],
  [/^(parte contr[aá]ria|contr[aá]ria|r[eé]u|adverso|parte adversa)$/, "parteContraria"],
  [/^(polo|polo do cliente)$/, "poloCliente"],
  [/^(respons[aá]vel|advogado|e-?mail do respons[aá]vel)$/, "responsavel"],
  [/^([aá]rea)$/, "area"],
  [/^(comarca|cidade)$/, "comarca"],
  [/^(etiquetas?|tags?)$/, "etiquetas"],
  [/^(classe)$/, "classe"],
  [/^(assunto)$/, "assunto"],
  [/^(valor|valor da causa)$/, "valorCausa"],
];
const POLOS: Record<string, string> = { autor: "ativo", ativo: "ativo", requerente: "ativo", reclamante: "ativo", "réu": "passivo", reu: "passivo", passivo: "passivo", requerido: "passivo", reclamado: "passivo" };
const AREAS: Record<string, string> = { "cível": "civel", civel: "civel", trabalhista: "trabalhista", "previdenciário": "previdenciario", previdenciario: "previdenciario", "tributário": "tributario", tributario: "tributario", criminal: "criminal", "família": "familia", familia: "familia", consumidor: "consumidor", administrativo: "administrativo", empresarial: "empresarial" };

/** Lê o texto colado do Excel (tabulação), CSV com ";" ou ",". A primeira linha é o cabeçalho. */
function lerPlanilha(texto: string): { linhas: Record<string, string>[]; colunas: string[]; ignoradas: string[] } {
  const brutas = texto.replace(/\r/g, "").split("\n").filter((l) => l.trim());
  if (brutas.length < 2) return { linhas: [], colunas: [], ignoradas: [] };
  const sep = brutas[0]!.includes("\t") ? "\t" : brutas[0]!.split(";").length > brutas[0]!.split(",").length ? ";" : ",";
  const separar = (l: string) => {
    const out: string[] = []; let atual = ""; let aspas = false;
    for (const ch of l) {
      if (ch === '"') aspas = !aspas;
      else if (ch === sep && !aspas) { out.push(atual); atual = ""; }
      else atual += ch;
    }
    out.push(atual);
    return out.map((x) => x.trim());
  };
  const cab = separar(brutas[0]!).map((c) => c.toLowerCase());
  const mapa = cab.map((c) => COLUNAS.find(([re]) => re.test(c))?.[1] ?? null);
  const linhas = brutas.slice(1).map((l) => {
    const v = separar(l);
    const o: Record<string, string> = {};
    mapa.forEach((k, i) => { if (k && v[i]) o[k] = v[i]!; });
    if (o.poloCliente) o.poloCliente = POLOS[o.poloCliente.toLowerCase()] ?? o.poloCliente;
    if (o.area) o.area = AREAS[o.area.toLowerCase()] ?? o.area;
    return o;
  });
  return { linhas, colunas: mapa.filter((k): k is string => !!k), ignoradas: cab.filter((_, i) => !mapa[i]) };
}

export function ImportarPlanilha() {
  const [texto, setTexto] = useState("");
  const [resultado, setResultado] = useState<{ r: ResultadoImportacao; simulado: boolean } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, iniciar] = useTransition();
  const lido = useMemo(() => lerPlanilha(texto), [texto]);
  const enviar = (simular: boolean) => iniciar(async () => {
    setErro(null);
    const r = await importarProcessos(lido.linhas, simular, "csv");
    if (r.erro) setErro(r.erro);
    else setResultado({ r: r.resultado!, simulado: simular });
  });

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-texto-suave">
        No Excel, selecione a tabela (com o cabeçalho) e cole aqui, ou abra um arquivo .csv. Colunas reconhecidas: número do processo, cliente,
        parte contrária, polo (autor/réu), responsável (nome ou e-mail), área, comarca, etiquetas, classe, assunto, valor.
      </p>
      <input type="file" accept=".csv,.txt,text/csv" aria-label="Abrir arquivo CSV"
             onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setTexto(await f.text()); setResultado(null); } }}
             className="text-sm file:mr-3 file:rounded-md file:border file:border-borda file:bg-superficie file:px-3 file:py-1.5 file:text-sm" />
      <textarea value={texto} onChange={(e) => { setTexto(e.target.value); setResultado(null); }} rows={8} aria-label="Planilha colada"
                placeholder={"Número do processo\tCliente\tParte contrária\tPolo\tResponsável\n0001234-56.2026.8.13.0024\tMaria Souza\tBanco X\tautor\tluisa@escritorio.com.br"}
                className={`${campo} font-mono text-xs`} />
      {texto && (
        <p className="text-xs text-texto-suave">
          {lido.linhas.length} linha(s) · colunas usadas: {lido.colunas.join(", ") || "nenhuma"}
          {lido.ignoradas.length > 0 && ` · ignoradas: ${lido.ignoradas.join(", ")}`}
          {!lido.colunas.includes("numeroCnj") && <span className="text-critico"> · falta a coluna do número do processo</span>}
          {!lido.colunas.includes("cliente") && <span className="text-critico"> · falta a coluna do cliente</span>}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={ocupado || !lido.linhas.length} onClick={() => enviar(true)} className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo disabled:opacity-60">Validar</button>
        <button type="button" disabled={ocupado || !resultado?.simulado || resultado.r.resultados.every((x) => !x.ok)} onClick={() => enviar(false)}
                className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie disabled:opacity-60">
          {ocupado ? "Processando…" : "Importar as linhas válidas"}
        </button>
      </div>
      {erro && <p role="alert" className="text-sm text-critico">{erro}</p>}
      {resultado && <Resultado r={resultado.r} simulado={resultado.simulado} />}
    </div>
  );
}
