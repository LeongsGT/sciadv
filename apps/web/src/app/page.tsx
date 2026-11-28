import { Suspense } from "react";
import { api, ErroApi, type Cockpit, type PrazoCockpit } from "@/lib/api";
import { dataCurta, dataLonga, diasAte, hora, marco, papel, rotuloDias } from "@/lib/formato";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";

export default function MeuDia() {
  return (
    <Suspense fallback={<Carregando texto="Carregando o seu dia…" />}>
      <ConteudoMeuDia />
    </Suspense>
  );
}

async function ConteudoMeuDia() {
  let dados: Cockpit;
  try {
    dados = await api.cockpit();
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Erro inesperado."} />;
  }

  const { usuario, hoje } = dados;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <header>
        <p className="text-sm text-texto-suave">
          {usuario.escritorio} · {papel(usuario.papel)}
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">
          Olá, {usuario.nome.split(" ")[0]}
        </h1>
        <p className="text-sm text-texto-suave first-letter:uppercase">{dataLonga(hoje)}</p>
      </header>

      {dados.alertasCriticos.length > 0 && (
        <section aria-label="Alertas críticos" className="flex flex-col gap-2">
          {dados.alertasCriticos.map((a) => (
            <div key={a.id} className="rounded-lg border border-critico/40 bg-critico-fundo px-4 py-3">
              <p className="text-sm font-semibold text-critico">{a.titulo}</p>
              <p className="mt-0.5 text-sm">{a.corpo}</p>
            </div>
          ))}
        </section>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Indicador rotulo="Intimações para triar" valor={dados.intimacoes.pendentes} />
        <Indicador rotulo="Intimações a verificar" valor={dados.intimacoes.verificar} dica="possível homônimo" />
        <Indicador rotulo="Aguardando sua revisão" valor={dados.aguardandoRevisao.length} />
      </div>

      <Secao titulo={`Prazos fatais até ${dataCurta(dados.limitePrazos)}`} contagem={dados.prazos.length}>
        {dados.prazos.length === 0 ? (
          <Vazio texto="Nenhum prazo fatal nos próximos 5 dias úteis." />
        ) : (
          <ul className="divide-y divide-borda">
            {dados.prazos.map((p) => (
              <LinhaPrazo key={p.id} prazo={p} hoje={hoje} />
            ))}
          </ul>
        )}
      </Secao>

      <div className="grid gap-5 lg:grid-cols-2">
        <Secao titulo="Audiências de hoje" contagem={dados.audienciasHoje.length}>
          {dados.audienciasHoje.length === 0 ? (
            <Vazio texto="Nenhuma audiência hoje." />
          ) : (
            <ul className="divide-y divide-borda">
              {dados.audienciasHoje.map((a) => (
                <li key={a.id} className="flex items-start justify-between gap-4 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">
                      {hora(a.inicio)} · {a.titulo}
                    </p>
                    {a.numero_cnj && <p className="font-mono text-xs text-texto-suave">{a.numero_cnj}</p>}
                  </div>
                  {a.link_sala ? (
                    <a
                      href={a.link_sala}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 rounded-md bg-destaque px-3 py-1.5 text-xs font-medium text-superficie"
                    >
                      Entrar na sala
                    </a>
                  ) : (
                    a.endereco && <span className="text-xs text-texto-suave">{a.endereco}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Secao>

        <Secao titulo="Aguardando sua revisão" contagem={dados.aguardandoRevisao.length}>
          {dados.aguardandoRevisao.length === 0 ? (
            <Vazio texto="Nada para revisar." />
          ) : (
            <ul className="divide-y divide-borda">
              {dados.aguardandoRevisao.map((t) => (
                <li key={t.id} className="px-4 py-3">
                  <p className="text-sm font-medium">{t.titulo}</p>
                  <p className="text-xs text-texto-suave">
                    {t.responsavel ?? "Sem responsável"}
                    {t.numero_cnj && <span className="font-mono"> · {t.numero_cnj}</span>}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Secao>
      </div>
    </div>
  );
}

function Indicador({ rotulo, valor, dica }: { rotulo: string; valor: number; dica?: string }) {
  return (
    <div className="rounded-lg border border-borda bg-superficie px-4 py-3">
      <p className="text-2xl font-semibold tabular-nums">{valor}</p>
      <p className="text-sm text-texto-suave">
        {rotulo}
        {dica && <span className="text-xs"> · {dica}</span>}
      </p>
    </div>
  );
}

function LinhaPrazo({ prazo, hoje }: { prazo: PrazoCockpit; hoje: string }) {
  const dias = diasAte(hoje, prazo.data_vencimento);
  const tom =
    dias <= 1
      ? "bg-critico-fundo text-critico"
      : dias <= 3
        ? "bg-atencao-fundo text-atencao"
        : "bg-fundo text-texto-suave";

  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-medium">{prazo.descricao}</p>
        <p className="truncate text-xs text-texto-suave">
          <span className="font-mono">{prazo.numero_cnj}</span>
          {prazo.classe && ` · ${prazo.classe}`} · {prazo.meu ? "você" : prazo.responsavel}
        </p>
        {prazo.marcos && (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {prazo.marcos.map((m) => (
              <span
                key={m.tipo}
                className={`rounded px-1.5 py-0.5 text-[11px] ${m.concluido ? "text-ok line-through" : "bg-fundo text-texto-suave"}`}
              >
                {marco(m.tipo)} {dataCurta(m.limite_em.slice(0, 10))}
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-end sm:gap-0.5">
        <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${tom}`}>{rotuloDias(dias)}</span>
        <span className="text-xs text-texto-suave">{dataCurta(prazo.data_vencimento)}</span>
      </div>
    </li>
  );
}
