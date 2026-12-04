import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { excluirFiltro, salvarFiltro } from "@/app/acoes";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { campo } from "@/lib/estilos";
import { api, ErroApi, type ProcessoResumo } from "@/lib/api";
import { area, AREAS, dataCurta, statusProcesso } from "@/lib/formato";

export const metadata: Metadata = { title: "Processos" };

const RISCO: Record<string, string> = { provavel: "risco provável", possivel: "risco possível", remoto: "risco remoto" };
const CAMPOS = ["busca", "status", "vinculo", "etiqueta", "area", "responsavelId", "risco"] as const;

export default function Processos({ searchParams }: PageProps<"/processos">) {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Processos</h1>
        <div className="flex gap-2">
          <Link href="/processos/importar" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Importar</Link>
          <Link href="/processos/novo" className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Novo processo</Link>
        </div>
      </div>
      <Suspense fallback={<Carregando />}>
        <Lista searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Lista({ searchParams }: { searchParams: PageProps<"/processos">["searchParams"] }) {
  const sp = await searchParams;
  const filtro = Object.fromEntries(CAMPOS.map((c) => [c, typeof sp[c] === "string" && sp[c] ? (sp[c] as string) : undefined]));
  let processos: ProcessoResumo[], usuarios, salvos;
  try {
    [processos, usuarios, salvos] = await Promise.all([api.processosFiltrados(filtro), api.usuarios(), api.filtrosSalvos()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const consulta = new URLSearchParams(Object.entries(filtro).filter((e): e is [string, string] => !!e[1])).toString();
  const etiquetas = [...new Set(processos.flatMap((p) => p.tags ?? []))].sort();
  const algumFiltro = Object.values(filtro).some(Boolean);

  return (
    <>
      <form className="grid gap-2 rounded-lg border border-borda bg-superficie p-3 sm:grid-cols-3 xl:grid-cols-7" role="search">
        <div className="sm:col-span-3 xl:col-span-7">
          <label htmlFor="busca" className="sr-only">Buscar</label>
          <input id="busca" name="busca" defaultValue={filtro.busca} placeholder="Número CNJ, classe ou nome da parte" className={campo} />
        </div>
        <select name="status" defaultValue={filtro.status ?? ""} aria-label="Situação" className={campo}>
          <option value="">Ativos</option><option value="suspenso">Suspensos</option><option value="arquivado">Encerrados</option><option value="todos">Todos</option>
        </select>
        <select name="vinculo" defaultValue={filtro.vinculo ?? ""} aria-label="Vínculo" className={campo}>
          <option value="">Carteira</option><option value="acompanhamento">Só acompanhamento</option><option value="todos">Carteira e acompanhados</option>
        </select>
        <input name="etiqueta" defaultValue={filtro.etiqueta} list="etiquetas" placeholder="Etiqueta" aria-label="Etiqueta" className={campo} />
        <datalist id="etiquetas">{etiquetas.map((t) => <option key={t} value={t} />)}</datalist>
        <select name="area" defaultValue={filtro.area ?? ""} aria-label="Área" className={campo}>
          <option value="">Todas as áreas</option>{AREAS.map((a) => <option key={a} value={a}>{area(a)}</option>)}
        </select>
        <select name="responsavelId" defaultValue={filtro.responsavelId ?? ""} aria-label="Responsável" className={campo}>
          <option value="">Todos os responsáveis</option>{usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
        </select>
        <select name="risco" defaultValue={filtro.risco ?? ""} aria-label="Risco" className={campo}>
          <option value="">Qualquer risco</option><option value="provavel">Provável</option><option value="possivel">Possível</option><option value="remoto">Remoto</option>
        </select>
        <div className="flex gap-2">
          <button className="flex-1 rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Filtrar</button>
          {algumFiltro && <Link href="/processos" className="rounded-md px-2 py-2 text-sm text-texto-suave hover:bg-fundo">Limpar</Link>}
        </div>
      </form>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        {salvos.map((f) => (
          <span key={f.id} className="flex items-center overflow-hidden rounded-full border border-borda bg-superficie">
            <Link href={`/processos?${f.consulta}`} className={`px-3 py-1 ${f.consulta === consulta ? "bg-destaque text-superficie" : "hover:bg-fundo"}`}>{f.nome}</Link>
            <FormAcao acao={excluirFiltro} rotulo="×" variante="secundario" className="flex [&_button]:rounded-none [&_button]:border-0 [&_button]:px-2 [&_button]:py-1">
              <input type="hidden" name="id" value={f.id} />
            </FormAcao>
          </span>
        ))}
        {algumFiltro && !salvos.some((f) => f.consulta === consulta) && (
          <details>
            <summary className="cursor-pointer text-destaque">Salvar este filtro</summary>
            <div className="mt-2 w-72">
              <FormAcao acao={salvarFiltro} rotulo="Salvar" pendente="Salvando…">
                <input type="hidden" name="consulta" value={consulta} />
                <input name="nome" required maxLength={60} placeholder="Ex.: Trabalhistas da Luísa" aria-label="Nome do filtro" className={campo} />
              </FormAcao>
            </div>
          </details>
        )}
      </div>

      <div className="overflow-hidden rounded-lg border border-borda bg-superficie">
        {processos.length === 0 ? (
          <Vazio texto={algumFiltro ? "Nenhum processo com esses filtros." : "Nenhum processo cadastrado. Use \"Novo processo\" ou \"Importar\" para começar."} />
        ) : (
          <ul className="divide-y divide-borda">
            {processos.map((p) => (
              <li key={p.id}>
                <Link href={`/processos/${p.id}`} className="flex flex-col gap-1 px-4 py-3 hover:bg-fundo sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-mono text-sm">{p.numero_cnj}{p.sigiloso_interno && <span className="ml-2 font-sans text-[11px] text-atencao">🔒 sigiloso</span>}</p>
                    <p className="truncate text-xs text-texto-suave">
                      {[p.clientes, p.tribunal, p.comarca, p.classe, p.responsavel, p.risco ? RISCO[p.risco] : null].filter(Boolean).join(" · ")}
                      {p.status !== "ativo" && ` · ${statusProcesso(p.status)}`}
                    </p>
                    {p.tags?.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">{p.tags.map((t) => <span key={t} className="rounded bg-fundo px-1.5 py-0.5 text-[11px] text-texto-suave">#{t}</span>)}</div>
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
        )}
      </div>
      <p className="text-xs text-texto-suave">{processos.length} processo(s){processos.length === 300 ? " (mostrando os 300 primeiros; refine a busca)" : ""}.</p>
    </>
  );
}
