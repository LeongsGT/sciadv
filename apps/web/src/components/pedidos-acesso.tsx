import { aprovarPedidoAcesso, recusarPedidoAcesso } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, papel } from "@/lib/formato";
import type { PessoaEquipe } from "@/lib/api";

const PAPEIS = ["estagiario", "associado", "coordenador", "socio_admin"] as const;

/**
 * Pedidos de acesso feitos na tela de entrada ("Criar conta"), para o sócio administrador aprovar
 * com o papel ou recusar. Some quando não há nenhum esperando.
 */
export function PedidosAcesso({ equipe }: { equipe: PessoaEquipe[] }) {
  const pedidos = equipe.filter((p) => p.acesso_pedido_em && !p.ativo);
  if (pedidos.length === 0) return null;
  return (
    <section aria-labelledby="pedidos-acesso" className="rounded-xl border border-atencao/40 bg-superficie shadow-sm">
      <header className="flex items-center gap-2 border-b border-borda px-4 py-3">
        <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-atencao/15 px-1.5 text-xs font-semibold text-atencao">{pedidos.length}</span>
        <h2 id="pedidos-acesso" className="text-sm font-semibold">
          {pedidos.length === 1 ? "Pedido de acesso esperando você" : "Pedidos de acesso esperando você"}
        </h2>
      </header>
      <ul className="divide-y divide-borda">
        {pedidos.map((p) => (
          <li key={p.id} className="flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-medium">{p.nome}</p>
              <p className="text-xs text-texto-suave">{p.email} · pediu em {dataBr(dataLocal(p.acesso_pedido_em!))}</p>
              <p className="mt-0.5 text-xs text-texto-suave">Se você não conhece a pessoa, recuse. Nada é apagado.</p>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <FormAcao acao={aprovarPedidoAcesso} rotulo="Aprovar" pendente="Aprovando…" className="flex items-end gap-2">
                <input type="hidden" name="id" value={p.id} />
                <div>
                  <label className={rotuloCampo} htmlFor={`papel-${p.id}`}>Entra como</label>
                  <select id={`papel-${p.id}`} name="papel" defaultValue="associado" className={campo}>
                    {PAPEIS.map((x) => <option key={x} value={x}>{papel(x)}</option>)}
                  </select>
                </div>
              </FormAcao>
              <FormAcao acao={recusarPedidoAcesso} rotulo="Recusar" pendente="Recusando…" variante="secundario" className="flex items-end">
                <input type="hidden" name="id" value={p.id} />
              </FormAcao>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
