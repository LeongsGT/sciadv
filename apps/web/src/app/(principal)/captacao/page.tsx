import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { moverOportunidade, novaOportunidade } from "@/app/acoes";
import { Carregando, ErroCarga } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { api, ErroApi, type Funil, type Oportunidade } from "@/lib/api";
import { area, AREAS, dataBr, dinheiro, hojeLocal, linkWhatsapp, telefoneBr } from "@/lib/formato";
import { Parceiros, Propostas, Publicidade, RelatorioCaptacao, ScoreEOrigem } from "./_blocos";

export const metadata: Metadata = { title: "Captação" };

const ORIGENS: Record<string, string> = {
  indicacao: "Indicação", site: "Site", redes_sociais: "Redes sociais", cliente_antigo: "Cliente antigo", parceiro: "Parceiro", evento: "Evento", outro: "Outro",
};
const COLUNAS: { etapa: Oportunidade["etapa"]; titulo: string }[] = [
  { etapa: "lead", titulo: "Primeiro contato" }, { etapa: "proposta", titulo: "Proposta enviada" },
  { etapa: "fechado", titulo: "Fechado" }, { etapa: "perdido", titulo: "Perdido" },
];

export default function Captacao() {
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <div>
        <Link href="/clientes" className="text-sm text-destaque hover:underline">← Clientes</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Captação de clientes</h1>
        <p className="text-sm text-texto-suave">Do primeiro contato ao contrato fechado. Ao fechar, a pessoa passa a ser cliente.</p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Quadro />
      </Suspense>
      <Suspense fallback={<Carregando />}>
        <Propostas />
      </Suspense>
      <Suspense fallback={<Carregando />}>
        <Parceiros />
      </Suspense>
      <Suspense fallback={<Carregando />}>
        <Publicidade />
      </Suspense>
      <Suspense fallback={<Carregando />}>
        <RelatorioCaptacao />
      </Suspense>
    </div>
  );
}

