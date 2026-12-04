import type { ResultadoCalculo } from "@/lib/api";
import { dataBr, dinheiro } from "@/lib/formato";

/** Tabela do cálculo com a memória (para conferir, imprimir e juntar ao processo). */
export function TabelaCalculo({ r }: { r: ResultadoCalculo }) {
  const pct = (v: number) => `${v.toFixed(4).replace(".", ",")}%`;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-xs">
          <thead>
            <tr className="text-left">{["Parcela", "Data", "Valor", "Fator", "Corrigido", "Juros", "Total"].map((t) => <th key={t} className="border-b border-borda p-1.5">{t}</th>)}</tr>
          </thead>
          <tbody>
            {r.linhas.map((l, i) => (
              <tr key={i}>
                <td className="border-b border-borda p-1.5">{l.descricao}</td><td className="border-b border-borda p-1.5">{dataBr(l.data)}</td>
                <td className="border-b border-borda p-1.5">{dinheiro(l.valor)}</td><td className="border-b border-borda p-1.5">{String(l.fatorCorrecao).replace(".", ",")}</td>
                <td className="border-b border-borda p-1.5">{dinheiro(l.corrigido)}</td><td className="border-b border-borda p-1.5">{pct(l.jurosPercentual)} · {dinheiro(l.juros)}</td>
                <td className="border-b border-borda p-1.5 font-medium">{dinheiro(l.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="grid max-w-sm grid-cols-[1fr_auto] gap-x-4 gap-y-1">
        <dt>Subtotal</dt><dd className="text-right">{dinheiro(r.subtotal)}</dd>
        {r.multa > 0 && <><dt>Multa de 10% (art. 523)</dt><dd className="text-right">{dinheiro(r.multa)}</dd></>}
        {r.honorariosCumprimento > 0 && <><dt>Honorários do cumprimento (10%)</dt><dd className="text-right">{dinheiro(r.honorariosCumprimento)}</dd></>}
        {r.honorarios > 0 && <><dt>Honorários de sucumbência</dt><dd className="text-right">{dinheiro(r.honorarios)}</dd></>}
        <dt className="font-semibold">Total</dt><dd className="text-right font-semibold">{dinheiro(r.total)}</dd>
      </dl>
      {r.avisos.length > 0 && <ul className="list-disc pl-5 text-atencao">{r.avisos.map((a) => <li key={a}>{a}</li>)}</ul>}
      <details open>
        <summary className="cursor-pointer text-texto-suave">Memória de cálculo</summary>
        <ul className="mt-1 list-disc pl-5 text-xs">{r.memoria.map((m, i) => <li key={i}>{m}</li>)}</ul>
      </details>
    </div>
  );
}
