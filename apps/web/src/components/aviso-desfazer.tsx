"use client";

import { useEffect, useState } from "react";

/**
 * Aviso curto com contagem regressiva e botão "Desfazer" (backlog 453).
 * Usado após ações em lista ou formulário que podem ser revertidas em um clique.
 */
export function AvisoDesfazer({
  mensagem,
  segundos = 10,
  aoDesfazer,
  aoFechar,
}: {
  mensagem: string;
  segundos?: number;
  aoDesfazer: () => Promise<void> | void;
  aoFechar: () => void;
}) {
  const [restante, setRestante] = useState(segundos);
  const [desfazendo, setDesfazendo] = useState(false);

  useEffect(() => {
    if (desfazendo) return;
    if (restante <= 0) {
      aoFechar();
      return;
    }
    const t = setTimeout(() => setRestante((r) => r - 1), 1000);
    return () => clearTimeout(t);
  }, [restante, desfazendo, aoFechar]);

  async function clicarDesfazer() {
    setDesfazendo(true);
    try {
      await aoDesfazer();
    } finally {
      setDesfazendo(false);
    }
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-borda bg-superficie px-4 py-3 text-sm shadow-sm"
    >
      <p>
        {mensagem}{" "}
        <span className="text-xs text-texto-suave">({restante}s para voltar atrás)</span>
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={desfazendo}
          onClick={clicarDesfazer}
          className="rounded-md bg-destaque px-3 py-1.5 text-xs font-medium text-superficie disabled:opacity-50"
        >
          {desfazendo ? "Desfazendo…" : "Desfazer"}
        </button>
        <button
          type="button"
          onClick={aoFechar}
          aria-label="Dispensar aviso"
          className="rounded-md px-2 py-1 text-xs text-texto-suave hover:bg-fundo"
        >
          Fechar
        </button>
      </div>
    </div>
  );
}
