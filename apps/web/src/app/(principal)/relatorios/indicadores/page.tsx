import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { area, dinheiro } from "@/lib/formato";

export const metadata: Metadata = { title: "Indicadores" };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

export default function IndicadoresPagina({ searchParams }: PageProps<"/relatorios/indicadores">) {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/relatorios" className="text-sm text-destaque hover:underline">← Relatórios</Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Indicadores</h1>
        </div>
        <Link href="/jurimetria" className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Jurimetria e painel do sócio</Link>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** Painel por área (261), tempo por fase e parados (262) e jurimetria (265). */
async function Conteudo({ searchParams }: { searchParams: PageProps<"/relatorios/indicadores">["searchParams"] }) {
  const q = await searchParams;
  let a, f, j;
  try {
    [a, f, j] = await Promise.all([api.indicadoresAreas(um(q.de), um(q.ate)), api.indicadoresFases(um(q.dias)), api.jurimetria()]);
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 403) return <ErroCarga mensagem="Os indicadores são para quem tem a permissão de relatórios." />;
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <Secao titulo="Por área">
        <form className="flex flex-wrap items-end gap-2 px-4 pt-3 text-sm" aria-label="Período dos indicadores por área">
          <div><label className={rotuloCampo} htmlFor="ia-de">De</label><input id="ia-de" name="de" type="date" defaultValue={a.de} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="ia-ate">Até</label><input id="ia-ate" name="ate" type="date" defaultValue={a.ate} className={campo} /></div>
          <button className="rounded-md border border-borda px-3 py-2 hover:bg-fundo">Filtrar</button>
        </form>
        {a.areas.length === 0 ? <Vazio texto="Sem processos na carteira." /> : (
          <table className="mt-2 w-full text-sm">
            <thead><tr className="text-left text-xs text-texto-suave">
              <th className="px-4 py-2 font-normal">Área</th><th className="px-2 py-2 text-right font-normal">Carteira ativa</th><th className="px-2 py-2 text-right font-normal">Entradas</th>
              <th className="px-2 py-2 text-right font-normal">Encerrados</th><th className="px-2 py-2 text-right font-normal">Êxito</th><th className="px-2 py-2 text-right font-normal">Tempo médio</th>
              <th className="px-4 py-2 text-right font-normal">Valor das causas</th>
            </tr></thead>
            <tbody className="divide-y divide-borda">
              {a.areas.map((x) => (
                <tr key={x.area}>
                  <td className="px-4 py-1.5">{x.area === "sem_area" ? "Sem área" : area(x.area)}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{x.carteira}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{x.entradas}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{x.encerrados}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{x.exito === null ? "—" : `${x.exito}%`}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{x.tempo_medio_dias === null ? "—" : `${x.tempo_medio_dias} d`}</td>
                  <td className="px-4 py-1.5 text-right font-mono">{dinheiro(x.valor_causa)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="px-4 py-2 text-xs text-texto-suave">Entradas e encerramentos no período. Tempo médio: do cadastro ao encerramento, dos encerrados no período. Êxito do ponto de vista do cliente.</p>
      </Secao>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Secao titulo="Tempo em cada fase">
          {f.fases.length === 0 ? <Vazio texto="Informe a fase na ficha dos processos: o histórico começa a contar daí." /> : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-texto-suave"><th className="px-4 py-2 font-normal">Fase</th><th className="px-2 py-2 text-right font-normal">Agora</th><th className="px-2 py-2 text-right font-normal">Passaram</th><th className="px-4 py-2 text-right font-normal">Mediana</th></tr></thead>
              <tbody className="divide-y divide-borda">
                {f.fases.map((x) => <tr key={x.fase}><td className="px-4 py-1.5">{x.fase}</td><td className="px-2 py-1.5 text-right font-mono">{x.agora}</td><td className="px-2 py-1.5 text-right font-mono">{x.passagens}</td><td className="px-4 py-1.5 text-right font-mono">{x.mediana_dias} d</td></tr>)}
              </tbody>
            </table>
          )}
        </Secao>
        <Secao titulo={`Parados há mais de ${f.dias} dias`} contagem={f.parados.length}>
          <form className="flex items-end gap-2 px-4 pt-3 text-sm" aria-label="Dias sem movimento">
            <div><label className={rotuloCampo} htmlFor="ia-dias">Dias sem movimento</label><input id="ia-dias" name="dias" type="number" min={15} max={720} defaultValue={f.dias} className={`${campo} w-28`} /></div>
            <button className="rounded-md border border-borda px-3 py-2 hover:bg-fundo">Ver</button>
          </form>
          {f.paradosPorFase.length > 0 && <p className="px-4 pt-2 text-xs text-texto-suave">Por fase: {f.paradosPorFase.map((x) => `${x.fase} (${x.processos})`).join(", ")}</p>}
          {f.parados.length === 0 ? <Vazio texto="Nenhum processo parado nesse tempo." /> : (
            <ul className="divide-y divide-borda text-sm">
              {f.parados.slice(0, 30).map((x) => (
                <li key={x.id} className="flex justify-between gap-2 px-4 py-1.5">
                  <Link href={`/processos/${x.id}`} className="font-mono underline">{x.numero}</Link>
                  <span className="text-xs text-texto-suave">{x.dias} dias · {x.fase ?? "sem fase"} · {x.responsavel ?? "sem responsável"}</span>
                </li>
              ))}
            </ul>
          )}
        </Secao>
      </div>

      <Secao titulo="Jurimetria: tempo até a sentença por vara">
        {j.varas.filter((v) => v.com_sentenca > 0).length === 0 ? <Vazio texto="Ainda não há sentenças nos andamentos dos processos." /> : (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-texto-suave"><th className="px-4 py-2 font-normal">Vara</th><th className="px-2 py-2 text-right font-normal">Com sentença</th><th className="px-2 py-2 text-right font-normal">Mediana</th><th className="px-2 py-2 text-right font-normal">Média</th><th className="px-4 py-2 text-right font-normal">Menor e maior</th></tr></thead>
            <tbody className="divide-y divide-borda">
              {j.varas.filter((v) => v.com_sentenca > 0).map((v) => (
                <tr key={`${v.vara}-${v.tribunal}`}>
                  <td className="px-4 py-1.5">{v.vara}{v.tribunal ? <span className="text-xs text-texto-suave"> · {v.tribunal}</span> : null}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{v.com_sentenca} de {v.processos}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{v.mediana_dias} d</td>
                  <td className="px-2 py-1.5 text-right font-mono">{v.media_dias} d</td>
                  <td className="px-4 py-1.5 text-right font-mono text-xs">{v.menor_dias} a {v.maior_dias} d</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="px-4 py-2 text-xs text-texto-suave">{j.observacao}</p>
      </Secao>
    </>
  );
}
