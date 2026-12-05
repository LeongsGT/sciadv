import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { apagarHonorarioFase, criarHonorarioFase, faturarHonorarioFase } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, dinheiro } from "@/lib/formato";

export const metadata: Metadata = { title: "Honorários por fase" };

export default function HonorariosFasePagina({ params }: PageProps<"/processos/[id]/honorarios-fase">) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

/** Honorários por fase (backlog 258): a parcela vira receita quando o processo entra na fase. */
async function Conteudo({ params }: { params: PageProps<"/processos/[id]/honorarios-fase">["params"] }) {
  const { id } = await params;
  let h;
  try {
    h = await api.honorariosFase(id);
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 403) return <ErroCarga mensagem="Os honorários são do financeiro: só sócios e coordenação veem." />;
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <div>
        <Link href={`/processos/${id}`} className="text-sm text-destaque hover:underline">← Processo</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Honorários por fase</h1>
        <p className="text-sm text-texto-suave">Fase atual do processo: <strong>{h.faseAtual ?? "não informada"}</strong>. Quando a fase do processo passar a conter o nome da fase da parcela (sem diferença de acento ou maiúscula), a receita é lançada em A receber e quem cadastrou é avisado.</p>
      </div>
      <Secao titulo="Parcelas" contagem={h.parcelas.length}>
        {h.parcelas.length === 0 ? <Vazio texto="Nenhuma parcela por fase." /> : (
          <ul className="divide-y divide-borda text-sm">
            {h.parcelas.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <span><span className="font-medium">{p.descricao}</span> · fase &quot;{p.fase}&quot; · <span className="font-mono">{dinheiro(p.valor)}</span>
                  <span className="block text-xs text-texto-suave">{p.faturado_em ? `lançada em ${dataBr(dataLocal(p.faturado_em))}, vence ${dataBr(p.vencimento)}${p.pago_em ? `, paga em ${dataBr(p.pago_em)}` : ""}` : `aguardando a fase; vence ${p.prazo_dias} dia(s) depois`}</span></span>
                {!p.faturado_em && (
                  <span className="flex gap-2">
                    <FormAcao acao={faturarHonorarioFase} rotulo="Lançar agora" variante="secundario" className="flex items-center gap-2 text-xs"><input type="hidden" name="id" value={p.id} /></FormAcao>
                    <FormAcao acao={apagarHonorarioFase} rotulo="Remover" variante="perigo" className="flex items-center gap-2 text-xs"><input type="hidden" name="id" value={p.id} /></FormAcao>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        <details className="border-t border-borda px-4 py-3" open={h.parcelas.length === 0}>
          <summary className="cursor-pointer text-sm font-medium text-destaque">+ Nova parcela por fase</summary>
          <FormAcao acao={criarHonorarioFase} rotulo="Cadastrar" limparAoSalvar className="mt-3 grid gap-3 text-sm sm:grid-cols-4">
            <input type="hidden" name="processoId" value={id} />
            <div><label className={rotuloCampo} htmlFor="hf-fase">Fase</label><input id="hf-fase" name="fase" required maxLength={100} placeholder="recursal" className={campo} /></div>
            <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="hf-desc">Descrição</label><input id="hf-desc" name="descricao" required maxLength={200} placeholder="Parcela do recurso" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="hf-valor">Valor</label><input id="hf-valor" name="valor" required inputMode="decimal" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="hf-prazo">Vence em (dias)</label><input id="hf-prazo" name="prazoDias" type="number" min={0} max={120} defaultValue={10} className={campo} /></div>
          </FormAcao>
        </details>
      </Secao>
    </>
  );
}
