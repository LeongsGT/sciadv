import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { api, ErroApi } from "@/lib/api";
import { dataBr, dataLocal, hora } from "@/lib/formato";

export const metadata: Metadata = { title: "Histórico do prazo" };

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const STATUS: Record<string, string> = { aberto: "em aberto", cumprido: "cumprido", cumprido_sem_comprovante: "cumprido sem comprovante", cancelado: "cancelado" };
const valor = (v: string | null) => (v === null ? "—" : DATA.test(v) ? dataBr(v) : STATUS[v] ?? v);

export default function HistoricoPrazo({ params }: PageProps<"/prazos/[id]/historico">) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <Link href="/prazos" className="text-sm text-destaque hover:underline">← Prazos</Link>
      <h1 className="text-2xl font-semibold tracking-tight">Histórico do prazo</h1>
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

/** Quem mudou a data, o responsável, a situação e as conferências, quando e por quê (backlog 150). */
async function Conteudo({ params }: { params: PageProps<"/prazos/[id]/historico">["params"] }) {
  const { id } = await params;
  let h;
  try {
    h = await api.historicoPrazo(id);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <Secao titulo="Alterações" contagem={h.length}>
      {h.length === 0 ? <Vazio texto="Sem alterações registradas." /> : (
        <ol className="divide-y divide-borda text-sm">
          {h.map((x, i) => (
            <li key={i} className="flex flex-col gap-1 px-4 py-3">
              <p className="text-xs text-texto-suave">{dataBr(dataLocal(x.em))} às {hora(x.em)} · {x.quem}{x.operacao === "INSERT" ? " · cadastro" : ""}</p>
              {x.mudancas.map((m) => (
                <p key={m.campo}>
                  <strong className="font-medium">{m.rotulo}:</strong>{" "}
                  {x.operacao === "INSERT" ? valor(m.depois) : <>{valor(m.antes)} → <span className={m.campo === "data_vencimento" ? "font-semibold" : ""}>{valor(m.depois)}</span></>}
                </p>
              ))}
              {x.justificativa && <p className="text-xs">Motivo: {x.justificativa}</p>}
            </li>
          ))}
        </ol>
      )}
    </Secao>
  );
}
