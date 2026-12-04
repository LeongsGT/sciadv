import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AcertoLeitura } from "@/components/prazos3";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { CaixaParaTriar } from "@/components/intimacoes";
import { api, ErroApi, type EstatisticasIntimacoes, type IntimacaoResumo } from "@/lib/api";
import { acaoTriagem, dataBr, dataLocal, hora, CLASSIFICACAO_INTIMACAO, tomClassificacao } from "@/lib/formato";

export const metadata: Metadata = { title: "Intimações" };

export default function Intimacoes({ searchParams }: PageProps<"/intimacoes">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Caixa searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Caixa({ searchParams }: { searchParams: PageProps<"/intimacoes">["searchParams"] }) {
  const { caixa } = await searchParams;
  const triadas = caixa === "triadas";
  let itens: IntimacaoResumo[];
  try {
    itens = await api.intimacoes(triadas ? "triadas" : "pendentes");
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Intimações</h1>
        <div className="flex overflow-hidden rounded-md border border-borda text-sm">
          <Link href="/intimacoes" className={`px-3 py-1.5 ${!triadas ? "bg-destaque text-superficie" : "bg-superficie hover:bg-fundo"}`}>Para triar</Link>
          <Link href="/intimacoes?caixa=triadas" className={`px-3 py-1.5 ${triadas ? "bg-destaque text-superficie" : "bg-superficie hover:bg-fundo"}`}>Triadas</Link>
        </div>
      </div>
      {!triadas && <p className="text-sm text-texto-suave">Abra cada intimação para criar o prazo, vincular ao processo ou arquivar como ciência. A meta é zerar a caixa todo dia.</p>}

      {!triadas && itens.length > 0 && <CaixaParaTriar itens={itens} />}
      {(triadas || itens.length === 0) && <div className="overflow-hidden rounded-lg border border-borda bg-superficie">
        {itens.length === 0 ? (
          <Vazio texto={triadas ? "Nenhuma intimação triada ainda." : "Caixa zerada. Nenhuma intimação para triar."} />
        ) : (
          <ul className="divide-y divide-borda">
            {itens.map((i) => (
              <li key={i.id}>
                <Link href={`/intimacoes/${i.id}`} className="block px-4 py-3 hover:bg-fundo">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-texto-suave">
                    <span>{dataBr(i.data_disponibilizacao)}</span>
                    {i.numero_cnj && <span className="font-mono">{i.numero_cnj}</span>}
                    {i.classificacao && CLASSIFICACAO_INTIMACAO[i.classificacao] && (
                  <span className={`rounded px-1.5 py-0.5 ${tomClassificacao(i.classificacao)}`} title={i.classificacao_origem === "ia" ? "Classificada pelo assistente de IA" : "Classificada automaticamente pelo texto"}>
                    {CLASSIFICACAO_INTIMACAO[i.classificacao]}
                  </span>
                )}
                    {i.status === "verificar" && <span className="rounded bg-atencao-fundo px-1.5 py-0.5 text-atencao">verificar: possível homônimo</span>}
                    {!i.processo_id && i.status !== "verificar" && !triadas && <span className="rounded bg-atencao-fundo px-1.5 py-0.5 text-atencao">fora da carteira</span>}
                    {triadas && <span>{acaoTriagem(i.acao)} · {i.triada_por}</span>}
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm">{i.resumo}</p>
                  {i.orgao && <p className="mt-0.5 text-xs text-texto-suave">{i.orgao}</p>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>}
      <Suspense fallback={null}>
        <SaudeCaptura />
      </Suspense>
      <Suspense fallback={null}>
        <AcertoLeitura />
      </Suspense>
    </>
  );
}

/** Recebidas por dia (14 dias) e situação de cada OAB e nome monitorado (backlog 49). */
async function SaudeCaptura() {
  let e: EstatisticasIntimacoes;
  try {
    e = await api.estatisticasIntimacoes();
  } catch {
    return null;
  }
  const maximo = Math.max(1, ...e.dias.map((d) => d.recebidas));
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="rounded-lg border border-borda bg-superficie p-4">
        <h2 className="text-sm font-semibold">Recebidas nos últimos 14 dias</h2>
        <div className="mt-3 flex h-24 items-end gap-1" role="img" aria-label={`Intimações por dia: ${e.dias.map((d) => `${dataBr(d.dia)} ${d.recebidas}`).join(", ")}`}>
          {e.dias.map((d) => (
            <div key={d.dia} className="flex flex-1 flex-col items-center gap-1" title={`${dataBr(d.dia)}: ${d.recebidas}`}>
              <div className="w-full rounded-t bg-destaque/70" style={{ height: `${Math.max(2, (d.recebidas / maximo) * 80)}px` }} />
              <span className="text-[9px] text-texto-suave">{d.dia.slice(8)}</span>
            </div>
          ))}
        </div>
      </section>
      <section className="rounded-lg border border-borda bg-superficie p-4">
        <h2 className="text-sm font-semibold">Captura do DJEN</h2>
        {e.fontes.length === 0 ? <p className="mt-2 text-sm text-texto-suave">Nenhuma OAB ou nome monitorado. Cadastre em Configurações.</p> : (
          <ul className="mt-2 flex flex-col gap-1.5 text-sm">
            {e.fontes.map((f) => (
              <li key={`${f.tipo}-${f.rotulo}`} className="flex flex-wrap items-baseline gap-x-2">
                <span className={`h-2 w-2 shrink-0 rounded-full ${!f.monitorar ? "bg-texto-suave" : f.falhas_seguidas ? "bg-critico" : f.ultima_captura_em ? "bg-ok" : "bg-atencao"}`} />
                <span className="font-medium">{f.tipo === "oab" ? `OAB ${f.rotulo}` : f.rotulo}</span>
                <span className="text-xs text-texto-suave">
                  {!f.monitorar ? "pausada" : f.falhas_seguidas ? `${f.falhas_seguidas} falha(s) seguida(s)` : f.ultima_captura_em ? `última busca ${dataBr(dataLocal(f.ultima_captura_em))} ${hora(f.ultima_captura_em)}` : "ainda não buscada"}
                </span>
              </li>
            ))}
          </ul>
        )}
        <Link href="/configuracoes" className="mt-2 inline-block text-xs text-destaque hover:underline">Gerenciar OABs e nomes</Link>
      </section>
    </div>
  );
}
