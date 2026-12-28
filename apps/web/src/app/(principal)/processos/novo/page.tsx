import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { criarProcesso } from "@/app/acoes";
import { EscolhaCliente, FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { Carregando } from "@/components/estado";
import { api, type ConsultaNumero, ErroApi } from "@/lib/api";
import { area, AREAS } from "@/lib/formato";

export const metadata: Metadata = { title: "Novo processo" };

export default function NovoProcesso({ searchParams }: PageProps<"/processos/novo">) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div>
        <Link href="/processos" className="text-sm text-texto-suave hover:underline">← Processos</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Novo processo</h1>
        <p className="text-sm text-texto-suave">
          O tribunal é identificado pelo próprio número CNJ. Classe, assunto, órgão julgador e andamentos são buscados no DataJud (CNJ)
          logo depois do cadastro; o que você preencher aqui não é substituído.
        </p>
      </div>
      <div className="rounded-lg border border-borda bg-superficie p-5">
        <Suspense fallback={<Carregando />}>
          <Formulario searchParams={searchParams} />
        </Suspense>
      </div>
    </div>
  );
}

async function Formulario({ searchParams }: { searchParams: PageProps<"/processos/novo">["searchParams"] }) {
  const { cnj, cliente, consultar, voltar } = await searchParams;
  // Vindo de uma intimação: depois de cadastrar, volta para ela (só para telas de intimação).
  const voltarPara = typeof voltar === "string" && /^\/intimacoes\/[0-9a-f-]{36}$/.test(voltar) ? voltar : null;
  const [usuarios, clientes] = await Promise.all([api.usuarios(), api.clientes()]);
  const eu = usuarios.find((u) => u.eu);
  // Cadastro pelo número (backlog 152): o que o DataJud e a consulta pública trazem, para conferir.
  let previa: ConsultaNumero | null = null;
  let erroPrevia = "";
  if (typeof cnj === "string" && cnj.replace(/\D/g, "").length === 20 && consultar === "1") {
    try {
      previa = await api.consultaNumero(cnj);
    } catch (erro) {
      if (!(erro instanceof ErroApi)) throw erro;
      erroPrevia = erro.message;
    }
  }
  const ativos = previa?.partes.filter((x) => x.polo === "ativo") ?? [];
  const passivos = previa?.partes.filter((x) => x.polo === "passivo") ?? [];
  return (
    <>
    <form className="mb-5 flex flex-wrap items-end gap-2 border-b border-borda pb-5" aria-label="Buscar dados pelo número">
      <div className="min-w-64 flex-1">
        <label className={rotuloCampo} htmlFor="busca-cnj">Buscar os dados pelo número CNJ</label>
        <input id="busca-cnj" name="cnj" defaultValue={typeof cnj === "string" ? cnj : ""} placeholder="0000000-00.0000.0.00.0000" className={`${campo} font-mono`} />
      </div>
      <input type="hidden" name="consultar" value="1" />
      {voltarPara && <input type="hidden" name="voltar" value={voltarPara} />}
      <button className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Buscar</button>
      {erroPrevia && <p role="alert" className="w-full text-sm text-critico">{erroPrevia}</p>}
      {previa && (
        <div className="w-full rounded-md bg-fundo px-3 py-2 text-sm">
          {previa.jaCadastrado ? <p className="text-atencao">Este processo já está cadastrado: <Link className="underline" href={`/processos/${previa.jaCadastrado}`}>abrir</Link>.</p> : null}
          <p><strong>{previa.tribunal ?? "Tribunal não identificado"}</strong>{previa.classe ? ` · ${previa.classe}` : ""}{previa.orgao ? ` · ${previa.orgao}` : ""}{previa.juiz ? ` · ${previa.juiz}` : ""}</p>
          {previa.partes.length > 0 && <p className="text-xs">Partes: {previa.partes.map((x) => `${x.nome} (${x.tipo})`).join("; ")}</p>}
          <p className="text-xs text-texto-suave">{previa.fontes.length ? `Fonte: ${previa.fontes.join(" e ")}.` : ""} {previa.avisos.join(" ")} Os campos abaixo foram preenchidos; confira antes de salvar.</p>
        </div>
      )}
    </form>
    <FormAcao acao={criarProcesso} rotulo={voltarPara ? "Cadastrar e voltar para a intimação" : "Cadastrar processo"} pendente="Cadastrando…" className="grid gap-4 sm:grid-cols-2">
      {voltarPara && <input type="hidden" name="voltar" value={voltarPara} />}
      <label className="flex items-start gap-2 text-sm sm:col-span-2">
        <input type="checkbox" name="acompanhamento" className="mt-1" />
        <span>Só acompanhar (processo de terceiros, sem cliente: caso paradigma, jurisprudência, concorrente). Fica fora da carteira e dos relatórios.
          <input name="motivo" maxLength={500} placeholder="Por que acompanhar (opcional)" aria-label="Motivo do acompanhamento" className={`${campo} mt-1`} />
        </span>
      </label>
      <div>
        <label className={rotuloCampo} htmlFor="tipoCaso">Tipo</label>
        <select id="tipoCaso" name="tipoCaso" defaultValue="judicial" className={campo}>
          <option value="judicial">Processo judicial (com número CNJ)</option>
          <option value="consultivo">Consultivo (parecer, contrato, orientação)</option>
          <option value="administrativo">Administrativo (PROCON, INSS, órgão público)</option>
          <option value="extrajudicial">Extrajudicial (notificação, acordo, cobrança)</option>
        </select>
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="rito">Rito (regras de prazo)</label>
        <select id="rito" name="rito" defaultValue="comum" className={campo}>
          <option value="comum">Comum (CPC)</option>
          <option value="juizado_especial">Juizado Especial Cível</option>
          <option value="juizado_fazenda">Juizado da Fazenda Pública / Federal</option>
          <option value="trabalhista">Trabalhista (CLT)</option>
          <option value="penal">Penal (CPP)</option>
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="numeroCnj">Número CNJ (só processo judicial)</label>
        <input id="numeroCnj" name="numeroCnj" placeholder="0000000-00.0000.0.00.0000" defaultValue={typeof cnj === "string" ? cnj : undefined} className={`${campo} font-mono`} />
        <p className="mt-1 text-xs text-texto-suave">Casos sem processo judicial recebem um número interno (ex.: Caso 12/2026). Descreva o caso em Classe ou Assunto.</p>
      </div>
      <EscolhaCliente clientes={clientes.map((c) => ({ id: c.id, nome: c.nome }))} inicial={typeof cliente === "string" ? cliente : ""} obrigatorio={false}
                      nomeNovo={ativos[0]?.nome ?? ""} />
      <div>
        <label className={rotuloCampo} htmlFor="poloCliente">O cliente é</label>
        <select id="poloCliente" name="poloCliente" defaultValue="ativo" className={campo}>
          <option value="ativo">Autor / requerente (polo ativo)</option>
          <option value="passivo">Réu / requerido (polo passivo)</option>
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="parteContraria">Parte contrária</label>
        <input id="parteContraria" name="parteContraria" defaultValue={passivos[0]?.nome ?? ""} className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="classe">Classe</label>
        <input id="classe" name="classe" placeholder="Ex.: Procedimento Comum Cível" defaultValue={previa?.classe ?? ""} className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="assunto">Assunto</label>
        <input id="assunto" name="assunto" defaultValue={previa?.assunto ?? ""} className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="area">Área</label>
        <select id="area" name="area" defaultValue="" className={campo}>
          <option value="">—</option>
          {AREAS.map((a) => <option key={a} value={a}>{area(a)}</option>)}
        </select>
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="comarca">Comarca</label>
        <input id="comarca" name="comarca" placeholder="Ex.: Uberaba (usada nos feriados locais)" className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="fase">Fase</label>
        <input id="fase" name="fase" placeholder="Ex.: conhecimento" className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="valorCausa">Valor da causa (R$)</label>
        <input id="valorCausa" name="valorCausa" inputMode="decimal" placeholder="0,00" defaultValue={previa?.valor ? previa.valor.toFixed(2).replace(".", ",") : ""} className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="responsavelId">Responsável</label>
        <select id="responsavelId" name="responsavelId" defaultValue={eu?.id} className={campo}>
          {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}{u.eu ? " (você)" : ""}</option>)}
        </select>
      </div>
    </FormAcao>
    </>
  );
}
