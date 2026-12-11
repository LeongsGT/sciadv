import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BarraFiltros } from "@/components/barra-filtros";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { ListaProcessosMassa } from "@/components/lista-processos-massa";
import { campo } from "@/lib/estilos";
import { api, ErroApi, type FiltroSalvo, type ProcessoResumo, type Usuario } from "@/lib/api";
import { area, AREAS } from "@/lib/formato";

export const metadata: Metadata = { title: "Processos" };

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
  let processos: ProcessoResumo[];
  let usuarios: Usuario[];
  let salvos: FiltroSalvo[];
  let ultimo: { consulta: string | null };
  try {
    [processos, usuarios, salvos, ultimo] = await Promise.all([
      api.processosFiltrados(filtro),
      api.usuarios(),
      api.filtrosSalvos("processos"),
      api.ultimoFiltro("processos").catch(() => ({ tela: "processos", consulta: null })),
    ]);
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

      <BarraFiltros
        tela="processos"
        caminhoBase="/processos"
        consultaAtual={consulta}
        salvos={salvos}
        ultimoFiltro={ultimo.consulta}
      />

      {processos.length === 0 ? (
        <div className="overflow-hidden rounded-lg border border-borda bg-superficie">
          <Vazio texto={algumFiltro ? "Nenhum processo com esses filtros." : "Nenhum processo cadastrado. Use \"Novo processo\" ou \"Importar\" para começar."} />
        </div>
      ) : (
        <ListaProcessosMassa processos={processos} usuarios={usuarios} />
      )}
      <p className="text-xs text-texto-suave">{processos.length} processo(s){processos.length === 300 ? " (mostrando os 300 primeiros; refine a busca)" : ""}.</p>
    </>
  );
}
