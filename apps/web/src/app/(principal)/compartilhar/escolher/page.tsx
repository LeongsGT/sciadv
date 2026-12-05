import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { guardarCompartilhado } from "@/app/acoes";
import { Carregando, ErroCarga } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, COOKIE_SESSAO, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { verCompartilhado } from "../../../compartilhar/guarda";

export const metadata: Metadata = { title: "Guardar no processo" };

export default function Escolher({ searchParams }: PageProps<"/compartilhar/escolher">) {
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">Guardar no processo</h1>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** Escolha do processo para o que foi compartilhado do celular (backlog 295). */
async function Conteudo({ searchParams }: { searchParams: PageProps<"/compartilhar/escolher">["searchParams"] }) {
  const sp = await searchParams;
  const id = typeof sp.id === "string" ? sp.id : "";
  const c = verCompartilhado(id, (await cookies()).get(COOKIE_SESSAO)?.value);
  if (!c) return <ErroCarga mensagem={sp.erro === "vazio" ? "Nenhum arquivo chegou. Compartilhe uma foto, um PDF ou um áudio." : "O compartilhamento expirou. Compartilhe de novo pelo celular."} />;
  let processos;
  try {
    processos = await api.processos();
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <FormAcao acao={guardarCompartilhado} rotulo="Guardar" pendente="Guardando…" className="flex flex-col gap-3 rounded-lg border border-borda bg-superficie px-4 py-3 text-sm">
      <input type="hidden" name="id" value={id} />
      <p>{c.arquivos.length} arquivo(s): {c.arquivos.map((a) => a.nome).join(", ")}</p>
      <div>
        <label className={rotuloCampo} htmlFor="cp-proc">Processo</label>
        <select id="cp-proc" name="processoId" required defaultValue="" className={campo}>
          <option value="" disabled>Escolha</option>
          {processos.map((p) => <option key={p.id} value={p.id}>{p.numero_cnj}{p.clientes ? ` · ${p.clientes}` : ""}</option>)}
        </select>
      </div>
      <div><label className={rotuloCampo} htmlFor="cp-desc">Descrição</label><input id="cp-desc" name="descricao" defaultValue={c.texto ?? ""} maxLength={300} className={campo} /></div>
    </FormAcao>
  );
}
