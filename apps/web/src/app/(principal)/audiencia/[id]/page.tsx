import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { notaRapida, prazoDaAudiencia, resultadoAudiencia } from "@/app/acoes";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, dinheiro, hojeLocal, hora, linkWhatsapp } from "@/lib/formato";

export const metadata: Metadata = { title: "Modo audiência" };

export default function ModoAudiencia({ params }: PageProps<"/audiencia/[id]">) {
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 text-[15px]">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

const botao = "rounded-lg border border-borda bg-superficie px-4 py-3 text-center font-medium hover:bg-fundo";

/** Modo audiência (backlog 294 e 297): ficha resumida, rota, notas rápidas e o resultado com os prazos que saíram. */
async function Conteudo({ params }: { params: PageProps<"/audiencia/[id]">["params"] }) {
  const { id } = await params;
  let a;
  try {
    a = await api.modoAudiencia(id);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const { evento: e, processo: p } = a;
  return (
    <>
      <div>
        <Link href="/audiencia" className="text-sm text-destaque hover:underline">← Audiências</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{e.titulo}</h1>
        <p className="text-texto-suave">{dataBr(dataLocal(e.inicio))} às {hora(e.inicio)}{e.modalidade === "virtual" ? " · virtual" : ""}</p>
        {e.endereco && <p className="mt-1">{e.endereco}</p>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {a.rota && <a href={a.rota.google} target="_blank" rel="noreferrer" className={botao}>Rota (Google Maps)</a>}
        {a.rota && <a href={a.rota.waze} target="_blank" rel="noreferrer" className={botao}>Rota (Waze)</a>}
        {e.link_sala && <a href={e.link_sala} target="_blank" rel="noreferrer" className={`${botao} col-span-2`}>Entrar na sala virtual</a>}
      </div>
      {p && (
        <Secao titulo={`Processo ${p.numero}`}>
          <div className="flex flex-col gap-1 px-4 py-3 text-sm">
            <p>{[p.classe, p.assunto].filter(Boolean).join(" · ")}</p>
            <p className="text-texto-suave">{[p.vara, p.juiz ? `Juiz(a) ${p.juiz}` : null, p.fase ? `fase ${p.fase}` : null].filter(Boolean).join(" · ")}</p>
            <p className="text-texto-suave">{[p.valor_causa ? `causa ${dinheiro(p.valor_causa)}` : null, p.risco ? `risco ${p.risco}` : null, p.chance_exito !== null ? `êxito ${p.chance_exito}%` : null, p.responsavel].filter(Boolean).join(" · ")}</p>
            <ul className="mt-2 flex flex-col gap-1">
              {(a.partes ?? []).map((x, i) => (
                <li key={i}>{x.eh_cliente ? <strong>{x.nome}</strong> : x.nome} <span className="text-xs text-texto-suave">· {x.polo}{x.eh_cliente ? " · cliente" : ""}</span>
                  {x.eh_cliente && (x.whatsapp || x.telefone) && <> · <a href={x.whatsapp ? linkWhatsapp(x.whatsapp) : `tel:${x.telefone}`} className="text-destaque underline">{x.whatsapp ? "WhatsApp" : "ligar"}</a></>}</li>
              ))}
            </ul>
            <Link href={`/processos/${p.id}`} className="mt-1 text-destaque underline">Ficha completa</Link>
          </div>
        </Secao>
      )}
      {p && (a.prazos?.length ?? 0) > 0 && (
        <Secao titulo="Prazos em aberto" contagem={a.prazos!.length}>
          <ul className="divide-y divide-borda text-sm">{a.prazos!.map((x) => <li key={x.id} className="px-4 py-2">{dataBr(x.vencimento)} · {x.descricao}</li>)}</ul>
        </Secao>
      )}
      {p && (a.andamentos?.length ?? 0) > 0 && (
        <details className="rounded-lg border border-borda bg-superficie px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium">Últimos andamentos</summary>
          <ul className="mt-2 flex flex-col gap-1">{a.andamentos!.map((x, i) => <li key={i}><span className="text-xs text-texto-suave">{dataBr(dataLocal(x.data_hora))}</span> {x.descricao}</li>)}</ul>
        </details>
      )}
      {p && (
        <Secao titulo="Nota rápida">
          <FormAcao acao={notaRapida} rotulo="Guardar nota" limparAoSalvar className="flex flex-col gap-2 px-4 py-3">
            <input type="hidden" name="processoId" value={p.id} />
            <label className="sr-only" htmlFor="au-nota">Nota</label>
            <textarea id="au-nota" name="nota" required rows={3} placeholder="Ex.: testemunha faltou; juiz pediu memoriais" className={campo} />
          </FormAcao>
          {(a.notas?.length ?? 0) > 0 && <ul className="border-t border-borda px-4 py-2 text-xs text-texto-suave">{a.notas!.slice(0, 3).map((n, i) => <li key={i}>{n.autor}, {hora(n.criado_em)}: {n.corpo}</li>)}</ul>}
        </Secao>
      )}
      <Secao titulo="Resultado">
        {e.resultado && <p className="px-4 pt-3 text-sm">Registrado{e.resultado_por ? ` por ${e.resultado_por}` : ""}: {e.resultado}</p>}
        <FormAcao acao={resultadoAudiencia} rotulo={e.resultado ? "Atualizar o resultado" : "Registrar o resultado"} className="flex flex-col gap-2 px-4 py-3">
          <input type="hidden" name="eventoId" value={e.id} />
          <label className="sr-only" htmlFor="au-res">Resultado</label>
          <textarea id="au-res" name="resultado" required rows={3} defaultValue={e.resultado ?? ""} placeholder="Ex.: acordo não houve; prazo de 15 dias para memoriais" className={campo} />
        </FormAcao>
        {p && (
          <FormAcao acao={prazoDaAudiencia} rotulo="Criar o prazo" limparAoSalvar className="grid grid-cols-2 gap-2 border-t border-borda px-4 py-3 text-sm">
            <input type="hidden" name="processoId" value={p.id} /><input type="hidden" name="dataPublicacao" value={hojeLocal()} />
            <div className="col-span-2"><label className={rotuloCampo} htmlFor="au-pd">Prazo que saiu na audiência</label><input id="au-pd" name="descricao" required placeholder="Memoriais" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="au-pq">Dias</label><input id="au-pq" name="quantidade" type="number" min={1} max={365} required defaultValue={15} className={campo} /></div>
            <div>
              <label className={rotuloCampo} htmlFor="au-pu">Contagem</label>
              <select id="au-pu" name="unidade" defaultValue="dias_uteis" className={campo}><option value="dias_uteis">dias úteis</option><option value="dias_corridos">dias corridos</option></select>
            </div>
            <p className="col-span-2 text-xs text-texto-suave">Conta a partir de hoje (intimação em audiência), com os feriados e o rito do processo. Confira na ficha.</p>
          </FormAcao>
        )}
      </Secao>
    </>
  );
}
