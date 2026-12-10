"use client";

import { useEffect, useState } from "react";

/**
 * Suporte a duas telas (backlog 457): abre a peça ou o processo em uma janela dedicada ao lado,
 * sem perder a posição de rolagem, e avisa por BroadcastChannel quando algo é salvo na outra tela.
 */
export function BotaoOutraJanela({
  href,
  rotulo,
  nomeJanela = "sciadv-segunda-tela",
}: {
  href: string;
  rotulo: string;
  nomeJanela?: string;
}) {
  const [aviso, setAviso] = useState<string | null>(null);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const canal = new BroadcastChannel("sciadv-trabalho");
    canal.onmessage = (ev: MessageEvent<{ mensagem?: string }>) => {
      if (ev.data?.mensagem) setAviso(ev.data.mensagem);
    };
    return () => canal.close();
  }, []);

  function abrir() {
    window.open(href, nomeJanela, "noopener,width=1120,height=820");
  }

  return (
    <span className="inline-flex items-center gap-2 print:hidden">
      <button
        type="button"
        onClick={abrir}
        className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo"
      >
        {rotulo}
      </button>
      {aviso && (
        <span role="status" className="text-xs text-texto-suave">
          {aviso}
        </span>
      )}
    </span>
  );
}
