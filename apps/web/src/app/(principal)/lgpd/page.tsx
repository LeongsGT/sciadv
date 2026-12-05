import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { configurarGuarda, eliminarGuarda, registrarSolicitacao, responderSolicitacao } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi, type GuardaLgpd, type SolicitacaoTitular } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, hojeLocal } from "@/lib/formato";
import { TIPOS_PEDIDO } from "./_tipos";

export const metadata: Metadata = { title: "LGPD" };

export default function Lgpd() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">LGPD</h1>
        <p className="mt-1 text-sm text-texto-suave">
          Pedidos dos titulares, prazo de guarda dos dados e o relatório de impacto. O relatório de cada pessoa fica na ficha do cliente
          (Dados pessoais).
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

async function Conteudo() {
  let pedidos: SolicitacaoTitular[], guarda: GuardaLgpd, socio: boolean;
  try {
    const [eu, p, g] = await Promise.all([api.eu(), api.solicitacoesTitular(), api.guardaLgpd()]);
    [pedidos, guarda, socio] = [p, g, eu.papel === "socio_admin"];
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const abertos = pedidos.filter((p) => p.status === "aberta");
  return (
    <>
      <Secao titulo="Pedidos dos titulares" contagem={abertos.length}>
        <div className="border-b border-borda px-4 py-3 text-sm">
          <p className="text-texto-suave">
            Clientes e outras pessoas podem pedir para confirmar, ver, corrigir ou eliminar os dados delas (LGPD, art. 18). A resposta
            completa tem prazo de <strong>15 dias</strong>. O SciAdv avisa a gestão 3 dias antes de vencer.
          </p>
          <details className="mt-2">
            <summary className="cursor-pointer font-medium text-destaque">Registrar um pedido</summary>
            <FormAcao acao={registrarSolicitacao} rotulo="Registrar" limparAoSalvar className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <label className={rotuloCampo} htmlFor="titular">Quem pediu</label>
                <input id="titular" name="titular" required maxLength={200} className={campo} />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="tipo">O que pediu</label>
                <select id="tipo" name="tipo" className={campo}>{Object.entries(TIPOS_PEDIDO).map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select>
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="recebidaEm">Recebido em</label>
                <input id="recebidaEm" name="recebidaEm" type="date" defaultValue={hojeLocal()} className={campo} />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="canal">Por onde (e-mail, WhatsApp, carta…)</label>
                <input id="canal" name="canal" maxLength={60} className={campo} />
              </div>
              <div className="sm:col-span-2">
                <label className={rotuloCampo} htmlFor="descricao">Detalhes</label>
                <textarea id="descricao" name="descricao" rows={2} maxLength={4000} className={campo} />
              </div>
            </FormAcao>
          </details>
        </div>
        {pedidos.length === 0 ? <Vazio texto="Nenhum pedido registrado." /> : (
          <ul className="divide-y divide-borda text-sm">
            {pedidos.map((p) => (
              <li key={p.id} className="flex flex-col gap-1 px-4 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span>
                    <strong className="font-medium">{p.titular}</strong> · {TIPOS_PEDIDO[p.tipo] ?? p.tipo}
                    {p.pessoa_id && <> · <Link href={`/clientes/${p.pessoa_id}/titular`} className="text-destaque hover:underline">dados da pessoa</Link></>}
                  </span>
                  <span className={`text-xs ${p.atrasada ? "font-medium text-critico" : p.status === "aberta" ? "text-atencao" : "text-texto-suave"}`}>
                    {p.status === "aberta" ? `${p.atrasada ? "ATRASADO · " : ""}responder até ${dataBr(p.prazo)}` : `${p.status === "atendida" ? "atendido" : "negado"} por ${p.respondida_por_nome ?? "—"}`}
                  </span>
                </div>
                <p className="text-xs text-texto-suave">Recebido em {dataBr(p.recebida_em)}{p.canal ? ` por ${p.canal}` : ""}{p.descricao ? ` · ${p.descricao}` : ""}</p>
                {p.resposta && <p className="text-xs">Resposta: {p.resposta}</p>}
                {p.status === "aberta" && (
                  <details className="text-xs">
                    <summary className="cursor-pointer text-destaque">Responder</summary>
                    <FormAcao acao={responderSolicitacao} rotulo="Registrar resposta" className="mt-2 flex max-w-xl flex-col gap-2">
                      <input type="hidden" name="id" value={p.id} />
                      <select name="status" aria-label="Resultado" className={campo}>
                        <option value="atendida">Atendido</option>
                        <option value="negada">Negado (com o motivo)</option>
                      </select>
                      <textarea name="resposta" rows={2} required maxLength={4000} aria-label="Resposta ao titular" placeholder="O que foi respondido ao titular" className={campo} />
                    </FormAcao>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
      </Secao>

      <Secao titulo="Guarda dos dados de processos encerrados" contagem={guarda.processos.length}>
        <div className="flex flex-col gap-3 border-b border-borda px-4 py-3 text-sm">
          <p className="text-texto-suave">
            Depois de encerrado, o processo fica guardado pelo prazo do escritório (prescrição, defesa em ação de responsabilidade).
            Passado o prazo, os documentos e o texto das intimações podem ser eliminados: ficam só o número, as partes e os andamentos públicos.
            Nada é apagado sozinho; o sócio confirma aqui.
          </p>
          {socio && (
            <FormAcao acao={configurarGuarda} rotulo="Salvar" variante="secundario" className="flex flex-wrap items-end gap-4">
              <div>
                <label className={rotuloCampo} htmlFor="anos-guarda">Guardar depois do encerramento</label>
                <select id="anos-guarda" name="anos" defaultValue={guarda.anos ? String(guarda.anos) : "nunca"} className={campo}>
                  {[5, 10, 15, 20].map((a) => <option key={a} value={a}>{a} anos</option>)}
                  <option value="nunca">sem prazo</option>
                </select>
              </div>
              <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="marcaDagua" defaultChecked={guarda.marcaDagua} /> Marca d&apos;água nos PDFs baixados por quem não é sócio</label>
            </FormAcao>
          )}
        </div>
        {guarda.processos.length === 0 ? <Vazio texto={guarda.anos ? "Nenhum processo com a guarda terminando nos próximos 30 dias." : "Sem prazo de guarda definido."} /> : (
          <FormAcao acao={eliminarGuarda} rotulo="Eliminar os dados dos marcados" variante="perigo" pendente="Eliminando…" className="flex flex-col gap-3 px-4 py-3 text-sm">
            <ul className="flex flex-col gap-1">
              {guarda.processos.map((p) => {
                const vencida = p.guarda_ate <= hojeLocal();
                return (
                  <li key={p.id}>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" name="processos" value={p.id} disabled={!vencida || !socio} />
                      <Link href={`/processos/${p.id}`} className="font-mono text-xs text-destaque hover:underline">{p.numero}</Link>
                      <span className="text-xs text-texto-suave">encerrado em {dataBr(p.encerrado)} · {vencida ? "guarda terminou" : "guarda termina"} em {dataBr(p.guarda_ate)} · {p.documentos} documento(s)</span>
                    </label>
                  </li>
                );
              })}
            </ul>
            {socio && (
              <div className="max-w-xs">
                <label className={rotuloCampo} htmlFor="conf-guarda">Digite ELIMINAR para confirmar</label>
                <input id="conf-guarda" name="confirmacao" autoComplete="off" className={campo} />
              </div>
            )}
          </FormAcao>
        )}
      </Secao>

      <Secao titulo="Relatório de impacto (RIPD)">
        <p className="px-4 py-3 text-sm">
          Um relatório de impacto à proteção de dados montado com o que o escritório usa de fato, para revisar, completar e guardar:{" "}
          <Link href="/lgpd/ripd" className="font-medium text-destaque hover:underline">abrir o RIPD</Link>.
          {" "}Veja também a <Link href="/lgpd/retencao" className="font-medium text-destaque underline">retenção por tipo de documento</Link> e o{" "}
          <Link href="/lgpd/incidentes" className="font-medium text-destaque underline">plano de resposta a incidentes</Link>.
        </p>
      </Secao>
    </>
  );
}
