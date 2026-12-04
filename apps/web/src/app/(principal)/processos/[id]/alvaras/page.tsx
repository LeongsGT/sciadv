import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { avancarAlvara, criarAlvara } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { type Alvara, api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dinheiro } from "@/lib/formato";

export const metadata: Metadata = { title: "Alvarás do processo" };

const STATUS: Record<Alvara["status"], string> = { pedido: "Pedido", expedido: "Expedido", levantado: "Levantado, falta repassar", repassado: "Repassado", cancelado: "Cancelado" };

export default function AlvarasPagina({ params }: PageProps<"/processos/[id]/alvaras">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

/** A próxima etapa de cada alvará, com só os campos que ela pede. */
function Proxima({ a }: { a: Alvara }) {
  const id = <><input type="hidden" name="id" value={a.id} /></>;
  if (a.status === "pedido") return (
    <div className="flex flex-wrap gap-3">
      <FormAcao acao={avancarAlvara} rotulo="Marcar expedido" variante="secundario" className="flex flex-wrap items-end gap-2">
        {id}<input type="hidden" name="etapa" value="expedido" />
        <div><label className={rotuloCampo} htmlFor={`exp-${a.id}`}>Expedido em</label><input id={`exp-${a.id}`} name="expedidoEm" type="date" className={campo} /></div>
        <div><label className={rotuloCampo} htmlFor={`num-${a.id}`}>Número do alvará</label><input id={`num-${a.id}`} name="numeroAlvara" maxLength={80} className={campo} /></div>
      </FormAcao>
      <Levantar a={a} />
      <FormAcao acao={avancarAlvara} rotulo="Cancelar" variante="perigo" className="flex items-end">{id}<input type="hidden" name="etapa" value="cancelar" /></FormAcao>
    </div>
  );
  if (a.status === "expedido") return (
    <div className="flex flex-wrap gap-3">
      <Levantar a={a} />
      <FormAcao acao={avancarAlvara} rotulo="Cancelar" variante="perigo" className="flex items-end">{id}<input type="hidden" name="etapa" value="cancelar" /></FormAcao>
    </div>
  );
  if (a.status === "levantado") return (
    <FormAcao acao={avancarAlvara} rotulo={`Registrar repasse de ${dinheiro(a.repasse_valor)}`} className="flex flex-wrap items-end gap-2">
      {id}<input type="hidden" name="etapa" value="repassado" />
      <div><label className={rotuloCampo} htmlFor={`rep-${a.id}`}>Repassado em</label><input id={`rep-${a.id}`} name="repassadoEm" type="date" className={campo} /></div>
    </FormAcao>
  );
  return null;
}

function Levantar({ a }: { a: Alvara }) {
  return (
    <FormAcao acao={avancarAlvara} rotulo="Registrar levantamento" className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={a.id} /><input type="hidden" name="etapa" value="levantado" />
      <div><label className={rotuloCampo} htmlFor={`lev-${a.id}`}>Valor levantado</label><input id={`lev-${a.id}`} name="valorLevantado" required inputMode="decimal" placeholder="0,00" className={campo} /></div>
      <div><label className={rotuloCampo} htmlFor={`levd-${a.id}`}>Em</label><input id={`levd-${a.id}`} name="levantadoEm" type="date" className={campo} /></div>
      <div><label className={rotuloCampo} htmlFor={`hon-${a.id}`}>Honorários (%)</label><input id={`hon-${a.id}`} name="honorariosPercentual" inputMode="decimal" defaultValue={a.honorarios_percentual ?? ""} className={`${campo} w-24`} /></div>
    </FormAcao>
  );
}

/** Alvarás e levantamentos (backlog 249). */
async function Conteudo({ params }: { params: PageProps<"/processos/[id]/alvaras">["params"] }) {
  const { id } = await params;
  let alvaras;
  try {
    alvaras = await api.alvaras(id);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <div>
        <Link href={`/processos/${id}`} className="text-sm text-destaque hover:underline">← Processo</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Alvarás e levantamentos</h1>
        <p className="text-sm text-texto-suave">No levantamento, os honorários saem do valor e entram no financeiro como recebidos; o resto fica a repassar ao cliente.</p>
      </div>
      <Secao titulo="Alvarás" contagem={alvaras.length}>
        {alvaras.length === 0 ? <Vazio texto="Nenhum alvará neste processo." /> : (
          <ul className="divide-y divide-borda text-sm">
            {alvaras.map((a) => (
              <li key={a.id} className="flex flex-col gap-2 px-4 py-3">
                <p><span className="font-medium">{a.descricao}</span> · <span className={a.status === "levantado" ? "text-atencao" : "text-texto-suave"}>{STATUS[a.status]}</span></p>
                <p className="text-xs text-texto-suave">
                  {[`pedido em ${dataBr(a.pedido_em)}${a.valor_pedido ? ` (${dinheiro(a.valor_pedido)})` : ""}`, a.expedido_em ? `expedido em ${dataBr(a.expedido_em)}${a.numero_alvara ? ` nº ${a.numero_alvara}` : ""}` : null,
                    a.levantado_em ? `levantado ${dinheiro(a.valor_levantado)} em ${dataBr(a.levantado_em)}: honorários ${dinheiro(a.honorarios_valor)}, cliente ${dinheiro(a.repasse_valor)}` : null,
                    a.repassado_em ? `repassado em ${dataBr(a.repassado_em)}` : null, a.cliente].filter(Boolean).join(" · ")}
                </p>
                <Proxima a={a} />
              </li>
            ))}
          </ul>
        )}
        <details className="border-t border-borda px-4 py-3" open={alvaras.length === 0}>
          <summary className="cursor-pointer text-sm font-medium text-destaque">+ Novo alvará</summary>
          <FormAcao acao={criarAlvara} rotulo="Registrar" limparAoSalvar className="mt-3 grid gap-3 sm:grid-cols-4">
            <input type="hidden" name="processoId" value={id} />
            <div className="sm:col-span-4"><label className={rotuloCampo} htmlFor="a-desc">Descrição</label><input id="a-desc" name="descricao" required minLength={3} maxLength={300} placeholder="Levantamento do depósito judicial" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="a-valor">Valor pedido</label><input id="a-valor" name="valorPedido" inputMode="decimal" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="a-data">Pedido em</label><input id="a-data" name="pedidoEm" type="date" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="a-hon">Honorários (%)</label><input id="a-hon" name="honorariosPercentual" inputMode="decimal" placeholder="30" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="a-obs">Observação</label><input id="a-obs" name="observacao" maxLength={1000} className={campo} /></div>
          </FormAcao>
        </details>
      </Secao>
    </>
  );
}
