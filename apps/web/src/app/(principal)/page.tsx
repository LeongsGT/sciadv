import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { api, ErroApi, type BlocoInicioId, type Cockpit, type ConfigBlocoInicio, type PrazoCockpit } from "@/lib/api";
import { dataCurta, dataLonga, diasAte, hora, marco, papel, rotuloDias, statusTarefa, tipoEvento, tomDias } from "@/lib/formato";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { cienteAlerta, editarTarefa } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { PersonalizarInicio } from "@/components/personalizar-inicio";
import { linkWhatsappTexto } from "@/lib/whatsapp";

const BLOCOS_PADRAO: ConfigBlocoInicio[] = [
  { id: "alertas", visivel: true },
  { id: "indicadores", visivel: true },
  { id: "prazos", visivel: true },
  { id: "tarefas", visivel: true },
  { id: "audiencias", visivel: true },
  { id: "revisao", visivel: true },
  { id: "aniversariantes", visivel: true },
];

export default function MeuDia() {
  return (
    <Suspense fallback={<Carregando texto="Carregando o seu dia…" />}>
      <ConteudoMeuDia />
    </Suspense>
  );
}

async function ConteudoMeuDia() {
  let dados: Cockpit;
  let configBlocos: ConfigBlocoInicio[] = BLOCOS_PADRAO;
  try {
    const [cockpit, pref] = await Promise.all([
      api.cockpit(),
      api.telaInicial().catch(() => ({ blocos: BLOCOS_PADRAO, padrao: true })),
    ]);
    dados = cockpit;
    configBlocos = pref.blocos;
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const { usuario, hoje } = dados;

  const blocosMapa: Record<BlocoInicioId, ReactNode> = {
    alertas: dados.alertasCriticos.length > 0 ? (
      <section aria-label="Alertas críticos" className="flex flex-col gap-2">
        {dados.alertasCriticos.map((a) => (
          <div key={a.id} className="flex flex-col gap-2 rounded-lg border border-critico/40 bg-critico-fundo px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-critico">{a.titulo}</p>
              <p className="mt-0.5 text-sm">{a.corpo}</p>
            </div>
            <FormAcao acao={cienteAlerta} rotulo="Ciente" pendente="…" className="flex shrink-0">
              <input type="hidden" name="id" value={a.id} />
            </FormAcao>
          </div>
        ))}
      </section>
    ) : null,

    indicadores: (
      <div className="grid gap-3 sm:grid-cols-3">
        <Indicador href="/intimacoes" rotulo="Intimações para triar" valor={dados.intimacoes.pendentes} />
        <Indicador href="/intimacoes" rotulo="Intimações a verificar" valor={dados.intimacoes.verificar} dica="possível homônimo" />
        <Indicador href="/tarefas" rotulo="Aguardando sua revisão" valor={dados.aguardandoRevisao.length} />
      </div>
    ),

    prazos: (
      <Secao titulo={`Prazos fatais até ${dataCurta(dados.limitePrazos)}`} contagem={dados.prazos.length}>
        {dados.prazos.length === 0 ? (
          <Vazio texto={`Nenhum prazo fatal até ${dataCurta(dados.limitePrazos)}.`} />
        ) : (
          <ul className="divide-y divide-borda">
            {dados.prazos.map((p) => <LinhaPrazo key={p.id} prazo={p} hoje={hoje} />)}
          </ul>
        )}
      </Secao>
    ),

    audiencias: (() => {
      // Todos os compromissos de hoje; a versão antiga da API só mandava as audiências.
      const agenda = dados.agendaHoje ?? dados.audienciasHoje.map((a) => ({ ...a, tipo: "audiencia" }));
      return (
        <Secao titulo="Agenda de hoje" contagem={agenda.length}>
          {agenda.length === 0 ? (
            <Vazio texto="Nada marcado para hoje." />
          ) : (
            <ul className="divide-y divide-borda">
              {agenda.map((a) => (
                <li key={a.id} className="flex items-start justify-between gap-4 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">
                      {a.tipo === "audiencia"
                        ? <Link href={`/audiencia/${a.id}`} className="underline">{hora(a.inicio)} · {a.titulo}</Link>
                        : <Link href="/agenda?v=dia" className="hover:underline">{hora(a.inicio)} · {a.titulo}</Link>}
                    </p>
                    <p className="text-xs text-texto-suave">
                      {tipoEvento(a.tipo)}{a.numero_cnj && <span className="font-mono"> · {a.numero_cnj}</span>}
                    </p>
                  </div>
                  {a.link_sala ? (
                    <a href={a.link_sala} target="_blank" rel="noreferrer" className="shrink-0 rounded-md bg-destaque px-3 py-1.5 text-xs font-medium text-superficie">
                      Entrar na sala
                    </a>
                  ) : (a.endereco && <a href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(a.endereco)}`} target="_blank" rel="noreferrer" className="text-xs text-destaque underline">{a.endereco} · rota</a>)}
                </li>
              ))}
            </ul>
          )}
        </Secao>
      );
    })(),

    tarefas: (() => {
      const tarefas = dados.minhasTarefas ?? [];
      const atrasadas = tarefas.filter((t) => t.data_interna && t.data_interna.slice(0, 10) < hoje).length;
      return (
        <Secao titulo={atrasadas ? `Minhas tarefas · ${atrasadas} atrasada(s)` : "Minhas tarefas"} contagem={tarefas.length}>
          {tarefas.length === 0 ? (
            <Vazio texto="Nenhuma tarefa sua para os próximos 7 dias." />
          ) : (
            <ul className="divide-y divide-borda">
              {tarefas.map((t) => {
                const dia = t.data_interna?.slice(0, 10) ?? null;
                const atrasada = !!dia && dia < hoje;
                const podeConcluir = ["a_fazer", "em_elaboracao", "aguardando_protocolo"].includes(t.status);
                return (
                  <li key={t.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">
                        {t.prioridade === 1 && <span className="mr-1.5 rounded bg-critico-fundo px-1.5 py-0.5 text-xs font-medium text-critico">urgente</span>}
                        {t.processo_id ? <Link href={`/processos/${t.processo_id}`} className="hover:underline">{t.titulo}</Link> : t.titulo}
                      </p>
                      <p className="text-xs text-texto-suave">
                        {statusTarefa(t.status)}
                        {t.numero_cnj && <span className="font-mono"> · {t.numero_cnj}</span>}
                        {t.clientes && <> · {t.clientes}</>}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <span className={`text-xs ${atrasada ? "font-medium text-critico" : "text-texto-suave"}`}>
                        {dia ? (atrasada ? `atrasada · ${dataCurta(dia)}` : dia === hoje ? "hoje" : dataCurta(dia)) : "sem data"}
                      </span>
                      {podeConcluir && (
                        <FormAcao acao={editarTarefa} rotulo="Concluir" pendente="…" className="flex">
                          <input type="hidden" name="id" value={t.id} />
                          <input type="hidden" name="status" value="concluida" />
                        </FormAcao>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Secao>
      );
    })(),

    revisao: (
      <Secao titulo="Aguardando sua revisão" contagem={dados.aguardandoRevisao.length}>
        {dados.aguardandoRevisao.length === 0 ? (
          <Vazio texto="Nada para revisar." />
        ) : (
          <ul className="divide-y divide-borda">
            {dados.aguardandoRevisao.map((t) => (
              <li key={t.id}>
                <Link href="/tarefas" className="block px-4 py-3 hover:bg-fundo">
                  <p className="text-sm font-medium">{t.titulo}</p>
                  <p className="text-xs text-texto-suave">
                    {t.responsavel ?? "Sem responsável"}
                    {t.numero_cnj && <span className="font-mono"> · {t.numero_cnj}</span>}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Secao>
    ),

    aniversariantes: dados.aniversariantes.length > 0 ? (
      <Secao titulo="Aniversariantes do mês" contagem={dados.aniversariantes.length}>
        <ul className="divide-y divide-borda">
          {dados.aniversariantes.map((a) => {
            const hojeDia = Number(dados.hoje.slice(8, 10)) === a.d;
            const contato = a.whatsapp ?? a.telefone;
            const msg = `Olá, ${a.nome.split(" ")[0]}! Toda a equipe do escritório deseja um feliz aniversário, com muita saúde e conquistas.`;
            return (
              <li key={a.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm">
                <div className="min-w-0">
                  <Link href={`/clientes/${a.id}`} className={`hover:underline ${hojeDia ? "font-semibold" : ""}`}>{hojeDia ? "🎂 " : ""}{a.nome}</Link>
                  <p className="text-xs text-texto-suave">{a.dia}{hojeDia ? " · hoje" : ""} · {a.idade} anos</p>
                </div>
                {contato && (
                  <a href={linkWhatsappTexto(contato, msg)} target="_blank" rel="noreferrer" className="shrink-0 rounded-md border border-borda px-2.5 py-1 text-xs hover:bg-fundo">Parabenizar</a>
                )}
              </li>
            );
          })}
        </ul>
      </Secao>
    ) : null,
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-texto-suave">{usuario.escritorio} · {papel(usuario.papel)}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Olá, {usuario.nome.split(" ")[0]}</h1>
          <p className="text-sm text-texto-suave first-letter:uppercase">{dataLonga(hoje)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/processos/novo" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Novo processo</Link>
          <Link href="/tarefas?nova=1" className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo">Nova tarefa</Link>
        </div>
      </header>

      <PersonalizarInicio inicial={configBlocos} />

      {(usuario.papel === "socio_admin" || usuario.papel === "coordenador") && (
        <Suspense fallback={null}>
          <CartaoImplantacao />
        </Suspense>
      )}

      {configBlocos.filter((b) => b.visivel).map((b) => {
        const conteudo = blocosMapa[b.id];
        return conteudo ? <div key={b.id}>{conteudo}</div> : null;
      })}
    </div>
  );
}

function Indicador({ href, rotulo, valor, dica }: { href: string; rotulo: string; valor: number; dica?: string }) {
  return (
    <Link href={href} className="rounded-lg border border-borda bg-superficie px-4 py-3 hover:border-destaque">
      <p className="text-2xl font-semibold tabular-nums">{valor}</p>
      <p className="text-sm text-texto-suave">{rotulo}{dica && <span className="text-xs"> · {dica}</span>}</p>
    </Link>
  );
}

function LinhaPrazo({ prazo, hoje }: { prazo: PrazoCockpit; hoje: string }) {
  const dias = diasAte(hoje, prazo.data_vencimento);
  return (
    <li>
      <Link href={`/processos/${prazo.processo_id}`} className="flex flex-col gap-2 px-4 py-3 hover:bg-fundo sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-medium">{prazo.descricao}</p>
          <p className="truncate text-xs text-texto-suave">
            <span className="font-mono">{prazo.numero_cnj}</span>
            {prazo.classe && ` · ${prazo.classe}`} · {prazo.meu ? "você" : prazo.responsavel}
          </p>
          {prazo.marcos && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {prazo.marcos.map((m) => (
                <span key={m.tipo} className={`rounded px-1.5 py-0.5 text-[11px] ${m.concluido ? "text-ok line-through" : "bg-fundo text-texto-suave"}`}>
                  {marco(m.tipo)} {dataCurta(m.limite_em)}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-end sm:gap-0.5">
          <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${tomDias(dias)}`}>{rotuloDias(dias)}</span>
          <span className="text-xs text-texto-suave">{dataCurta(prazo.data_vencimento)}</span>
        </div>
      </Link>
    </li>
  );
}

/** Enquanto os primeiros passos do escritório não acabam (backlog 204), um lembrete com o progresso. */
async function CartaoImplantacao() {
  const d = await api.implantacao().catch(() => null);
  if (!d || d.primeirosPassosConcluidos) return null;
  const proximo = d.passos.find((p) => !p.feito);
  return (
    <section aria-label="Implantação" className="flex flex-col gap-2 rounded-lg border border-destaque/40 bg-superficie px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="text-sm font-semibold">Implantação: {d.progresso.passos} de {d.progresso.totalPassos} primeiros passos</p>
        {proximo && <p className="mt-0.5 text-sm text-texto-suave">Próximo: {proximo.titulo}. {proximo.descricao}</p>}
      </div>
      <Link href="/implantacao" className="shrink-0 rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Continuar</Link>
    </section>
  );
}
