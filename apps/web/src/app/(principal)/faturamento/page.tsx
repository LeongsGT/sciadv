import type { Metadata } from "next";
import { Suspense } from "react";
import { salvarConfigFatura } from "@/app/acoes";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { Bloco } from "../areas/_bloco";
import { campo, rotuloCampo } from "@/lib/estilos";

export const metadata: Metadata = { title: "Faturamento corporativo" };

// Fatura no formato que o cliente corporativo exige (backlog 388): LEDES 1998B e planilha, geradas
// do timesheet. A prévia diz o total, o que falta para o arquivo sair completo e o que a diretriz
// do cliente tirou — para a glosa não chegar de surpresa.

const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

export default function Faturamento({ searchParams }: PageProps<"/faturamento">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Faturamento corporativo</h1>
        <p className="text-sm text-texto-suave">
          A fatura no formato do sistema do cliente, gerada das horas apontadas. As duas saídas vêm da mesma lista: se divergirem, é defeito.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/faturamento">["searchParams"] }) {
  const sp = await searchParams;
  const v = (nome: string) => (typeof sp[nome] === "string" ? (sp[nome] as string) : "");
  let clientes;
  let cfg;
  try {
    [clientes, cfg] = await Promise.all([api.clientesEmpresa(), api.configFatura()]);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "O faturamento é financeiro: precisa da permissão."} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <Bloco titulo="Dados do escritório na fatura" descricao="O LEDES exige o identificador do escritório. Ele é dado pelo cliente no começo do contrato — o SciAdv não tem como adivinhar.">
        <FormAcao acao={salvarConfigFatura} rotulo="Guardar">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="lawFirmId" className={rotuloCampo}>Identificador do escritório (LAW_FIRM_ID)</label>
              <input id="lawFirmId" name="lawFirmId" className={campo} maxLength={40} defaultValue={cfg.config.law_firm_id ?? ""} />
            </div>
            <div>
              <label htmlFor="lawFirmCnpj" className={rotuloCampo}>CNPJ</label>
              <input id="lawFirmCnpj" name="lawFirmCnpj" className={campo} maxLength={20} defaultValue={cfg.config.law_firm_cnpj ?? ""} />
            </div>
            <div>
              <label htmlFor="moeda" className={rotuloCampo}>Moeda</label>
              <input id="moeda" name="moeda" className={campo} maxLength={3} defaultValue={cfg.config.moeda} />
            </div>
          </div>
        </FormAcao>
        {Number(cfg.semUtbms) > 0 && (
          <p className="mt-3 text-xs text-aviso">
            {cfg.semUtbms} tipo(s) de tarefa ainda sem código UTBMS. A linha da fatura sai sem classificação, e muitos clientes recusam.
            Cadastre em Produtividade → Peso das tarefas.
          </p>
        )}
      </Bloco>

      <Bloco titulo="Gerar a fatura" descricao="Escolha o cliente e o período. A prévia aparece antes de baixar o arquivo.">
        <form method="get" className="grid gap-3 sm:grid-cols-4">
          <div className="sm:col-span-2">
            <label htmlFor="pessoaId" className={rotuloCampo}>Cliente *</label>
            <select id="pessoaId" name="pessoaId" className={campo} required defaultValue={v("pessoaId")}>
              <option value="" disabled>escolha</option>
              {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="de" className={rotuloCampo}>De *</label>
            <input id="de" name="de" type="date" className={campo} required defaultValue={v("de")} />
          </div>
          <div>
            <label htmlFor="ate" className={rotuloCampo}>Até *</label>
            <input id="ate" name="ate" type="date" className={campo} required defaultValue={v("ate")} />
          </div>
          <div className="sm:col-span-4">
            <button type="submit" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Ver a prévia</button>
          </div>
        </form>
      </Bloco>

      {v("pessoaId") && v("de") && v("ate") && (
        <Suspense fallback={<Carregando texto="Somando as horas…" />}>
          <Previa pessoaId={v("pessoaId")} de={v("de")} ate={v("ate")} />
        </Suspense>
      )}
    </div>
  );
}