async function Quadro() {
  let f: Funil;
  try {
    f = await api.funil();
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const hoje = hojeLocal();
  const conversao = f.fechados + f.perdidos ? Math.round((f.fechados / (f.fechados + f.perdidos)) * 100) : null;
  return (
    <>
      <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg border border-borda bg-superficie px-4 py-3 text-sm">
        <span>Últimos {f.janela} dias: <strong>{f.fechados}</strong> fechado(s), <strong>{f.perdidos}</strong> perdido(s)</span>
        <span>Conversão: <strong>{conversao === null ? "—" : `${conversao}%`}</strong></span>
        <span>Valor fechado: <strong>{dinheiro(f.valor_fechado)}</strong></span>
        {f.porOrigem.length > 0 && (
          <span className="text-texto-suave">Origem: {f.porOrigem.map((o) => `${ORIGENS[o.origem] ?? "não informada"} ${o.fechados}/${o.total}`).join(" · ")}</span>
        )}
      </div>

      <details className="rounded-lg border border-borda bg-superficie px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-destaque">+ Novo contato interessado</summary>
        <div className="mt-3">
          <FormAcao acao={novaOportunidade} rotulo="Registrar" limparAoSalvar className="grid gap-3 sm:grid-cols-6">
            <div className="sm:col-span-3"><label className={rotuloCampo} htmlFor="f-nome">Nome *</label><input id="f-nome" name="nome" required className={campo} /></div>
            <div className="sm:col-span-3"><label className={rotuloCampo} htmlFor="f-tit">Assunto *</label><input id="f-tit" name="titulo" required placeholder="Ex.: rescisão trabalhista" className={campo} /></div>
            <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="f-tel">Telefone/WhatsApp</label><input id="f-tel" name="telefone" className={campo} /></div>
            <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="f-email">E-mail</label><input id="f-email" name="email" type="email" className={campo} /></div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="f-origem">Como chegou</label>
              <select id="f-origem" name="origem" defaultValue="" className={campo}>
                <option value="">—</option>
                {Object.entries(ORIGENS).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="f-area">Área</label>
              <select id="f-area" name="area" defaultValue="" className={campo}>
                <option value="">—</option>
                {AREAS.map((a) => <option key={a} value={a}>{area(a)}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="f-valor">Valor estimado (R$)</label><input id="f-valor" name="valorEstimado" inputMode="decimal" className={campo} /></div>
            <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="f-prox">Próximo contato</label><input id="f-prox" name="proximoContato" type="date" className={campo} /></div>
            <div className="sm:col-span-6"><label className={rotuloCampo} htmlFor="f-obs">Observações</label><textarea id="f-obs" name="observacoes" rows={2} className={campo} /></div>
          </FormAcao>
        </div>
      </details>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {COLUNAS.map((col) => {
          const lista = f.itens.filter((o) => o.etapa === col.etapa);
          const soma = lista.reduce((s, o) => s + Math.round(Number(o.valor_estimado ?? 0) * 100), 0) / 100;
          return (
            <section key={col.etapa} className="flex flex-col rounded-lg border border-borda bg-superficie" aria-label={col.titulo}>
              <header className="flex items-baseline justify-between border-b border-borda px-3 py-2">
                <h2 className="text-sm font-semibold">{col.titulo}</h2>
                <span className="text-xs text-texto-suave">{lista.length}{soma ? ` · ${dinheiro(soma)}` : ""}</span>
              </header>
              <ul className="flex flex-col gap-2 p-2">
                {lista.length === 0 && <li className="px-1 py-2 text-xs text-texto-suave">Vazio</li>}
                {lista.map((o) => <Cartao key={o.id} o={o} hoje={hoje} />)}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}

function Cartao({ o, hoje }: { o: Oportunidade; hoje: string }) {
  const atrasado = o.proximo_contato && o.proximo_contato < hoje && (o.etapa === "lead" || o.etapa === "proposta");
  const contato = o.whatsapp ?? o.telefone;
  const mover = (etapa: string, rotulo: string, perigo = false) => (
    <FormAcao acao={moverOportunidade} rotulo={rotulo} pendente="…" variante={perigo ? "perigo" : "secundario"} className="flex items-center gap-1">
      <input type="hidden" name="id" value={o.id} /><input type="hidden" name="etapa" value={etapa} />
    </FormAcao>
  );
  return (
    <li className="rounded-md border border-borda bg-fundo p-2.5 text-sm">
      <p className="font-medium leading-snug">{o.titulo}</p>
      <p className="text-xs">
        {o.eh_cliente ? <Link href={`/clientes/${o.pessoa_id}`} className="text-destaque hover:underline">{o.pessoa}</Link> : o.pessoa}
        {contato && <> · <a href={linkWhatsapp(contato)} target="_blank" rel="noreferrer" className="text-destaque underline">{telefoneBr(contato)}</a></>}
      </p>
      <p className="mt-1 text-[11px] text-texto-suave">
        {[o.area ? area(o.area) : null, o.origem ? ORIGENS[o.origem] : null, o.valor_estimado ? dinheiro(o.valor_estimado) : null, o.responsavel].filter(Boolean).join(" · ")}
      </p>
      {o.proximo_contato && (o.etapa === "lead" || o.etapa === "proposta") && (
        <p className={`text-[11px] ${atrasado ? "font-medium text-critico" : "text-texto-suave"}`}>Retornar em {dataBr(o.proximo_contato)}{atrasado ? " (atrasado)" : ""}</p>
      )}
      {o.motivo_perda && <p className="text-[11px] text-texto-suave">Motivo: {o.motivo_perda}</p>}
      {o.observacoes && <p className="mt-1 line-clamp-2 text-[11px] text-texto-suave">{o.observacoes}</p>}
      {(o.etapa === "lead" || o.etapa === "proposta") && (
        <ScoreEOrigem id={o.id} score={o.score} detalhe={o.score_detalhe} origem={o.origem_detalhe} />
      )}
      {o.retomadas > 0 && (
        <p className="text-[11px] text-texto-suave">
          {o.retomadas}ª retomada{o.proxima_retomada ? ` · próxima em ${dataBr(o.proxima_retomada)}` : " · última da régua"}
        </p>
      )}
      {o.conversa_id && (
        <Link href={`/atendimento?aba=caixa&conversa=${o.conversa_id}`} className="text-[11px] text-destaque hover:underline">Abrir a conversa</Link>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {o.etapa === "lead" && mover("proposta", "Enviei proposta")}
        {(o.etapa === "lead" || o.etapa === "proposta") && mover("fechado", "Fechou")}
        {(o.etapa === "fechado" || o.etapa === "perdido") && mover("lead", "Reabrir")}
      </div>
      {(o.etapa === "lead" || o.etapa === "proposta") && (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-[11px] text-texto-suave">Perdido…</summary>
          <FormAcao acao={moverOportunidade} rotulo="Marcar como perdido" pendente="…" variante="perigo" className="mt-1 flex flex-col gap-1">
            <input type="hidden" name="id" value={o.id} /><input type="hidden" name="etapa" value="perdido" />
            <input name="motivoPerda" required maxLength={500} placeholder="Motivo (ex.: achou caro)" aria-label="Motivo da perda" className={campo} />
          </FormAcao>
        </details>
      )}
    </li>
  );
}
