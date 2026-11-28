import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { cienteAlerta, marcarLidos } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { api, type Alerta, ErroApi } from "@/lib/api";
import { dataCurta, hora } from "@/lib/formato";

export const metadata: Metadata = { title: "Alertas" };

const TOM: Record<Alerta["nivel"], string> = {
  critico: "border-critico/50 bg-critico-fundo",
  alto: "border-atencao/40",
  medio: "border-borda",
  informativo: "border-borda",
};
const ROTULO: Record<Alerta["nivel"], string> = { critico: "Crítico", alto: "Alto", medio: "Médio", informativo: "Info" };

export default function Alertas() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Lista />
      </Suspense>
    </div>
  );
}

async function Lista() {
  let alertas: Alerta[];
  try {
    alertas = await api.alertas();
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const pendentes = alertas.filter((a) => !a.lido_em && !a.ciente_em).length;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Alertas</h1>
          <p className="text-sm text-texto-suave">
            {pendentes ? `${pendentes} não lido(s).` : "Tudo em dia."} Alertas críticos sem ciência escalam para a coordenação e os sócios.
          </p>
        </div>
        <FormAcao acao={marcarLidos} rotulo="Marcar não críticos como lidos" variante="secundario" className="flex items-center gap-2">
          <span />
        </FormAcao>
      </div>

      <div className="overflow-hidden rounded-lg border border-borda bg-superficie">
        {alertas.length === 0 ? <Vazio texto="Nenhum alerta." /> : (
          <ul className="flex flex-col gap-2 p-2">
            {alertas.map((a) => {
              const novo = !a.lido_em && !a.ciente_em;
              const link = a.processo_id ? `/processos/${a.processo_id}` : a.tarefa_id ? "/tarefas" : null;
              return (
                <li key={a.id} className={`rounded-md border px-3 py-2.5 ${TOM[a.nivel]} ${novo ? "" : "opacity-70"}`}>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-xs text-texto-suave">
                        <span className={a.nivel === "critico" ? "font-semibold text-critico" : ""}>{ROTULO[a.nivel]}</span>
                        {" · "}{dataCurta(a.criado_em)} {hora(a.criado_em)}
                        {a.nivel_escalonamento > 0 && " · escalado"}
                        {novo && <span className="ml-1 rounded bg-destaque px-1 text-[10px] text-superficie">novo</span>}
                      </p>
                      <p className="text-sm font-medium">{link ? <Link href={link} className="hover:underline">{a.titulo}</Link> : a.titulo}</p>
                      <p className="text-sm text-texto-suave">{a.corpo}</p>
                    </div>
                    {!a.ciente_em ? (
                      <FormAcao acao={cienteAlerta} rotulo="Ciente" variante={a.nivel === "critico" ? "primario" : "secundario"} pendente="…" className="flex shrink-0">
                        <input type="hidden" name="id" value={a.id} />
                      </FormAcao>
                    ) : (
                      <span className="shrink-0 text-xs text-ok">ciente</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
