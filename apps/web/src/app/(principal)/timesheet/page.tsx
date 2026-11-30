import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { excluirApontamento, lancarHoras } from "@/app/acoes";
import { BotaoCronometro } from "@/components/cronometro";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { api, ErroApi, type Eu, type ProcessoResumo, type Timesheet, type TotalHoras, type Usuario } from "@/lib/api";
import { dataBr, hojeLocal } from "@/lib/formato";

export const metadata: Metadata = { title: "Horas" };

/** 90 → "1h30". */
const horas = (min: number) => `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;

export default function PaginaTimesheet({ searchParams }: PageProps<"/timesheet">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <h1 className="text-2xl font-semibold tracking-tight">Horas trabalhadas</h1>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/timesheet">["searchParams"] }) {
  const sp = await searchParams;
  await connection();
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
  const filtro = { de: um(sp.de), ate: um(sp.ate), usuarioId: um(sp.usuarioId) };
  let t: Timesheet, eu: Eu, usuarios: Usuario[], processos: ProcessoResumo[];
  try {
    [t, eu, usuarios, processos] = await Promise.all([api.timesheet(filtro), api.eu(), api.usuarios(), api.processos()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const equipe = eu.permissoes.includes("relatorios");
  const planilha = `/planilhas/timesheet?${new URLSearchParams(Object.entries({ ...filtro, de: t.de, ate: t.ate }).filter((x): x is [string, string] => !!x[1]))}`;

  return (
    <>
      <Secao titulo="Lançar horas">
        <div className="px-4 py-3">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-texto-suave">
            <span>Prefere cronometrar? Ligue o cronômetro aqui ou no cartão da tarefa (▶):</span>
            <BotaoCronometro rotulo="Ligar cronômetro" />
          </div>
          <FormAcao acao={lancarHoras} rotulo="Lançar" limparAoSalvar className="grid gap-3 sm:grid-cols-6">
            <div>
              <label className={rotuloCampo} htmlFor="h-data">Data</label>
              <input id="h-data" name="data" type="date" required defaultValue={hojeLocal()} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="h-tempo">Tempo</label>
              <input id="h-tempo" name="tempo" required placeholder="1:30" className={campo} />
            </div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="h-proc">Processo</label>
              <select id="h-proc" name="processoId" className={campo}>
                <option value="">Sem processo (interno)</option>
                {processos.map((p) => <option key={p.id} value={p.id}>{p.numero_cnj} · {p.clientes ?? p.classe ?? ""}</option>)}
              </select>
            </div>
            <label className="flex items-end gap-2 pb-2 text-sm sm:col-span-2"><input type="checkbox" name="faturavel" defaultChecked /> Faturável ao cliente</label>
            <div className="sm:col-span-6">
              <label className={rotuloCampo} htmlFor="h-desc">O que foi feito</label>
              <input id="h-desc" name="descricao" maxLength={500} placeholder="Ex.: elaboração da contestação" className={campo} />
            </div>
          </FormAcao>
          <p className="mt-2 text-xs text-texto-suave">Tempo: 1:30, 45min ou 2 (horas).</p>
        </div>
      </Secao>

      <form className="flex flex-wrap items-end gap-3 rounded-lg border border-borda bg-superficie p-4">
        <div>
          <label className={rotuloCampo} htmlFor="f-de">De</label>
          <input id="f-de" name="de" type="date" defaultValue={t.de} className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="f-ate">Até</label>
          <input id="f-ate" name="ate" type="date" defaultValue={t.ate} className={campo} />
        </div>
        {equipe && (
          <div>
            <label className={rotuloCampo} htmlFor="f-pessoa">Pessoa</label>
            <select id="f-pessoa" name="usuarioId" defaultValue={filtro.usuarioId ?? ""} className={campo}>
              <option value="">Equipe toda</option>
              {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
            </select>
          </div>
        )}
        <button className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Filtrar</button>
        <a href={planilha} className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Baixar planilha do Excel</a>
        <p className="ml-auto text-sm">
          Total <strong className="font-mono">{horas(t.total)}</strong> · faturável <strong className="font-mono">{horas(t.faturavel)}</strong>
        </p>
      </form>

      <div className={`grid gap-5 ${equipe ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
        {equipe && <Totais titulo="Por advogado" linhas={t.porPessoa} />}
        <Totais titulo="Por cliente" linhas={t.porCliente} />
        <Totais titulo="Por processo" linhas={t.porProcesso} link={(id) => (id === "—" ? null : `/processos/${id}`)} />
      </div>

      <Secao titulo={`Lançamentos · ${dataBr(t.de)} a ${dataBr(t.ate)}`} contagem={t.itens.length}>
        {t.itens.length === 0 ? (
          <p className="px-4 py-6 text-sm text-texto-suave">Nenhuma hora lançada no período.</p>
        ) : (
          <ul className="divide-y divide-borda">
            {t.itens.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm">
                <span className="w-20 shrink-0 text-xs text-texto-suave">{dataBr(i.data)}</span>
                <span className="w-14 shrink-0 font-mono">{horas(i.minutos ?? 0)}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate">{i.descricao ?? i.tarefa ?? "Sem descrição"}{!i.faturavel && <span className="ml-1 text-xs text-texto-suave">· não faturável</span>}</p>
                  <p className="truncate text-xs text-texto-suave">
                    {[equipe ? i.usuario : null, i.cliente, i.numero_cnj, i.tarefa && i.descricao ? `tarefa: ${i.tarefa}` : null].filter(Boolean).join(" · ") || "Interno"}
                  </p>
                </div>
                {i.meu && (
                  <FormAcao acao={excluirApontamento} rotulo="Excluir" pendente="…" variante="secundario" className="flex items-center gap-2">
                    <input type="hidden" name="id" value={i.id} />
                  </FormAcao>
                )}
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </>
  );
}

function Totais({ titulo, linhas, link }: { titulo: string; linhas: TotalHoras[]; link?: (id: string) => string | null }) {
  return (
    <Secao titulo={titulo}>
      {linhas.length === 0 ? <p className="px-4 py-3 text-sm text-texto-suave">—</p> : (
        <ul className="divide-y divide-borda text-sm">
          {linhas.slice(0, 12).map((l) => {
            const href = link?.(l.id);
            return (
              <li key={l.id} className="flex items-center justify-between gap-2 px-4 py-1.5">
                {href ? <Link href={href} className="truncate font-mono text-xs text-destaque hover:underline">{l.nome}</Link> : <span className="truncate">{l.nome}</span>}
                <span className="shrink-0 font-mono">{horas(l.minutos)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </Secao>
  );
}
