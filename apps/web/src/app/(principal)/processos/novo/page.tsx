import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { criarProcesso } from "@/app/acoes";
import { EscolhaCliente, FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { Carregando } from "@/components/estado";
import { api } from "@/lib/api";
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
  const { cnj, cliente } = await searchParams;
  const [usuarios, clientes] = await Promise.all([api.usuarios(), api.clientes()]);
  const eu = usuarios.find((u) => u.eu);
  return (
    <FormAcao acao={criarProcesso} rotulo="Cadastrar processo" pendente="Cadastrando…" className="grid gap-4 sm:grid-cols-2">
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
      <EscolhaCliente clientes={clientes.map((c) => ({ id: c.id, nome: c.nome }))} inicial={typeof cliente === "string" ? cliente : ""} />
      <div>
        <label className={rotuloCampo} htmlFor="poloCliente">O cliente é</label>
        <select id="poloCliente" name="poloCliente" defaultValue="ativo" className={campo}>
          <option value="ativo">Autor / requerente (polo ativo)</option>
          <option value="passivo">Réu / requerido (polo passivo)</option>
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor="parteContraria">Parte contrária</label>
        <input id="parteContraria" name="parteContraria" className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="classe">Classe</label>
        <input id="classe" name="classe" placeholder="Ex.: Procedimento Comum Cível" className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="assunto">Assunto</label>
        <input id="assunto" name="assunto" className={campo} />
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
        <input id="valorCausa" name="valorCausa" inputMode="decimal" placeholder="0,00" className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor="responsavelId">Responsável</label>
        <select id="responsavelId" name="responsavelId" defaultValue={eu?.id} className={campo}>
          {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}{u.eu ? " (você)" : ""}</option>)}
        </select>
      </div>
    </FormAcao>
  );
}
