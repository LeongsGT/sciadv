import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { guardarCalculo } from "@/app/acoes";
import { Carregando, Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi, type ResultadoCalculo } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, dinheiro, hojeLocal } from "@/lib/formato";
import { TabelaCalculo } from "./_resultado";

export const metadata: Metadata = { title: "Cálculos judiciais" };

const LINHAS = 6;

export default function Calculos({ searchParams }: PageProps<"/calculos">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Cálculos judiciais</h1>
        <p className="text-sm text-texto-suave">
          Atualização monetária (IPCA, INPC, IPCA-E, IGP-M ou SELIC, com os índices do Banco Central), juros, multa e honorários do
          art. 523 e sucumbência. Confira sempre o título judicial: ele manda nos índices e nos termos iniciais.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/calculos">["searchParams"] }) {
  const sp = await searchParams;
  const v = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const processoId = v("processoId");
  const parcelas = Array.from({ length: LINHAS }, (_, i) => ({ descricao: v(`d${i}`), valor: v(`v${i}`), data: v(`t${i}`) })).filter((p) => p.valor && p.data);
  const corpo = {
    parcelas, dataCalculo: v("dataCalculo") || hojeLocal(), correcao: v("correcao") || "ipca", juros: v("juros") || "simples",
    taxaJurosMensal: v("taxa") || "1", jurosDesde: v("jurosDesde"), multa523: v("multa523") === "on", honorariosCumprimento: v("honCumprimento") === "on",
    honorariosPercentual: v("honorarios"),
  };
  let resultado: ResultadoCalculo | null = null;
  let erro = "";
  if (parcelas.length) {
    try {
      resultado = (await api.simularCalculo(corpo)).resultado;
    } catch (e) {
      if (!(e instanceof ErroApi)) throw e;
      erro = e.message;
    }
  }
  const [salvos, processo] = await Promise.all([
    api.calculos(processoId || undefined).catch(() => []),
    processoId ? api.processo(processoId).catch(() => null) : Promise.resolve(null),
  ]);
  return (
    <>
      {processo && <p className="text-sm">Processo: <Link href={`/processos/${processoId}`} className="font-mono text-destaque hover:underline">{processo.numero_cnj}</Link></p>}
      <Secao titulo="Dados do cálculo">
        <form className="flex flex-col gap-3 px-4 py-3 text-sm" aria-label="Dados do cálculo">
          {processoId && <input type="hidden" name="processoId" value={processoId} />}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-xs">
              <thead><tr className="text-left"><th className="p-1">Parcela</th><th className="p-1">Valor (R$)</th><th className="p-1">Data (vencimento ou evento)</th></tr></thead>
              <tbody>
                {Array.from({ length: LINHAS }, (_, i) => (
                  <tr key={i}>
                    <td className="p-1"><input name={`d${i}`} defaultValue={v(`d${i}`)} aria-label={`Descrição da parcela ${i + 1}`} placeholder={i === 0 ? "Ex.: indenização" : ""} className={campo} /></td>
                    <td className="p-1"><input name={`v${i}`} defaultValue={v(`v${i}`)} inputMode="decimal" aria-label={`Valor da parcela ${i + 1}`} className={campo} /></td>
                    <td className="p-1"><input name={`t${i}`} defaultValue={v(`t${i}`)} type="date" aria-label={`Data da parcela ${i + 1}`} className={campo} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label className={rotuloCampo} htmlFor="dataCalculo">Data do cálculo</label><input id="dataCalculo" name="dataCalculo" type="date" defaultValue={corpo.dataCalculo} className={campo} /></div>
            <div>
              <label className={rotuloCampo} htmlFor="correcao">Correção monetária</label>
              <select id="correcao" name="correcao" defaultValue={corpo.correcao} className={campo}>
                <option value="ipca">IPCA</option><option value="inpc">INPC</option><option value="ipca_e">IPCA-E</option><option value="igpm">IGP-M</option>
                <option value="selic">SELIC (correção e juros juntos)</option><option value="nenhuma">Sem correção</option>
              </select>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="juros">Juros</label>
              <select id="juros" name="juros" defaultValue={corpo.juros} className={campo}>
                <option value="simples">Simples (taxa ao mês)</option><option value="selic_menos_ipca">SELIC − IPCA (Lei 14.905/2024)</option><option value="nenhum">Sem juros</option>
              </select>
            </div>
            <div><label className={rotuloCampo} htmlFor="taxa">Taxa de juros simples (% ao mês)</label><input id="taxa" name="taxa" inputMode="decimal" defaultValue={corpo.taxaJurosMensal} className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="jurosDesde">Juros desde (ex.: citação)</label><input id="jurosDesde" name="jurosDesde" type="date" defaultValue={corpo.jurosDesde} className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="honorarios">Honorários de sucumbência (%)</label><input id="honorarios" name="honorarios" inputMode="decimal" defaultValue={corpo.honorariosPercentual} className={campo} /></div>
          </div>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2"><input type="checkbox" name="multa523" defaultChecked={corpo.multa523} /> Multa de 10% (art. 523)</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="honCumprimento" defaultChecked={corpo.honorariosCumprimento} /> Honorários de 10% do cumprimento</label>
          </div>
          <button className="self-start rounded-md bg-destaque px-3 py-2 font-medium text-superficie">Calcular</button>
        </form>
      </Secao>
      {erro && <p role="alert" className="text-sm text-critico">{erro}</p>}
      {resultado && (
        <Secao titulo="Resultado">
          <div className="flex flex-col gap-3 px-4 py-3">
            <TabelaCalculo r={resultado} />
            <FormAcao acao={guardarCalculo} rotulo={processoId ? "Guardar no processo" : "Guardar"} pendente="Guardando…" className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="dados" value={JSON.stringify({ ...corpo, processoId: processoId || undefined })} />
              <div><label className={rotuloCampo} htmlFor="titulo">Título</label><input id="titulo" name="titulo" required defaultValue="Atualização do débito" className={campo} /></div>
            </FormAcao>
          </div>
        </Secao>
      )}
      <Secao titulo="Cálculos guardados" contagem={salvos.length}>
        <ul className="divide-y divide-borda text-sm">
          {salvos.map((c) => (
            <li key={c.id} className="flex flex-wrap justify-between gap-2 px-4 py-2">
              <Link href={`/calculos/${c.id}`} className="text-destaque hover:underline">{c.titulo}</Link>
              <span className="text-xs text-texto-suave">{dinheiro(c.total)} · {dataBr(dataLocal(c.criado_em))} · {c.criado_por}</span>
            </li>
          ))}
          {salvos.length === 0 && <li className="px-4 py-3 text-texto-suave">Nenhum ainda.</li>}
        </ul>
      </Secao>
    </>
  );
}
