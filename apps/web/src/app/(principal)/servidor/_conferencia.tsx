import { conferirCapturaAgora } from "@/app/acoes";
import { Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api } from "@/lib/api";
import { dataBr } from "@/lib/formato";

/**
 * Conferência da captura (backlog 104): todo dia o DJEN e o DataJud são consultados de novo para o
 * dia anterior e comparados com o que o SciAdv guardou. Sete dias seguidos sem falta é o sinal verde.
 */
export async function ConferenciaCaptura() {
  const r = await api.conferenciaCaptura().catch(() => null);
  if (!r) return null;
  const celula = "px-2 py-1 text-right tabular-nums";
  return (
    <Secao titulo="Conferência da captura (DJEN e DataJud)">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-xs text-texto-suave">
          Depois das 7h, o dia anterior é consultado de novo no DJEN (cada OAB monitorada) e no DataJud (uma amostra de 15 processos) e comparado
          com o que foi capturado. Se faltar algo, a captura é refeita na hora e a gestão recebe um aviso.
        </p>
        <p className={r.semanaCompleta ? "font-medium text-ok" : "text-texto-suave"}>
          {r.semanaCompleta ? "7 dias seguidos conferidos sem nada faltando." : `${r.diasSemFalta} dia(s) sem nada faltando de ${r.dias.length} conferido(s).`}
        </p>
        {r.dias.length > 0 && (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Conferências por dia">
            <table className="w-full min-w-[32rem] text-xs">
              <thead><tr className="text-texto-suave">
                <th scope="col" className="px-2 py-1 text-left">Dia</th><th scope="col" className={celula}>DJEN publicações</th><th scope="col" className={celula}>DJEN faltando</th>
                <th scope="col" className={celula}>DataJud processos</th><th scope="col" className={celula}>DataJud faltando</th><th scope="col" className={celula}>Erros</th>
              </tr></thead>
              <tbody>
                {r.dias.map((d) => (
                  <tr key={d.dia} className="border-t border-borda">
                    <th scope="row" className="px-2 py-1 text-left font-normal">{dataBr(d.dia)}</th>
                    <td className={celula}>{d.djen_esperado}</td>
                    <td className={`${celula} ${d.djen_faltando ? "font-semibold text-critico" : ""}`}>{d.djen_faltando}</td>
                    <td className={celula}>{d.datajud_conferidos}</td>
                    <td className={`${celula} ${d.datajud_faltando ? "font-semibold text-critico" : ""}`}>{d.datajud_faltando}</td>
                    <td className={`${celula} ${d.erros ? "text-atencao" : ""}`}>{d.erros}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {r.itens.some((i) => i.faltando || i.erro) && (
          <details>
            <summary className="cursor-pointer text-destaque">Ver o que faltou ou deu erro</summary>
            <ul className="mt-1 text-xs">
              {r.itens.filter((i) => i.faltando || i.erro).map((i, k) => (
                <li key={k}>{dataBr(i.dia)} · {i.fonte === "djen" ? "DJEN, OAB" : "DataJud, processo"} {i.alvo}: {i.erro ? <span className="text-atencao">{i.erro}</span> : <span className="text-critico">{i.faltando} faltando</span>}</li>
              ))}
            </ul>
          </details>
        )}
        <FormAcao acao={conferirCapturaAgora} rotulo="Conferir ontem agora" pendente="Conferindo…" variante="secundario" className="flex items-center gap-2">{null}</FormAcao>
      </div>
    </Secao>
  );
}
