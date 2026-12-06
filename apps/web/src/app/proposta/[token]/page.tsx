import type { Metadata } from "next";
import { Suspense } from "react";
import { responderPropostaPublica } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { apiPublica, ErroApi, type OpcaoProposta } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dinheiro } from "@/lib/formato";

// Proposta de honorários pelo link (backlog 313): o cliente lê as opções e responde sem login.
export const metadata: Metadata = { title: "Proposta de honorários", robots: { index: false, follow: false } };

export default function PaginaProposta({ params }: PageProps<"/proposta/[token]">) {
  return (
    <main className="min-h-screen bg-fundo px-4 py-10 text-texto">
      <div className="mx-auto flex max-w-2xl flex-col gap-5">
        <Suspense fallback={<p className="text-center text-sm text-texto-suave">Abrindo…</p>}>
          <Conteudo params={params} />
        </Suspense>
      </div>
    </main>
  );
}

function Opcao({ o, i, escolhida, podeEscolher }: { o: OpcaoProposta; i: number; escolhida: boolean; podeEscolher: boolean }) {
  const linhas: string[] = [];
  if (o.entrada > 0) linhas.push(`Entrada de ${dinheiro(o.entrada)}`);
  if (o.valorParcela > 0) linhas.push(`${o.parcelas} parcela(s) de ${dinheiro(o.valorParcela)}`);
  if (o.exitoPct) linhas.push(`${o.exitoPct}% do que for recebido no fim (honorários de êxito)`);
  const total = o.entrada + o.valorParcela * o.parcelas;
  const corpo = (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-base font-semibold">{o.nome}</span>
        {total > 0 ? <span className="text-sm text-texto-suave">{dinheiro(total)} no total{o.exitoPct ? " + êxito" : ""}</span> : null}
      </div>
      {o.descricao ? <p className="mt-1 text-sm text-texto-suave">{o.descricao}</p> : null}
      <ul className="mt-1 flex flex-col gap-0.5 text-sm">
        {linhas.map((l) => <li key={l}>· {l}</li>)}
      </ul>
      {escolhida ? <p className="mt-1 text-sm font-medium text-destaque">Opção escolhida</p> : null}
    </>
  );
  if (!podeEscolher) return <li className="rounded-lg border border-borda bg-superficie p-4">{corpo}</li>;
  return (
    <li>
      <label className="block cursor-pointer rounded-lg border border-borda bg-superficie p-4 has-[:checked]:border-destaque">
        <input type="radio" name="opcao" value={i} required className="sr-only" />
        {corpo}
      </label>
    </li>
  );
}

async function Conteudo({ params }: { params: PageProps<"/proposta/[token]">["params"] }) {
  const { token } = await params;
  let d: Awaited<ReturnType<typeof apiPublica.proposta>>;
  try {
    d = await apiPublica.proposta(token);
  } catch (erro) {
    return <p className="mt-20 rounded-lg border border-borda bg-superficie p-6 text-center">{erro instanceof ErroApi ? erro.message : "Não foi possível abrir."}</p>;
  }
  const pode = d.estado === "enviada" && !d.vencida;
  return (
    <>
      <header>
        <p className="text-sm text-texto-suave">{d.escritorio}</p>
        <h1 className="text-2xl font-semibold tracking-tight">Proposta de honorários</h1>
        <p className="mt-1 text-sm">{d.pessoa} · {d.titulo}</p>
        <p className="text-sm text-texto-suave">
          {d.estado === "aceita" ? "Você já escolheu uma opção. O escritório entra em contato."
            : d.estado === "recusada" ? "Você já respondeu que não. Obrigado por avisar."
              : d.vencida ? `Esta proposta valia até ${dataBr(d.validade)}. Fale com o escritório para uma nova.`
                : `Vale até ${dataBr(d.validade)}.`}
        </p>
      </header>
      {pode ? (
        <FormAcao acao={responderPropostaPublica} rotulo="Escolher esta opção" pendente="Enviando…" className="flex flex-col gap-4">
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="aceita" value="sim" />
          <ul className="flex flex-col gap-3">
            {d.opcoes.map((o, i) => <Opcao key={i} o={o} i={i} escolhida={d.opcao_aceita === i} podeEscolher />)}
          </ul>
        </FormAcao>
      ) : (
        <ul className="flex flex-col gap-3">
          {d.opcoes.map((o, i) => <Opcao key={i} o={o} i={i} escolhida={d.opcao_aceita === i} podeEscolher={false} />)}
        </ul>
      )}
      {pode ? (
        <details className="rounded-lg border border-borda bg-superficie p-4">
          <summary className="cursor-pointer text-sm text-texto-suave">Nenhuma opção serve</summary>
          <FormAcao acao={responderPropostaPublica} rotulo="Enviar resposta" variante="secundario" className="mt-3 flex flex-col gap-2">
            <input type="hidden" name="token" value={token} />
            <input type="hidden" name="aceita" value="nao" />
            <label className={rotuloCampo} htmlFor="motivo">Quer dizer o motivo? (opcional)</label>
            <input id="motivo" name="motivo" maxLength={500} className={campo} />
          </FormAcao>
        </details>
      ) : null}
      <p className="text-xs text-texto-suave">
        Esta página é só sua: o link não deve ser repassado. Em caso de dúvida, fale direto com o escritório.
      </p>
    </>
  );
}
