import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { descartarDocumentos, salvarRetencao } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, tipoDocumento } from "@/lib/formato";

export const metadata: Metadata = { title: "Retenção de documentos" };

export default function Retencao() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div>
        <Link href="/lgpd" className="text-sm text-destaque hover:underline">← LGPD</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Retenção por tipo de documento</h1>
        <p className="text-sm text-texto-suave">Quanto tempo guardar cada tipo, contando da criação ou do encerramento do processo. Passado o prazo, o descarte apaga o arquivo e guarda o registro (nome, tipo, hash, quem e quando).</p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

/** Retenção (backlog 277). */
async function Conteudo() {
  let r;
  try {
    r = await api.retencao();
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 403) return <ErroCarga mensagem="Esta tela é do sócio e da coordenação." />;
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <Secao titulo="Regras">
        <ul className="divide-y divide-borda">
          {r.tipos.map((t) => {
            const regra = r.regras.find((x) => x.tipo === t);
            return (
              <li key={t} className="px-4 py-2.5">
                <FormAcao acao={salvarRetencao} rotulo="Salvar" variante="secundario" className="flex flex-wrap items-end gap-2 text-sm">
                  <input type="hidden" name="tipo" value={t} />
                  <span className="w-48 self-center">{tipoDocumento(t)}</span>
                  <div><label className={rotuloCampo} htmlFor={`rt-a-${t}`}>Anos (vazio: sempre)</label><input id={`rt-a-${t}`} name="anos" type="number" min={1} max={100} defaultValue={regra?.anos ?? ""} className={`${campo} w-28`} /></div>
                  <div>
                    <label className={rotuloCampo} htmlFor={`rt-c-${t}`}>Contar a partir</label>
                    <select id={`rt-c-${t}`} name="contarDe" defaultValue={regra?.contar_de ?? "encerramento"} className={campo}>
                      <option value="encerramento">do encerramento do processo</option><option value="criacao">de quando foi guardado</option>
                    </select>
                  </div>
                </FormAcao>
              </li>
            );
          })}
        </ul>
      </Secao>
      <Secao titulo="Prazo vencido" contagem={r.vencidos.length}>
        {r.vencidos.length === 0 ? <Vazio texto="Nenhum documento passou do prazo de retenção." /> : (
          <FormAcao acao={descartarDocumentos} rotulo="Descartar os marcados" variante="perigo" className="flex flex-col gap-2 px-4 py-3 text-sm">
            <ul className="flex flex-col gap-1">
              {r.vencidos.map((d) => (
                <li key={d.id}><label className="flex items-center gap-2"><input type="checkbox" name="documentos" value={d.id} /> {d.nome_arquivo}
                  <span className="text-xs text-texto-suave">· {tipoDocumento(d.tipo)}{d.numero ? ` · ${d.numero}` : ""} · venceu em {dataBr(d.vence_em)}</span></label></li>
              ))}
            </ul>
            <div><label className={rotuloCampo} htmlFor="rt-conf">Digite DESCARTAR para confirmar (não tem volta)</label><input id="rt-conf" name="confirmacao" required className={`${campo} w-48`} /></div>
          </FormAcao>
        )}
      </Secao>
      <Secao titulo="Descartes registrados" contagem={r.descartes.length}>
        {r.descartes.length === 0 ? <Vazio texto="Nenhum descarte ainda." /> : (
          <ul className="divide-y divide-borda text-sm">{r.descartes.map((d, i) => <li key={i} className="px-4 py-2">{d.nome_arquivo} <span className="text-xs text-texto-suave">· {tipoDocumento(d.tipo)} · {d.regra} · {d.descartado_por}, {dataBr(dataLocal(d.descartado_em))}</span></li>)}</ul>
        )}
      </Secao>
    </>
  );
}
