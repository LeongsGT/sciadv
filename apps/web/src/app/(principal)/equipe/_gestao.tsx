import Link from "next/link";
import { apagarArtigo, avaliarPessoa, marcarAvaliacaoVista, salvarArtigo, transferirCarteira } from "@/app/acoes";
import { ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, hojeLocal } from "@/lib/formato";

// Gestão da equipe (backlog 350 a 360): desempenho e retrabalho, jornada, escala, pauta da reunião,
// base de conhecimento e a saída de quem vai embora.

async function carregar<T>(fn: () => Promise<T>): Promise<T | { erro: string }> {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}
const falhou = (x: unknown): x is { erro: string } => !!x && typeof x === "object" && !Array.isArray(x) && "erro" in x;
const quando = (iso: string) => dataBr(dataLocal(iso));

// --- 351 e 354: desempenho e retrabalho ---------------------------------------------------------

export async function Desempenho({ gestao }: { gestao: boolean }) {
  const r = await carregar(() => api.desempenho());
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  return (
    <div className="flex flex-col gap-3">
      <Secao titulo={`O que o sistema mediu (${r.de} a ${r.ate})`}>
        <div className="px-4 py-3">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-texto-suave">
              <tr>
                <th className="py-1">Pessoa</th><th className="py-1">Pontos</th><th className="py-1">Prazos</th>
                <th className="py-1">No prazo</th><th className="py-1">Retrabalho</th><th className="py-1">Horas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borda">
              {r.pessoas.map((p) => {
                const retrabalho = p.devolucoes + p.nao_aceitas + p.prazos_reabertos;
                return (
                  <tr key={p.id}>
                    <td className="py-1.5">{p.nome}</td>
                    <td className="py-1.5">{p.pontos}</td>
                    <td className="py-1.5">{p.prazos}</td>
                    <td className="py-1.5">{p.prazos ? `${Math.round((p.prazos_no_prazo / p.prazos) * 100)}%` : "—"}</td>
                    <td className={`py-1.5 ${retrabalho > 3 ? "text-aviso" : ""}`}>
                      {retrabalho}
                      <span className="text-xs text-texto-suave"> ({p.devolucoes} dev., {p.prazos_reabertos} prazo)</span>
                    </td>
                    <td className="py-1.5">{(p.minutos / 60).toFixed(1)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-texto-suave">
            Retrabalho é peça devolvida na revisão, delegação não aceita e prazo reaberto. Ele mede o processo, não a pessoa: número alto
            costuma ser instrução incompleta ou prazo curto demais.
          </p>
        </div>
      </Secao>
      {gestao ? (
        <Secao titulo="Nova avaliação">
          <FormAcao acao={avaliarPessoa} rotulo="Guardar avaliação" limparAoSalvar className="flex flex-col gap-3 px-4 py-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label className={rotuloCampo} htmlFor="av-pessoa">Pessoa</label>
                <select id="av-pessoa" name="usuarioId" required className={campo}>
                  {r.pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                </select>
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="av-inicio">De</label>
                <input id="av-inicio" name="inicio" type="date" required defaultValue={r.de} className={campo} />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="av-fim">Até</label>
                <input id="av-fim" name="fim" type="date" required defaultValue={r.ate} className={campo} />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="av-nota">Nota (1 a 5)</label>
                <input id="av-nota" name="nota" type="number" min={1} max={5} className={campo} />
              </div>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="av-fortes">Pontos fortes</label>
              <textarea id="av-fortes" name="pontosFortes" rows={2} maxLength={2000} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="av-melhorar">O que melhorar</label>
              <textarea id="av-melhorar" name="aMelhorar" rows={2} maxLength={2000} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="av-combinado">O que ficou combinado</label>
              <textarea id="av-combinado" name="combinado" rows={2} maxLength={2000} className={campo} />
            </div>
          </FormAcao>
        </Secao>
      ) : null}
      <Secao titulo="Avaliações" contagem={r.avaliacoes.length}>
        {!r.avaliacoes.length ? <Vazio texto="Nenhuma avaliação ainda." /> : (
          <ul className="divide-y divide-borda">
            {r.avaliacoes.map((a) => (
              <li key={a.id} className="flex flex-col gap-1 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-medium">{a.nome}</span>
                  <span className="text-xs text-texto-suave">{a.inicio} a {a.fim}{a.nota ? ` · nota ${a.nota}` : ""}{a.criado_por ? ` · por ${a.criado_por}` : ""}</span>
                  {a.vista_em ? <span className="text-xs text-ok">lida</span> : <span className="text-xs text-aviso">não lida</span>}
                </div>
                {a.pontos_fortes ? <p className="text-xs"><strong>Fortes:</strong> {a.pontos_fortes}</p> : null}
                {a.a_melhorar ? <p className="text-xs"><strong>A melhorar:</strong> {a.a_melhorar}</p> : null}
                {a.combinado ? <p className="text-xs"><strong>Combinado:</strong> {a.combinado}</p> : null}
                <p className="text-xs text-texto-suave">
                  No período: {a.numeros.pontos ?? 0} ponto(s), {a.numeros.prazos ?? 0} prazo(s), {a.numeros.devolucoes ?? 0} devolução(ões).
                </p>
                {!a.vista_em ? (
                  <FormAcao acao={marcarAvaliacaoVista} rotulo="Li a minha avaliação" variante="secundario" className="contents">
                    <input type="hidden" name="id" value={a.id} />
                  </FormAcao>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Secao>
      <Jornada />
    </div>
  );
}

/** 352: horas por semana contra a jornada contratada. */
async function Jornada() {
  const r = await carregar(() => api.jornada(8));
  if (falhou(r) || !r.itens.length) return null;
  return (
    <Secao titulo="Horas por semana">
      <ul className="flex flex-col gap-0.5 px-4 py-3 text-sm">
        {r.itens.slice(0, 40).map((i, n) => (
          <li key={`${i.usuario_id}-${i.inicio_semana}-${n}`} className="flex flex-wrap justify-between gap-2">
            <span>{i.nome} · semana de {i.semana}</span>
            <span className={`text-xs ${i.horas > i.contratada ? "text-aviso" : "text-texto-suave"}`}>
              {i.horas}h de {i.contratada}h contratadas
            </span>
          </li>
        ))}
      </ul>
    </Secao>
  );
}

// --- 353 e 355: escala e pauta ------------------------------------------------------------------

export async function EscalaEPauta() {
  const [e, p] = await Promise.all([carregar(() => api.escala(60)), carregar(() => api.pautaDaEquipe())]);
  return (
    <div className="flex flex-col gap-3">
      <Secao titulo="Escala: plantão e ausências">
        <div className="grid grid-cols-1 gap-4 px-4 py-3 text-sm lg:grid-cols-2">
          <div>
            <h3 className="text-sm font-medium">Plantão</h3>
            {falhou(e) || !e.plantoes.length ? <p className="text-xs text-texto-suave">Ninguém de plantão no período.</p> : (
              <ul className="mt-1 flex flex-col gap-0.5">
                {e.plantoes.map((x) => (
                  <li key={x.id} className="flex flex-wrap justify-between gap-2">
                    <span>{x.nome}</span>
                    <span className="text-xs text-texto-suave">{quando(x.inicio)} a {quando(x.fim)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h3 className="text-sm font-medium">Quem está fora</h3>
            {falhou(e) || !e.ausencias.length ? <p className="text-xs text-texto-suave">Ninguém fora no período.</p> : (
              <ul className="mt-1 flex flex-col gap-0.5">
                {e.ausencias.map((x) => (
                  <li key={x.id} className="flex flex-wrap justify-between gap-2">
                    <span>{x.nome} · {x.motivo}</span>
                    <span className="text-xs text-texto-suave">
                      {dataBr(x.inicio)} a {dataBr(x.fim)}{x.substituto ? ` · cobre: ${x.substituto}` : " · sem cobertura"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Secao>
      {!falhou(p) ? (
        <Secao titulo="Pauta da reunião de equipe">
          <div className="flex flex-col gap-3 px-4 py-3 text-sm">
            <p className="text-xs text-texto-suave">Sai do sistema, não da memória: o que atrasou, o que vence, o que travou e o que está sem dono.</p>
            {[
              { titulo: "Prazos atrasados", itens: p.atrasados.map((x) => `${x.descricao} · ${x.processo} · venceu em ${dataBr(x.vence)}${x.responsavel ? ` · ${x.responsavel}` : ""}`) },
              { titulo: "Vencem nos próximos 7 dias", itens: p.semana.map((x) => `${x.descricao} · ${x.processo} · ${dataBr(x.vence)}${x.responsavel ? ` · ${x.responsavel}` : ""}`) },
              { titulo: "Tarefas paradas há mais de 14 dias", itens: p.travadas.map((x) => `${x.titulo}${x.responsavel ? ` · ${x.responsavel}` : ""}`) },
              { titulo: "Sem dono", itens: p.semDono.map((x) => x.titulo) },
              { titulo: "Delegadas sem aceite", itens: p.semAceite.map((x) => `${x.titulo}${x.responsavel ? ` · ${x.responsavel}` : ""}`) },
              { titulo: "Carteira acima do teto", itens: p.carteiraEstourada.map((x) => `${x.nome}: ${x.processos} processos (teto ${x.teto})`) },
            ].map((bloco) => (
              <div key={bloco.titulo}>
                <h3 className="text-sm font-medium">{bloco.titulo} <span className="text-xs text-texto-suave">({bloco.itens.length})</span></h3>
                {bloco.itens.length ? (
                  <ul className="mt-0.5 flex flex-col gap-0.5 text-xs text-texto-suave">
                    {bloco.itens.slice(0, 10).map((t, i) => <li key={i}>· {t}</li>)}
                  </ul>
                ) : <p className="text-xs text-texto-suave">Nada aqui.</p>}
              </div>
            ))}
          </div>
        </Secao>
      ) : null}
    </div>
  );
}

// --- 350: base de conhecimento ------------------------------------------------------------------

export async function Conhecimento({ busca }: { busca?: string }) {
  const r = await carregar(() => api.conhecimento(busca));
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  return (
    <div className="flex flex-col gap-3">
      <Secao titulo="Como fazemos as coisas aqui" contagem={r.itens.length}>
        <div className="flex flex-col gap-3 px-4 py-3">
          <form className="flex flex-wrap items-end gap-2" action="/equipe">
            <input type="hidden" name="aba" value="conhecimento" />
            <div className="min-w-[min(16rem,100%)] flex-1">
              <label className={rotuloCampo} htmlFor="k-busca">Buscar</label>
              <input id="k-busca" name="busca" defaultValue={busca ?? ""} className={campo} placeholder="protocolo, audiência, cliente novo…" />
            </div>
            <button type="submit" className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Buscar</button>
          </form>
          {!r.itens.length ? <Vazio texto="Nada escrito ainda. Comece pelo que você explica toda semana para alguém." /> : (
            <ul className="divide-y divide-borda">
              {r.itens.map((a) => (
                <li key={a.id} className="py-2">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="text-sm font-medium">{a.titulo}</span>
                    {a.tela ? <Link href={a.tela as "/"} className="text-xs text-destaque underline">{a.tela}</Link> : null}
                    <span className="text-xs text-texto-suave">{a.etiquetas.join(", ")}</span>
                  </div>
                  <p className="line-clamp-2 text-xs text-texto-suave">{a.resumo}</p>
                  {r.gestao ? (
                    <FormAcao acao={apagarArtigo} rotulo="Apagar" variante="perigo" className="contents">
                      <input type="hidden" name="id" value={a.id} />
                    </FormAcao>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {r.gestao ? (
            <FormAcao acao={salvarArtigo} rotulo="Guardar artigo" limparAoSalvar>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={rotuloCampo} htmlFor="k-titulo">Título</label>
                  <input id="k-titulo" name="titulo" required maxLength={200} className={campo} />
                </div>
                <div>
                  <label className={rotuloCampo} htmlFor="k-tela">Aparece na tela (opcional)</label>
                  <input id="k-tela" name="tela" maxLength={80} className={campo} placeholder="/processos" />
                </div>
              </div>
              <label className={rotuloCampo} htmlFor="k-texto">Texto</label>
              <textarea id="k-texto" name="texto" rows={5} required maxLength={50000} className={campo} />
              <label className={rotuloCampo} htmlFor="k-etiquetas">Etiquetas (separadas por vírgula)</label>
              <input id="k-etiquetas" name="etiquetas" maxLength={200} className={campo} />
            </FormAcao>
          ) : null}
        </div>
      </Secao>
    </div>
  );
}

// --- 359: saída de colaborador ------------------------------------------------------------------

export async function Saida({ pessoaId }: { pessoaId?: string }) {
  const cfg = await carregar(() => api.configEquipe());
  if (falhou(cfg)) return <ErroCarga mensagem={cfg.erro} />;
  const escolhida = pessoaId ?? cfg.pessoas[0]?.id;
  const pend = escolhida ? await carregar(() => api.pendenciasDaPessoa(escolhida)) : null;
  return (
    <Secao titulo="Quem vai sair: o que fica para trás">
      <div className="flex flex-col gap-3 px-4 py-3">
        <form className="flex flex-wrap items-end gap-2" action="/equipe">
          <input type="hidden" name="aba" value="saida" />
          <div>
            <label className={rotuloCampo} htmlFor="s-pessoa">Pessoa</label>
            <select id="s-pessoa" name="pessoa" defaultValue={escolhida} className={campo}>
              {cfg.pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
          </div>
          <button type="submit" className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Ver</button>
        </form>
        {pend && !falhou(pend) ? (
          <>
            <p className="text-sm">
              <strong>{pend.pessoa}</strong>{pend.saidaEm ? ` · último dia em ${dataBr(pend.saidaEm)}` : ""}:
              {" "}{pend.processos.length} processo(s), {pend.prazos.length} prazo(s) aberto(s), {pend.tarefas.length} tarefa(s),
              {" "}{pend.audiencias.length} audiência(s) marcada(s) e {pend.clientes} cliente(s) cadastrado(s) por ela.
            </p>
            {pend.prazos.length ? (
              <ul className="flex flex-col gap-0.5 text-xs text-texto-suave">
                {pend.prazos.slice(0, 10).map((p) => <li key={p.id}>· {p.descricao} — vence em {dataBr(p.vence)}</li>)}
              </ul>
            ) : null}
            {cfg.gestao ? (
              <FormAcao acao={transferirCarteira} rotulo="Passar tudo para outra pessoa" variante="perigo" className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="id" value={escolhida} />
                <div>
                  <label className={rotuloCampo} htmlFor="s-para">Para</label>
                  <select id="s-para" name="paraId" required className={campo}>
                    {cfg.pessoas.filter((p) => p.id !== escolhida).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                  </select>
                </div>
              </FormAcao>
            ) : null}
            <p className="text-xs text-texto-suave">
              Passar a carteira troca o responsável dos processos, dos prazos abertos e das tarefas, e avisa quem recebeu. A agenda e o
              histórico continuam com o nome de quem fez.
            </p>
          </>
        ) : <Vazio texto="Escolha uma pessoa." />}
      </div>
    </Secao>
  );
}

export const hoje = hojeLocal;
