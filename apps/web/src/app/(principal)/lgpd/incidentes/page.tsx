import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { atualizarIncidente, registrarIncidente, salvarEncarregado } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, hora } from "@/lib/formato";

export const metadata: Metadata = { title: "Incidentes de segurança" };

const PASSOS = [
  "Conter: encerre as sessões de quem foi afetado (Equipe › pessoa), troque senhas, desligue o acesso de fora e, se preciso, ponha o sistema em manutenção.",
  "Registrar aqui o que se sabe: quando soube, o que aconteceu, que dados e quantas pessoas.",
  "Avaliar o risco: dados de processos, documentos pessoais e dados financeiros costumam ser risco relevante.",
  "Comunicar à ANPD (formulário no site da ANPD) e aos titulares em até 3 dias úteis do conhecimento, se o risco for relevante. Use os rascunhos abaixo.",
  "Guardar as provas: exporte a auditoria do período (Segurança do escritório) e anote as medidas tomadas.",
  "Encerrar com o que mudou para não acontecer de novo.",
];

export default function Incidentes() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div>
        <Link href="/lgpd" className="text-sm text-destaque hover:underline">← LGPD</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Plano de resposta a incidentes</h1>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

/** Plano de resposta, registro e comunicação de incidentes (backlog 280). */
async function Conteudo() {
  let r;
  try {
    r = await api.incidentes();
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 403) return <ErroCarga mensagem="Esta tela é do sócio e da coordenação." />;
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const abertos = r.incidentes.filter((i) => !i.encerrado_em);
  const comunicados = await Promise.all(abertos.map((i) => api.comunicadosIncidente(i.id).catch(() => null)));
  return (
    <>
      <Secao titulo="O que fazer">
        <ol className="list-decimal space-y-1 py-3 pl-9 pr-4 text-sm">{PASSOS.map((p) => <li key={p}>{p}</li>)}</ol>
        <FormAcao acao={salvarEncarregado} rotulo="Salvar" variante="secundario" className="flex flex-wrap items-end gap-2 border-t border-borda px-4 py-3 text-sm">
          <div><label className={rotuloCampo} htmlFor="in-dpo">Encarregado de dados (DPO)</label><input id="in-dpo" name="nome" defaultValue={r.encarregado.encarregado_nome ?? ""} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="in-dpoe">E-mail do encarregado</label><input id="in-dpoe" name="email" type="email" defaultValue={r.encarregado.encarregado_email ?? ""} className={campo} /></div>
        </FormAcao>
      </Secao>

      <Secao titulo="Registrar incidente">
        <FormAcao acao={registrarIncidente} rotulo="Registrar" limparAoSalvar className="grid gap-3 px-4 py-3 text-sm sm:grid-cols-3">
          <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="in-tit">O que aconteceu (curto)</label><input id="in-tit" name="titulo" required minLength={5} maxLength={200} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="in-con">Quando soube</label><input id="in-con" name="conhecidoEm" type="datetime-local" required className={campo} /></div>
          <div className="sm:col-span-3"><label className={rotuloCampo} htmlFor="in-desc">Descrição</label><textarea id="in-desc" name="descricao" required minLength={10} rows={3} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="in-dad">Dados afetados (separe por vírgula)</label><input id="in-dad" name="dadosAfetados" placeholder="nome, CPF, processos" className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="in-tit2">Pessoas afetadas (estimativa)</label><input id="in-tit2" name="titularesEstimados" type="number" min={0} className={campo} /></div>
          <div>
            <label className={rotuloCampo} htmlFor="in-risco">Risco aos titulares</label>
            <select id="in-risco" name="risco" defaultValue="relevante" className={campo}><option value="relevante">Relevante: comunicar</option><option value="baixo">Baixo</option></select>
          </div>
          <div className="sm:col-span-3"><label className={rotuloCampo} htmlFor="in-med">Medidas já tomadas</label><textarea id="in-med" name="medidas" rows={2} className={campo} /></div>
        </FormAcao>
      </Secao>

      <Secao titulo="Incidentes" contagem={r.incidentes.length}>
        {r.incidentes.length === 0 ? <Vazio texto="Nenhum incidente registrado." /> : (
          <ul className="divide-y divide-borda text-sm">
            {r.incidentes.map((i) => {
              const c = comunicados[abertos.findIndex((x) => x.id === i.id)];
              return (
                <li key={i.id} className="flex flex-col gap-2 px-4 py-3">
                  <p><span className="font-medium">{i.titulo}</span> <span className="text-xs text-texto-suave">· soube em {dataBr(dataLocal(i.conhecido_em))} {hora(i.conhecido_em)} · risco {i.risco} · {i.criado_por_nome}</span></p>
                  <p className="text-xs">
                    {i.encerrado_em ? <span className="text-ok">Encerrado</span> : <span className="text-atencao">Comunicar até {dataBr(i.prazo)}</span>}
                    {" · "}ANPD: {i.anpd_comunicada_em ? `comunicada em ${dataBr(dataLocal(i.anpd_comunicada_em))}` : "não comunicada"}
                    {" · "}titulares: {i.titulares_comunicados_em ? `comunicados em ${dataBr(dataLocal(i.titulares_comunicados_em))}` : "não comunicados"}
                  </p>
                  {c && (
                    <details>
                      <summary className="cursor-pointer text-destaque">Rascunhos da comunicação</summary>
                      <div className="mt-2 grid gap-3 lg:grid-cols-2">
                        <div><p className="text-xs font-medium">ANPD</p><pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-fundo p-2 text-xs">{c.anpd}</pre></div>
                        <div><p className="text-xs font-medium">Titulares (e-mail ou carta)</p><pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-fundo p-2 text-xs">{c.titulares}</pre></div>
                      </div>
                    </details>
                  )}
                  {!i.encerrado_em && (
                    <FormAcao acao={atualizarIncidente} rotulo="Atualizar" variante="secundario" className="flex flex-wrap items-center gap-3 text-xs">
                      <input type="hidden" name="id" value={i.id} />
                      <label className="flex items-center gap-1"><input type="checkbox" name="anpdComunicada" defaultChecked={!!i.anpd_comunicada_em} disabled={!!i.anpd_comunicada_em} /> ANPD comunicada</label>
                      <label className="flex items-center gap-1"><input type="checkbox" name="titularesComunicados" defaultChecked={!!i.titulares_comunicados_em} disabled={!!i.titulares_comunicados_em} /> Titulares comunicados</label>
                      <label className="flex items-center gap-1"><input type="checkbox" name="encerrar" /> Encerrar</label>
                    </FormAcao>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Secao>
    </>
  );
}
