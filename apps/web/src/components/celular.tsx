"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { chavePush, desligarPush, inscreverPush, testarPush } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import type { AparelhoPush } from "@/lib/api";
import { dataBr } from "@/lib/formato";

const chaveEmBytes = (b64: string) => {
  const s = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

function nomeDoAparelho() {
  const ua = navigator.userAgent;
  const so = /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : "Navegador";
  const nav = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "";
  return `${so}${nav ? ` · ${nav}` : ""}`;
}

/** O navegador deste aparelho aceita notificações? (https ou localhost, com service worker e push) */
const suporte = () => (typeof window !== "undefined" && window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window ? "sim" : "nao");

/** App de celular (backlog 15): ligar as notificações neste aparelho e ver os aparelhos ligados. */
export function Celular({ aparelhos }: { aparelhos: AparelhoPush[] }) {
  const pode = useSyncExternalStore(() => () => {}, suporte, () => "carregando");
  const [msg, setMsg] = useState("");
  const [pendente, iniciar] = useTransition();

  const ligar = () => iniciar(async () => {
    try {
      if ((await Notification.requestPermission()) !== "granted") { setMsg("O navegador não deu permissão para notificações. Libere nas configurações do site."); return; }
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
      await navigator.serviceWorker.ready;
      const chave = await chavePush();
      if (!chave) { setMsg("Não foi possível ligar agora. Tente de novo."); return; }
      const inscricao = (await reg.pushManager.getSubscription())
        ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveEmBytes(chave) });
      const r = await inscreverPush(inscricao.toJSON(), nomeDoAparelho());
      setMsg(r?.erro ?? r?.ok ?? "");
    } catch (erro) {
      setMsg(`Não foi possível ligar as notificações neste aparelho (${(erro as Error).message}).`);
    }
  });

  return (
    <div className="flex flex-col gap-3 px-4 py-3 text-sm">
      <p className="text-texto-suave">
        Use o SciAdv no celular como um app e receba aviso de prazo fatal e de intimação nova. O celular precisa alcançar o escritório pelo
        acesso externo (Tailscale ou Cloudflare), com endereço https.
      </p>
      <ul className="list-disc pl-5 text-xs text-texto-suave">
        <li><strong>Android (Chrome)</strong>: abra o endereço do SciAdv, toque nos três pontinhos › &quot;Instalar app&quot; ou &quot;Adicionar à tela inicial&quot;.</li>
        <li><strong>iPhone (Safari)</strong>: abra o endereço, toque em Compartilhar › &quot;Adicionar à Tela de Início&quot;. No iPhone, as notificações só funcionam
          com o app instalado assim (iOS 16.4 ou mais novo): abra pelo ícone e ligue aqui.</li>
      </ul>
      {pode === "sim" ? (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={pendente} onClick={ligar} className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie disabled:opacity-60">
            {pendente ? "Ligando…" : "Ligar notificações neste aparelho"}
          </button>
          {msg && <span role="status" className="text-xs text-texto-suave">{msg}</span>}
        </div>
      ) : pode === "nao" ? (
        <p className="text-xs text-atencao">Neste endereço o navegador não permite notificações (precisa de https). Abra o SciAdv pelo endereço do acesso externo.</p>
      ) : null}
      {aparelhos.length > 0 && (
        <>
          <ul className="divide-y divide-borda rounded-md border border-borda">
            {aparelhos.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                <span>{a.aparelho ?? "Aparelho"} · ligado em {dataBr(a.criado_em.slice(0, 10))}{a.usado_em ? ` · último aviso ${dataBr(a.usado_em.slice(0, 10))}` : ""}</span>
                <FormAcao acao={desligarPush} rotulo="Desligar" variante="perigo" className="flex items-center gap-2">
                  <input type="hidden" name="id" value={a.id} />
                </FormAcao>
              </li>
            ))}
          </ul>
          <FormAcao acao={testarPush} rotulo="Enviar notificação de teste" pendente="Enviando…" variante="secundario" className="flex flex-wrap items-center gap-2">{null}</FormAcao>
        </>
      )}
    </div>
  );
}
