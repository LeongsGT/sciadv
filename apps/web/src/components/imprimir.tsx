"use client";

import { useState } from "react";

/** Botão de impressão (no Windows, a impressora "Microsoft Print to PDF" salva o PDF). Some no papel. */
export function BotaoImprimir() {
  return (
    <button type="button" onClick={() => window.print()}
            className="rounded-md bg-[#2f5bd3] px-4 py-2 text-sm font-medium text-white print:hidden">
      Imprimir ou salvar em PDF
    </button>
  );
}

/** Copia um texto (linha digitável, PIX copia e cola) e avisa. */
export function BotaoCopiar({ texto, rotulo = "Copiar" }: { texto: string; rotulo?: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <button type="button"
            onClick={() => void navigator.clipboard.writeText(texto).then(() => {
              setCopiado(true);
              setTimeout(() => setCopiado(false), 2000);
            })}
            className="rounded-md border border-[#d8d8d4] px-3 py-1.5 text-sm hover:bg-[#f4f4f2] print:hidden">
      {copiado ? "Copiado!" : rotulo}
    </button>
  );
}
