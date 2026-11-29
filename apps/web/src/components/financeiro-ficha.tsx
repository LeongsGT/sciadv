import Link from "next/link";
import { ListaContratos } from "@/components/contratos";
import { Secao } from "@/components/estado";
import { FormContrato, FormLancamento, ListaLancamentos } from "@/components/financeiro";
import { api, type Eu, type Lancamento } from "@/lib/api";
import { dinheiro, hojeLocal } from "@/lib/formato";

const podeFinanceiro = (eu: Eu | null) => !!eu?.permissoes.includes("financeiro");

/** Financeiro na ficha do cliente (quem tem a permissão de financeiro). */
export async function FinanceiroCliente({ pessoaId, processos }: { pessoaId: string; processos: { id: string; nome: string }[] }) {
  const eu = await api.eu().catch(() => null);
  if (!podeFinanceiro(eu)) return null;
  const [contratos, lancamentos] = await Promise.all([api.contratos(pessoaId), api.lancamentos({ pessoaId })]).catch(() => [null, null]);
  if (!contratos || !lancamentos) return null;
  const hoje = hojeLocal();
  const receitas = lancamentos.filter((l) => l.natureza === "receita");
  const soma = (f: (l: Lancamento) => boolean, pago = false) =>
    receitas.filter(f).reduce((s, l) => s + Number(pago ? l.valor_pago : l.valor), 0);
  return (
    <Secao titulo="Financeiro do cliente">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-borda px-4 py-3 text-sm">
        <span>Recebido: <strong className="font-mono text-ok">{dinheiro(soma((l) => l.situacao === "pago", true))}</strong></span>
        <span>A receber: <strong className="font-mono">{dinheiro(soma((l) => l.situacao === "aberto"))}</strong></span>
        <span>Em atraso: <strong className="font-mono text-critico">{dinheiro(soma((l) => l.situacao === "vencido"))}</strong></span>
        <Link href={`/imprimir/prestacao/${pessoaId}`} target="_blank" className="ml-auto text-destaque hover:underline">Prestação de contas</Link>
      </div>
      <h3 className="px-4 pt-3 text-xs font-medium uppercase tracking-wide text-texto-suave">Contratos de honorários</h3>
      <ListaContratos contratos={contratos} mostrarCliente={false} />
      <details className="border-t border-borda px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-destaque">+ Contrato de honorários</summary>
        <div className="mt-3"><FormContrato clientes={[]} processos={processos} pessoaId={pessoaId} hoje={hoje} /></div>
      </details>
      <h3 className="border-t border-borda px-4 pt-3 text-xs font-medium uppercase tracking-wide text-texto-suave">Lançamentos</h3>
      <ListaLancamentos lancamentos={lancamentos} hoje={hoje} mostrarCliente={false} />
      <details className="border-t border-borda px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-destaque">+ Receita deste cliente</summary>
        <div className="mt-3"><FormLancamento natureza="receita" clientes={[]} processos={processos} pessoaId={pessoaId} hoje={hoje} /></div>
      </details>
    </Secao>
  );
}

/** Despesas e honorários do processo (quem tem a permissão de financeiro). */
export async function FinanceiroProcesso({ processoId, clienteId }: { processoId: string; clienteId?: string | null }) {
  const eu = await api.eu().catch(() => null);
  if (!podeFinanceiro(eu)) return null;
  const lancamentos = await api.lancamentos({ processoId }).catch(() => null);
  if (!lancamentos) return null;
  const hoje = hojeLocal();
  const despesas = lancamentos.filter((l) => l.natureza === "despesa" && l.situacao !== "cancelado").reduce((s, l) => s + Number(l.valor), 0);
  return (
    <Secao titulo="Financeiro do processo" contagem={lancamentos.length}>
      <p className="border-b border-borda px-4 py-2 text-sm">Despesas do processo: <strong className="font-mono">{dinheiro(despesas)}</strong></p>
      <ListaLancamentos lancamentos={lancamentos} hoje={hoje} />
      <details className="border-t border-borda px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-destaque">+ Despesa do processo (custas, perícia, cópias…)</summary>
        <div className="mt-3">
          <FormLancamento natureza="despesa" clientes={[]} processos={[]} processoId={processoId} pessoaId={clienteId ?? undefined} hoje={hoje} />
        </div>
      </details>
    </Secao>
  );
}
