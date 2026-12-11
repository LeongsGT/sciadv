import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BarraFiltros } from "@/components/barra-filtros";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { api, type ClienteResumo, ErroApi, type FiltroSalvo } from "@/lib/api";
import { documentoBr, telefoneBr } from "@/lib/formato";
import { termo as termoTela } from "@/lib/vocabulario";

export const metadata: Metadata = { title: "Clientes" };

export default function Clientes({ searchParams }: PageProps<"/clientes">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Suspense fallback={<h1 className="text-2xl font-semibold tracking-tight">Clientes</h1>}><Titulo /></Suspense>
        <div className="flex flex-wrap gap-2">
          <Link href="/captacao" className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Captação</Link>
          <Link href="/contatos" className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Contatos</Link>
          <Link href="/clientes/importar" className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Importar planilha</Link>
          <Link href="/clientes/novo" className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie"><Suspense fallback="Novo cliente"><Termo chave="novoCliente" /></Suspense></Link>
        </div>
      </div>
      <Suspense fallback={<Carregando />}>
        <Lista searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** Título conforme o modo do escritório: "Clientes", ou "Áreas da empresa" no jurídico interno (397). */
async function Titulo() {
  const eu = await api.eu().catch(() => null);
  return <h1 className="text-2xl font-semibold tracking-tight">{termoTela("clientes", eu?.juridicoInterno)}</h1>;
}

async function Termo({ chave }: { chave: Parameters<typeof termoTela>[0] }) {
  const eu = await api.eu().catch(() => null);
  return <>{termoTela(chave, eu?.juridicoInterno)}</>;
}

async function Lista({ searchParams }: { searchParams: PageProps<"/clientes">["searchParams"] }) {
  const { busca, inativos } = await searchParams;
  const termo = typeof busca === "string" ? busca : undefined;
  const comInativos = inativos === "sim";
  let clientes: ClienteResumo[];
  let salvos: FiltroSalvo[];
  let ultimo: { consulta: string | null };
  try {
    [clientes, salvos, ultimo] = await Promise.all([
      api.clientes(termo, comInativos),
      api.filtrosSalvos("clientes").catch(() => []),
      api.ultimoFiltro("clientes").catch(() => ({ tela: "clientes", consulta: null })),
    ]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const params = new URLSearchParams();
  if (termo) params.set("busca", termo);
  if (comInativos) params.set("inativos", "sim");
  const consulta = params.toString();
  return (
    <>
      <form className="flex flex-wrap gap-2" role="search">
        <label htmlFor="busca" className="sr-only">Buscar por nome, CPF/CNPJ ou e-mail</label>
        <input id="busca" name="busca" defaultValue={termo} placeholder="Nome, CPF/CNPJ ou e-mail"
               className="min-w-0 flex-1 rounded-md border border-borda bg-superficie px-3 py-2 text-sm outline-none focus:border-destaque" />
        <label className="flex items-center gap-1.5 text-sm text-texto-suave">
          <input type="checkbox" name="inativos" value="sim" defaultChecked={comInativos} /> incluir inativos
        </label>
        <button className="rounded-md border border-borda bg-superficie px-4 py-2 text-sm hover:bg-fundo">Buscar</button>
      </form>
      <BarraFiltros tela="clientes" caminhoBase="/clientes" consultaAtual={consulta} salvos={salvos} ultimoFiltro={ultimo.consulta} />
      <div className="overflow-hidden rounded-lg border border-borda bg-superficie">
        {clientes.length === 0 ? (
          <Vazio texto={termo ? `Nenhum cliente encontrado para "${termo}".` : "Nenhum cliente cadastrado. Use \"Novo cliente\" para começar."} />
        ) : (
          <ul className="divide-y divide-borda">
            {clientes.map((c) => (
              <li key={c.id}>
                <Link href={`/clientes/${c.id}`} className="flex flex-col gap-1 px-4 py-3 hover:bg-fundo sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {c.nome}
                      {!c.ativo && <span className="ml-2 rounded bg-fundo px-1.5 py-0.5 text-[11px] text-texto-suave">inativo</span>}
                    </p>
                    <p className="truncate text-xs text-texto-suave">
                      {[c.tipo === "juridica" ? "PJ" : "PF", c.documento ? documentoBr(c.documento) : null,
                        c.whatsapp || c.telefone ? telefoneBr(c.whatsapp || c.telefone) : null, c.email,
                        c.cidade ? `${c.cidade}${c.uf ? `/${c.uf}` : ""}` : null].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <p className="shrink-0 text-xs text-texto-suave">
                    {c.processos_ativos ? `${c.processos_ativos} processo(s) ativo(s)` : "sem processos ativos"}
                    {c.prazos_abertos > 0 && ` · ${c.prazos_abertos} prazo(s)`}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
