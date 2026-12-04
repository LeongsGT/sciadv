import { Secao } from "@/components/estado";
import { api } from "@/lib/api";

/** Limites do plano (backlog 228, versão hospedada). Só aparece quando o escritório tem algum limite. */
export async function PlanoLimites() {
  const u = await api.limites().catch(() => null);
  if (!u || (!u.max_usuarios && !u.max_armazenamento_mb && !u.max_ia_mes)) return null;
  const itens: [string, number, number | null, string][] = [
    ["Pessoas ativas", u.usuarios, u.max_usuarios, ""],
    ["Documentos guardados", u.armazenamento_mb, u.max_armazenamento_mb, " MB"],
    ["Pedidos ao assistente de IA neste mês", u.ia_mes, u.max_ia_mes, ""],
  ];
  return (
    <Secao titulo="Plano: uso e limites">
      <ul className="flex flex-col gap-3 px-4 py-3 text-sm">
        {itens.filter(([, , max]) => max).map(([rotulo, usado, max, unidade]) => {
          const pct = Math.min(100, Math.round((usado / max!) * 100));
          return (
            <li key={rotulo}>
              <div className="flex justify-between"><span>{rotulo}</span><span className="tabular-nums">{usado.toLocaleString("pt-BR")}{unidade} de {max!.toLocaleString("pt-BR")}{unidade}</span></div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-fundo" role="progressbar" aria-label={rotulo} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
                <div className={`h-full ${pct >= 100 ? "bg-critico" : pct >= 80 ? "bg-atencao" : "bg-ok"}`} style={{ width: `${pct}%` }} />
              </div>
            </li>
          );
        })}
        <li className="text-xs text-texto-suave">Perto do limite, os sócios recebem um aviso. Para ampliar, fale com o suporte.</li>
      </ul>
    </Secao>
  );
}
