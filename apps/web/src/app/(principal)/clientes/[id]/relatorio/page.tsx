import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { enviarRelatorioPeriodico, salvarRelatorioPeriodico } from "@/app/acoes";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr } from "@/lib/formato";

export const metadata: Metadata = { title: "Relatórios do cliente" };

export default function RelatorioClientePagina({ params }: PageProps<"/clientes/[id]/relatorio">) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

/** Relatório periódico (266) e contingências para o balanço (264) do cliente empresa. */
async function Conteudo({ params }: { params: PageProps<"/clientes/[id]/relatorio">["params"] }) {
  const { id } = await params;
  let c, r;
  try {
    [c, r] = await Promise.all([api.cliente(id), api.relatorioPeriodico(id)]);
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 403) return <ErroCarga mensagem="Os relatórios do cliente são para quem tem a permissão de relatórios." />;
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <div>
        <Link href={`/clientes/${id}`} className="text-sm text-destaque hover:underline">← {c.nome}</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Relatórios do cliente</h1>
      </div>
      <Secao titulo="Contingências para o balanço">
        <p className="px-4 py-3 text-sm">
          Processos em andamento classificados pelo risco (provável, possível, remoto) com o tratamento contábil do CPC 25, para o contador do cliente.{" "}
          <Link href={`/imprimir/contingencias?clienteId=${id}`} target="_blank" className="text-destaque underline">Abrir para imprimir / PDF</Link>
        </p>
      </Secao>
      <Secao titulo="Relatório periódico por e-mail">
        <FormAcao acao={salvarRelatorioPeriodico} rotulo="Salvar" className="grid gap-3 px-4 py-3 text-sm sm:grid-cols-3">
          <input type="hidden" name="pessoaId" value={id} />
          <div>
            <label className={rotuloCampo} htmlFor="rp-freq">Frequência</label>
            <select id="rp-freq" name="frequencia" defaultValue={r?.frequencia ?? "mensal"} className={campo}><option value="mensal">Todo mês</option><option value="trimestral">Todo trimestre</option></select>
          </div>
          <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="rp-email">E-mail do cliente</label><input id="rp-email" name="email" type="email" required defaultValue={r?.email ?? c.email ?? ""} className={campo} /></div>
          <label className="flex items-center gap-2"><input type="checkbox" name="comRiscos" defaultChecked={r?.com_riscos ?? true} /> Com risco e provisão</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="ativo" defaultChecked={r?.ativo ?? true} /> Ligado</label>
          <p className="text-xs text-texto-suave sm:col-span-3">
            O cliente recebe o resumo da carteira e a planilha com cada processo, o último andamento e o próximo passo.
            {r ? ` Configurado por ${r.configurado_por}${r.ultimo_envio ? `; último envio em ${dataBr(r.ultimo_envio)}` : ""}.` : ""}
          </p>
        </FormAcao>
        {r && (
          <FormAcao acao={enviarRelatorioPeriodico} rotulo="Enviar agora" variante="secundario" className="flex items-center gap-2 border-t border-borda px-4 py-3">
            <input type="hidden" name="pessoaId" value={id} />
          </FormAcao>
        )}
      </Secao>
    </>
  );
}
