"use client";

/** Botão de impressão (no Windows, a impressora "Microsoft Print to PDF" salva o PDF). Some no papel. */
export function BotaoImprimir() {
  return (
    <button type="button" onClick={() => window.print()}
            className="rounded-md bg-[#2f5bd3] px-4 py-2 text-sm font-medium text-white print:hidden">
      Imprimir ou salvar em PDF
    </button>
  );
}
