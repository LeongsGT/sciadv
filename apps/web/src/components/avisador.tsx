"use client";

// Avisos do sistema (backlog 90): a cada minuto busca os alertas novos e mostra a notificação do
// Windows, mesmo com a janela minimizada ou fechada para a área de notificação (modo servidor).
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { buscarNotificacoes } from "@/app/acoes";

const INTERVALO_MS = 60_000;

/** Bipe curto (dois tons) sem arquivo de som. */
function bipe(critico: boolean) {
  try {
    const ctx = new AudioContext();
    const tocar = (freq: number, inicio: number) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + inicio);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + inicio + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + inicio + 0.25);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + inicio);
      o.stop(ctx.currentTime + inicio + 0.3);
    };
    tocar(880, 0);
    tocar(critico ? 1175 : 660, 0.3);
    setTimeout(() => void ctx.close(), 1200);
  } catch { /* sem áudio: segue sem som */ }
}

export function Avisador() {
  const router = useRouter();
  const desde = useRef<string | undefined>(undefined);
  const vistos = useRef(new Set<string>());

  useEffect(() => {
    if (typeof Notification === "undefined") return;
    if (Notification.permission === "default") void Notification.requestPermission();
    let ativo = true;
    const verificar = async () => {
      const r = await buscarNotificacoes(desde.current);
      if (!ativo || !r) return;
      desde.current = r.agora;
      const novos = r.alertas.filter((a) => !vistos.current.has(a.id));
      if (!novos.length || Notification.permission !== "granted") return;
      for (const a of novos) {
        vistos.current.add(a.id);
        const n = new Notification(a.titulo, { body: a.corpo, tag: a.id, requireInteraction: a.nivel === "critico" });
        n.onclick = () => { window.focus(); router.push(a.link); n.close(); };
      }
      if (r.som) bipe(novos.some((a) => a.nivel === "critico"));
      router.refresh(); // atualiza o sino
    };
    const primeira = setTimeout(verificar, 5_000);
    const t = setInterval(verificar, INTERVALO_MS);
    return () => { ativo = false; clearTimeout(primeira); clearInterval(t); };
  }, [router]);

  return null;
}
