import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { guardarDocumentoGerado } from "@/app/acoes";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { TextoModelo } from "@/components/texto-modelo";
import { api, ErroApi, type ClienteResumo, type GrupoCampos, type ModeloGerado, type ModeloResumo, type ProcessoResumo } from "@/lib/api";

export const metadata: Metadata = { title: "Gerar documento" };

export default function GerarDocumento({ searchParams }: PageProps<"/modelos/gerar">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <div>
        <Link href="/modelos" className="text-sm text-destaque hover:underline">← Modelos</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Gerar documento</h1>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/modelos/gerar">["searchParams"] }) {
  const sp = await searchParams;
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
  const modeloId = um(sp.modeloId);
  const pessoaId = um(sp.pessoaId);
  const processoId = um(sp.processoId);
  let modelos: ModeloResumo[], clientes: ClienteResumo[], processos: ProcessoResumo[], campos: GrupoCampos[];
  try {
    [modelos, clientes, processos, campos] = await Promise.all([api.modelos(), api.clientes(), api.processos(), api.camposModelo()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  let gerado: ModeloGerado | null = null;
  let erro = "";
  if (modeloId && (pessoaId || processoId)) {
    try {
      gerado = await api.gerarModelo(modeloId, { pessoaId, processoId });
    } catch (e) {
      if (!(e instanceof ErroApi)) throw e;
      erro = e.message;
    }
  }
  const rotulo = new Map(campos.flatMap((g) => g.campos));
  const consulta = new URLSearchParams(Object.entries({ pessoaId, processoId }).filter((x): x is [string, string] => !!x[1])).toString();
  const ondeCorrigir = (c: string) =>
    c.startsWith("bloco.") ? "/modelos?aba=blocos"
      : c.startsWith("cliente.") && pessoaId ? `/clientes/${pessoaId}`
        : c.startsWith("processo.") && processoId ? `/processos/${processoId}`
          : c.startsWith("escritorio.") || c.startsWith("advogado.") ? "/configuracoes" : null;

  return (
    <>
      <form className="grid gap-3 rounded-lg border border-borda bg-superficie p-4 sm:grid-cols-3">
        <div>
          <label className={rotuloCampo} htmlFor="g-modelo">Modelo</label>
          <select id="g-modelo" name="modeloId" required defaultValue={modeloId ?? ""} className={campo}>
            <option value="" disabled>Escolha…</option>
            {modelos.map((m) => <option key={m.id} value={m.id}>{m.nome}{m.padrao ? "" : " (do escritório)"}</option>)}
          </select>
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="g-cliente">Cliente</label>
          <select id="g-cliente" name="pessoaId" defaultValue={pessoaId ?? ""} className={campo}>
            <option value="">— (o do processo)</option>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="g-proc">Processo</label>
          <select id="g-proc" name="processoId" defaultValue={processoId ?? ""} className={campo}>
            <option value="">— nenhum</option>
            {processos.map((p) => <option key={p.id} value={p.id}>{p.numero_cnj} · {p.clientes ?? p.classe ?? ""}</option>)}
          </select>
        </div>
        <div className="sm:col-span-3">
          <button className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Preencher</button>
          <span className="ml-3 text-xs text-texto-suave">Escolha o cliente, o processo, ou os dois. O contrato de honorários ativo do cliente entra sozinho.</span>
        </div>
      </form>

      {erro && <p role="alert" className="text-sm text-critico">{erro}</p>}
      {gerado && modeloId && (
        <>
          {gerado.erros && gerado.erros.length > 0 && (
            <div role="alert" className="rounded-lg border border-critico bg-critico-fundo px-4 py-3 text-sm text-critico">
              <p className="font-medium">Há problemas no modelo que precisam ser revisados antes de usar este documento:</p>
              <ul className="mt-1 list-disc pl-5">
                {gerado.erros.map((e) => <li key={e}>{e}</li>)}
              </ul>
            </div>
          )}
          {(gerado.faltando.length > 0 || gerado.desconhecidos.length > 0) && (
            <div className="rounded-lg border border-atencao bg-atencao-fundo px-4 py-3 text-sm text-atencao">
              <p className="font-medium">Faltam dados no cadastro (destacados no texto). Complete o cadastro e preencha de novo, ou ajuste no Word:</p>
              <ul className="mt-1 list-disc pl-5">
                {gerado.faltando.map((c) => {
                  const href = ondeCorrigir(c);
                  const nome = c.startsWith("bloco.") ? `Bloco "${c.slice(6)}" não cadastrado` : (rotulo.get(c) ?? c);
                  return <li key={c}>{nome}{href && <> · <Link href={href} className="underline">corrigir</Link></>}</li>;
                })}
                {gerado.desconhecidos.map((c) => <li key={c}>Campo que não existe no modelo: {`{{${c}}}`}</li>)}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {(pessoaId || processoId) && (
              <FormAcao acao={guardarDocumentoGerado} rotulo="Guardar em Word nos documentos" pendente="Gerando…" className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="modeloId" value={modeloId} />
                {pessoaId && <input type="hidden" name="pessoaId" value={pessoaId} />}
                {processoId && <input type="hidden" name="processoId" value={processoId} />}
              </FormAcao>
            )}
            <a href={`/modelos-arquivo/${modeloId}?${consulta}`} className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Baixar Word</a>
            <a href={`/imprimir/modelo?modeloId=${modeloId}&${consulta}`} target="_blank" rel="noreferrer" className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Imprimir / PDF</a>
          </div>
          <Secao titulo={`Prévia · ${gerado.modelo}`}>
            <div className="bg-white px-6 py-8 text-[#1b1b1a] sm:px-12">
              <TextoModelo texto={gerado.texto} />
            </div>
          </Secao>
        </>
      )}
    </>
  );
}