async function Previa({ pessoaId, de, ate }: { pessoaId: string; de: string; ate: string }) {
  let r;
  try {
    r = await api.previaFatura(pessoaId, de, ate);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para montar a prévia."} />;
  }
  const consulta = new URLSearchParams({ pessoaId, de, ate });
  return (
    <>
      <Bloco titulo={`Prévia — ${r.cliente}`} descricao={`De ${dataBr(r.de)} a ${dataBr(r.ate)}: ${r.linhas.length} linha(s), ${reais(r.total)}.`}>
        {r.faltando.length > 0 && (
          <div className="mb-3 rounded-md border border-aviso/50 bg-aviso-fundo p-3 text-sm">
            <div className="font-medium">Falta cadastrar antes de mandar</div>
            <ul className="mt-1 flex flex-col gap-0.5 text-xs">
              {r.faltando.map((f) => <li key={f}>{f}</li>)}
            </ul>
          </div>
        )}
        {r.foraPorDiretriz.apontamentos > 0 && (
          <p className="mb-3 text-sm">
            <span className="font-medium">{r.foraPorDiretriz.apontamentos} apontamento(s)</span>, somando{" "}
            {String(r.foraPorDiretriz.horas).replace(".", ",")}h, ficaram fora por diretriz deste cliente. Isso é o que ele não paga — e é melhor
            saber agora do que na glosa.
          </p>
        )}
        {r.semValorHora > 0 && (
          <p className="mb-3 text-sm text-aviso">
            {r.semValorHora} linha(s) sem valor da hora cadastrado para a pessoa: elas entram zeradas. Cadastre em Financeiro → Horas.
          </p>
        )}

        {r.linhas.length === 0
          ? <Vazio texto="Nenhuma hora faturável deste cliente no período." />
          : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[44rem] text-sm">
                <thead>
                  <tr className="border-b border-borda text-left text-xs uppercase tracking-wide text-texto-suave">
                    <th className="py-2 pr-3 font-medium">Data</th>
                    <th className="py-2 pr-3 font-medium">Profissional</th>
                    <th className="py-2 pr-3 font-medium">Códigos</th>
                    <th className="py-2 pr-3 font-medium">Descrição</th>
                    <th className="py-2 pr-3 font-medium">Horas</th>
                    <th className="py-2 font-medium">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {r.linhas.map((l, i) => (
                    <tr key={`${l.data}-${i}`} className="border-b border-borda/50">
                      <td className="py-1.5 pr-3">{dataBr(l.data)}</td>
                      <td className="py-1.5 pr-3">{l.timekeeperNome} <span className="text-xs text-texto-suave">{l.timekeeperClasse}</span></td>
                      <td className="py-1.5 pr-3 text-xs">
                        {l.utbmsTarefa ?? <span className="text-aviso">sem código</span>}
                        {l.utbmsAtividade ? ` / ${l.utbmsAtividade}` : ""}
                      </td>
                      <td className="py-1.5 pr-3">{l.descricao}</td>
                      <td className="py-1.5 pr-3">{String(l.horas).replace(".", ",")}</td>
                      <td className="py-1.5">{reais(l.total)}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td className="py-2 pr-3" colSpan={5}>Total</td>
                    <td className="py-2">{reais(r.total)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
      </Bloco>

      {r.linhas.length > 0 && (
        <Bloco titulo="Baixar" descricao="O LEDES 1998B é o arquivo que o sistema do cliente importa; a planilha é para quem não usa LEDES.">
          <div className="flex flex-wrap gap-3 text-sm">
            <a href={`/fatura-arquivo?${consulta}&formato=ledes`} className="rounded-md border border-borda bg-superficie px-3 py-2 underline hover:bg-fundo">
              Baixar LEDES 1998B (.txt)
            </a>
            <a href={`/fatura-arquivo?${consulta}&formato=planilha`} className="rounded-md border border-borda bg-superficie px-3 py-2 underline hover:bg-fundo">
              Baixar planilha (.csv)
            </a>
          </div>
        </Bloco>
      )}
    </>
  );
}
