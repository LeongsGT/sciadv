import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { aceitarTarefa, apagarTipoTarefa, calcularBonus, devolverDelegacao, entrarEmFoco, sairDoFoco, salvarConfigEquipe, salvarMetaPontos, salvarPessoaEquipe, salvarTipoTarefa } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dinheiro, hojeLocal } from "@/lib/formato";

export const metadata: Metadata = { title: "Produtividade" };

// Produtividade por peso (backlog 341 a 347): o peso de cada tarefa, a meta, o custo do ponto, o
// bônus e o que cabe no dia.

const ABAS = [
  { id: "placar", rotulo: "Placar" },
  { id: "pesos", rotulo: "Peso das tarefas" },
  { id: "custo", rotulo: "Custo e bônus" },
  { id: "combinado", rotulo: "Combinado da equipe" },
] as const;

const SITUACAO: Record<string, { texto: string; tom: string }> = {
  sem_meta: { texto: "sem meta", tom: "text-texto-suave" },
  no_caminho: { texto: "no caminho", tom: "text-ok" },
  abaixo: { texto: "um pouco abaixo", tom: "text-aviso" },
  muito_abaixo: { texto: "bem abaixo", tom: "text-critico" },
  acima: { texto: "acima", tom: "text-ok" },
  muito_acima: { texto: "bem acima", tom: "text-aviso" },
};

export default function Pontos({ searchParams }: PageProps<"/pontos">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Produtividade</h1>
        <p className="text-sm text-texto-suave">
          Mede o trabalho entregue, não a hora de chegada: cada tipo de tarefa vale um peso em pontos, combinado pela equipe com a gestão.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/pontos">["searchParams"] }) {
  const sp = await searchParams;
  const aba = ABAS.some((a) => a.id === sp.aba) ? (sp.aba as (typeof ABAS)[number]["id"]) : "placar";
  return (
    <>
      <nav className="flex flex-wrap gap-1 border-b border-borda" aria-label="Seções da produtividade">
        {ABAS.map((a) => (
          <Link key={a.id} href={`/pontos?aba=${a.id}`} aria-current={aba === a.id ? "page" : undefined}
                className={`-mb-px border-b-2 px-3 py-2 text-sm ${aba === a.id ? "border-destaque font-medium" : "border-transparent text-texto-suave hover:text-texto"}`}>{a.rotulo}</Link>
        ))}
      </nav>
      <Suspense fallback={<Carregando />}>
        {aba === "pesos" ? <Pesos /> : aba === "custo" ? <CustoEBonus /> : aba === "combinado" ? <Combinado /> : <PlacarDoPeriodo />}
      </Suspense>
    </>
  );
}

async function carregar<T>(fn: () => Promise<T>): Promise<T | { erro: string }> {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}
const falhou = (x: unknown): x is { erro: string } => !!x && typeof x === "object" && !Array.isArray(x) && "erro" in x;

// --- 342: o placar do período -------------------------------------------------------------------

async function PlacarDoPeriodo() {
  const r = await carregar(() => api.placar());
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  const mes = `${hojeLocal().slice(0, 7)}-01`;
  return (
    <div className="flex flex-col gap-3">
      <Secao titulo={`Pontos de ${r.de} a ${r.ate}`}>
        <div className="flex flex-col gap-3 px-4 py-3">
          <p className="text-sm">
            Equipe: <strong>{r.pontosEquipe}</strong> ponto(s){r.metaEquipe ? ` de uma meta de ${r.metaEquipe}` : " (sem meta do escritório)"} ·
            {" "}dia {r.dias.corridos} de {r.dias.totais}
          </p>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-texto-suave">
              <tr>
                <th className="py-1">Pessoa</th><th className="py-1">Pontos</th><th className="py-1">Esperado até hoje</th>
                <th className="py-1">Tarefas</th><th className="py-1">Horas</th><th className="py-1">Prazos no prazo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borda">
              {r.pessoas.map((p) => (
                <tr key={p.id}>
                  <td className="py-1.5">{p.nome}</td>
                  <td className="py-1.5 font-medium">{p.pontos}</td>
                  <td className={`py-1.5 ${SITUACAO[p.situacao]?.tom ?? ""}`}>
                    {p.esperado === null ? "—" : `${p.esperado} · ${SITUACAO[p.situacao]?.texto ?? p.situacao}`}
                  </td>
                  <td className="py-1.5">{p.tarefas}</td>
                  <td className="py-1.5">{(p.minutos / 60).toFixed(1)}</td>
                  <td className="py-1.5">{p.prazos_no_prazo}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-texto-suave">
            A comparação é com o esperado <strong>até hoje</strong>, não com a meta do mês inteiro: no dia 5 ninguém devia ter feito o mês todo.
          </p>
        </div>
      </Secao>
      {r.todos ? (
        <Secao titulo="Metas do mês">
          <div className="grid grid-cols-1 gap-3 px-4 py-3 sm:grid-cols-2">
            <FormAcao acao={salvarMetaPontos} rotulo="Guardar meta da pessoa">
              <input type="hidden" name="mes" value={mes} />
              <label className={rotuloCampo} htmlFor="meta-pessoa">Pessoa</label>
              <select id="meta-pessoa" name="usuarioId" className={campo}>
                {r.pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
              </select>
              <label className={rotuloCampo} htmlFor="meta-pontos">Pontos no mês</label>
              <input id="meta-pontos" name="pontos" type="number" min={0} required className={campo} />
            </FormAcao>
            <FormAcao acao={salvarMetaPontos} rotulo="Guardar meta do escritório">
              <input type="hidden" name="mes" value={mes} />
              <label className={rotuloCampo} htmlFor="meta-equipe">Pontos do escritório no mês</label>
              <input id="meta-equipe" name="pontos" type="number" min={0} required defaultValue={r.metaEquipe ?? ""} className={campo} />
            </FormAcao>
          </div>
        </Secao>
      ) : null}
      <MeuDia />
      <EsperandoRecebi />
      <Foco />
    </div>
  );
}

/** 358: o que delegaram para mim e ainda não aceitei. */
async function EsperandoRecebi() {
  const r = await carregar(() => api.tarefas("minhas"));
  if (falhou(r)) return null;
  const esperando = r.filter((t) => t.delegada_em && !t.aceita_em && t.status !== "concluida" && t.status !== "cancelada");
  if (!esperando.length) return null;
  return (
    <Secao titulo="Esperando o seu “recebi”" contagem={esperando.length}>
      <ul className="divide-y divide-borda">
        {esperando.map((t) => (
          <li key={t.id} className="flex flex-col gap-2 px-4 py-3 text-sm">
            <div>
              <span className="font-medium">{t.titulo}</span>
              <span className="text-xs text-texto-suave">
                {t.delegada_por ? ` · delegada por ${t.delegada_por}` : ""}{t.numero_cnj ? ` · ${t.numero_cnj}` : ""}
              </span>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <FormAcao acao={aceitarTarefa} rotulo="Recebi" className="contents">
                <input type="hidden" name="id" value={t.id} />
              </FormAcao>
              <FormAcao acao={devolverDelegacao} rotulo="Não consigo pegar" variante="secundario" className="flex items-end gap-2">
                <input type="hidden" name="id" value={t.id} />
                <label className="sr-only" htmlFor={`motivo-${t.id}`}>Motivo</label>
                <input id={`motivo-${t.id}`} name="motivo" required maxLength={500} placeholder="Motivo" className={`${campo} w-56 max-w-full`} />
              </FormAcao>
            </div>
          </li>
        ))}
      </ul>
    </Secao>
  );
}

/** 348: um tempo sem ser interrompido. O crítico passa sempre. */
async function Foco() {
  const r = await carregar(() => api.foco());
  if (falhou(r)) return null;
  return (
    <Secao titulo="Foco">
      <div className="flex flex-col gap-2 px-4 py-3 text-sm">
        {r.meu ? (
          <>
            <p>Em foco até {new Date(r.meu.ate).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })}
              {r.meu.motivo ? ` · ${r.meu.motivo}` : ""}.</p>
            <FormAcao acao={sairDoFoco} rotulo="Encerrar o foco" variante="secundario" className="contents">{null}</FormAcao>
          </>
        ) : (
          <FormAcao acao={entrarEmFoco} rotulo="Entrar em foco" className="flex flex-wrap items-end gap-2">
            <div>
              <label className={rotuloCampo} htmlFor="foco-min">Por quanto tempo</label>
              <select id="foco-min" name="minutos" defaultValue="60" className={campo}>
                <option value="30">30 minutos</option>
                <option value="60">1 hora</option>
                <option value="120">2 horas</option>
                <option value="240">4 horas</option>
              </select>
            </div>
            <div className="min-w-[min(14rem,100%)] flex-1">
              <label className={rotuloCampo} htmlFor="foco-motivo">No quê (opcional)</label>
              <input id="foco-motivo" name="motivo" maxLength={200} className={campo} />
            </div>
          </FormAcao>
        )}
        <p className="text-xs text-texto-suave">
          No foco, o celular só toca para o que é crítico (prazo de hoje, plantão). O sino continua guardando tudo para depois.
        </p>
      </div>
    </Secao>
  );
}

/** 347: o que cabe no dia, e o que foi empurrado. */
async function MeuDia() {
  const r = await carregar(() => api.meuDia());
  if (falhou(r)) return null;
  return (
    <Secao titulo="O meu dia">
      <div className="flex flex-col gap-2 px-4 py-3 text-sm">
        <p className={r.estourou ? "text-aviso" : ""}>
          {r.usado} de {r.capacidade} pontos{r.estourou ? " — o dia já estourou por causa do que não dá para empurrar." : ""}
        </p>
        {r.cabe.length ? (
          <ul className="flex flex-col gap-0.5">
            {r.cabe.map((i) => (
              <li key={i.id} className="flex flex-wrap justify-between gap-2">
                <span>{i.inadiavel ? "⚠ " : ""}{i.titulo}</span>
                <span className="text-xs text-texto-suave">{i.pontos} pts{i.quando ? ` · ${i.quando}` : ""}</span>
              </li>
            ))}
          </ul>
        ) : <Vazio texto="Nada para hoje." />}
        {r.empurrado.length ? (
          <details>
            <summary className="cursor-pointer text-xs text-texto-suave">{r.empurrado.length} item(ns) que não cabem hoje</summary>
            <ul className="mt-1 flex flex-col gap-0.5 text-xs text-texto-suave">
              {r.empurrado.map((i) => <li key={i.id}>{i.titulo} · {i.pontos} pts</li>)}
            </ul>
          </details>
        ) : null}
      </div>
    </Secao>
  );
}

// --- 341 e 346: peso das tarefas ----------------------------------------------------------------

async function Pesos() {
  const [t, p] = await Promise.all([carregar(() => api.tiposTarefa()), carregar(() => api.pesos())]);
  if (falhou(t)) return <ErroCarga mensagem={t.erro} />;
  const pesos = falhou(p) ? [] : p.itens;
  return (
    <div className="flex flex-col gap-3">
      <Secao titulo="Quanto vale cada tipo de tarefa" contagem={t.itens.length}>
        <div className="flex flex-col gap-3 px-4 py-3">
          <p className="text-xs text-texto-suave">
            Uma tarefa de 15 minutos pode valer 8 pontos e uma de uma hora, 150: o que conta é o que ela exige, não o relógio. O SciAdv
            sugere, a equipe ajusta com a gestão.
          </p>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-texto-suave">
              <tr><th className="py-1">Tipo</th><th className="py-1">Pontos</th><th className="py-1">Tempo típico</th><th className="py-1">Tempo real (mediana)</th><th className="py-1">Sugestão</th><th className="py-1" /></tr>
            </thead>
            <tbody className="divide-y divide-borda">
              {t.itens.map((tipo) => {
                const peso = pesos.find((x) => x.tipo === tipo.nome);
                return (
                  <tr key={tipo.id} className={tipo.ativo ? "" : "opacity-60"}>
                    <td className="py-1.5">{tipo.nome}{tipo.ativo ? "" : " (desligado)"}</td>
                    <td className="py-1.5">{tipo.pontos}</td>
                    <td className="py-1.5">{tipo.minutos_tipicos ? `${tipo.minutos_tipicos} min` : "—"}</td>
                    <td className="py-1.5">{peso?.minutosMedianos ? `${peso.minutosMedianos} min (${peso.amostras})` : "—"}</td>
                    <td className="py-1.5">
                      {peso?.sugestao
                        ? <span className={peso.diferencaPct && Math.abs(peso.diferencaPct) > 20 ? "text-aviso" : ""}>{peso.sugestao} ({peso.diferencaPct! > 0 ? "+" : ""}{peso.diferencaPct}%)</span>
                        : <span className="text-texto-suave">sem amostra</span>}
                    </td>
                    <td className="py-1.5">
                      {t.gestao ? (
                        <FormAcao acao={apagarTipoTarefa} rotulo={tipo.usos ? "Desligar" : "Apagar"} variante="secundario" className="contents">
                          <input type="hidden" name="id" value={tipo.id} />
                        </FormAcao>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {t.gestao ? (
            <FormAcao acao={salvarTipoTarefa} rotulo="Guardar tipo" limparAoSalvar className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className={rotuloCampo} htmlFor="tt-nome">Tipo de tarefa</label>
                <input id="tt-nome" name="nome" required maxLength={80} className={campo} list="tipos-existentes" />
                <datalist id="tipos-existentes">{t.itens.map((x) => <option key={x.id} value={x.nome} />)}</datalist>
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="tt-pontos">Pontos</label>
                <input id="tt-pontos" name="pontos" type="number" min={1} max={1000} required className={campo} />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="tt-min">Tempo típico (min)</label>
                <input id="tt-min" name="minutosTipicos" type="number" min={1} max={2400} className={campo} />
              </div>
            </FormAcao>
          ) : <p className="text-xs text-texto-suave">Só sócio ou coordenação muda o peso.</p>}
          <p className="text-xs text-texto-suave">
            A sugestão compara o peso combinado com o tempo apontado de verdade (horas). Ela só aparece com 5 ou mais tarefas
            cronometradas, e serve para a conversa, não para mandar.
          </p>
        </div>
      </Secao>
    </div>
  );
}

// --- 343 e 345: custo por ponto e bônus ---------------------------------------------------------

async function CustoEBonus() {
  const [c, b] = await Promise.all([carregar(() => api.custoPorPonto(6)), carregar(() => api.bonus())]);
  if (falhou(c)) return <ErroCarga mensagem={c.erro} />;
  if (c.aviso) return <Secao titulo="Custo e bônus"><p className="px-4 py-3 text-sm text-texto-suave">{c.aviso}</p></Secao>;
  const hoje = hojeLocal();
  return (
    <div className="flex flex-col gap-3">
      <Secao titulo="Quanto custa um ponto">
        <div className="flex flex-col gap-2 px-4 py-3 text-sm">
          <p className="text-xs text-texto-suave">
            A despesa paga do mês dividida pelos pontos entregues. Serve para saber quanto custa cada tipo de trabalho e para precificar.
          </p>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-texto-suave">
              <tr><th className="py-1">Mês</th><th className="py-1">Despesa paga</th><th className="py-1">Pontos</th><th className="py-1">Custo por ponto</th></tr>
            </thead>
            <tbody className="divide-y divide-borda">
              {c.meses.map((m) => (
                <tr key={m.mes}>
                  <td className="py-1.5">{m.mes}</td>
                  <td className="py-1.5">{dinheiro(m.despesasCentavos / 100)}</td>
                  <td className="py-1.5">{m.pontos}</td>
                  <td className="py-1.5">{m.custoPorPontoCentavos === null ? "—" : dinheiro(m.custoPorPontoCentavos / 100)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Secao>
      <Secao titulo="Bônus do período">
        <div className="flex flex-col gap-3 px-4 py-3">
          <FormAcao acao={calcularBonus} rotulo="Simular" className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div>
              <label className={rotuloCampo} htmlFor="b-inicio">De</label>
              <input id="b-inicio" name="inicio" type="date" required defaultValue={`${hoje.slice(0, 7)}-01`} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="b-fim">Até</label>
              <input id="b-fim" name="fim" type="date" required defaultValue={hoje} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="b-total">Total (R$)</label>
              <input id="b-total" name="totalReais" inputMode="decimal" required className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="b-peso">Peso dos pontos</label>
              <select id="b-peso" name="pesoPontos" defaultValue="0.7" className={campo}>
                <option value="1">só pontos</option>
                <option value="0.7">70% pontos</option>
                <option value="0.5">metade e metade</option>
                <option value="0">só prazos no prazo</option>
              </select>
              <input type="hidden" name="pesoPrazos" value="0.3" />
            </div>
          </FormAcao>
          <p className="text-xs text-texto-suave">
            Simular não guarda nada. Fechar guarda a divisão do período, com quem recebeu quanto, e só o sócio administrador faz.
          </p>
          {!falhou(b) && b.itens.length ? (
            <ul className="divide-y divide-borda">
              {b.itens.map((p) => (
                <li key={p.id} className="py-2 text-sm">
                  <p className="font-medium">{p.inicio} a {p.fim} · {dinheiro(Number(p.total_centavos) / 100)}{p.fechado_em ? "" : " (aberto)"}</p>
                  <p className="text-xs text-texto-suave">
                    {p.itens.map((i) => `${i.nome}: ${dinheiro(Number(i.valor_centavos) / 100)}`).join(" · ")}
                  </p>
                </li>
              ))}
            </ul>
          ) : <Vazio texto="Nenhum bônus fechado ainda." />}
        </div>
      </Secao>
    </div>
  );
}

// --- 342, 347, 352, 357 e 358: o combinado da equipe --------------------------------------------

async function Combinado() {
  const r = await carregar(() => api.configEquipe());
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  return (
    <div className="flex flex-col gap-3">
      <Secao titulo="O combinado do escritório">
        {r.gestao ? (
          <FormAcao acao={salvarConfigEquipe} rotulo="Guardar" className="grid grid-cols-1 gap-3 px-4 py-3 sm:grid-cols-2">
            <div>
              <label className={rotuloCampo} htmlFor="c-pontos">Pontos que cabem num dia</label>
              <input id="c-pontos" name="pontosPorDia" type="number" min={1} max={1000} defaultValue={r.config.pontos_por_dia} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="c-max">Teto de processos por pessoa (vazio: sem teto)</label>
              <input id="c-max" name="maxProcessos" type="number" min={1} defaultValue={r.config.max_processos ?? ""} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="c-horas">Jornada semanal (horas)</label>
              <input id="c-horas" name="horasSemana" inputMode="decimal" defaultValue={r.config.horas_semana} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="c-aceite">Horas para aceitar a tarefa delegada</label>
              <input id="c-aceite" name="aceiteHoras" type="number" min={1} max={168} defaultValue={r.config.aceite_horas} className={campo} />
            </div>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" name="exigirAceite" defaultChecked={r.config.exigir_aceite} />
              A tarefa delegada espera o &quot;recebi&quot;; sem aceite no prazo, volta para quem delegou
            </label>
          </FormAcao>
        ) : (
          <p className="px-4 py-3 text-sm text-texto-suave">
            {r.config.pontos_por_dia} pontos por dia, jornada de {r.config.horas_semana} horas
            {r.config.max_processos ? `, teto de ${r.config.max_processos} processos` : ""}. Só a gestão muda.
          </p>
        )}
      </Secao>
      <Secao titulo="Por pessoa" contagem={r.pessoas.length}>
        <div className="flex flex-col divide-y divide-borda px-4">
          {r.pessoas.map((p) => (
            <div key={p.id} className="py-3">
              {r.gestao ? (
                <FormAcao acao={salvarPessoaEquipe} rotulo="Guardar" variante="secundario" className="grid grid-cols-1 items-end gap-2 sm:grid-cols-5">
                  <input type="hidden" name="id" value={p.id} />
                  <div className="sm:col-span-1">
                    <span className="text-sm">{p.nome}</span>
                    <span className="block text-xs text-texto-suave">{p.processos} processo(s)</span>
                  </div>
                  <div>
                    <label className={rotuloCampo} htmlFor={`p-pontos-${p.id}`}>Pontos/dia</label>
                    <input id={`p-pontos-${p.id}`} name="pontosPorDia" type="number" min={1} defaultValue={p.pontos_por_dia ?? ""} className={campo} />
                  </div>
                  <div>
                    <label className={rotuloCampo} htmlFor={`p-max-${p.id}`}>Teto</label>
                    <input id={`p-max-${p.id}`} name="maxProcessos" type="number" min={1} defaultValue={p.max_processos ?? ""} className={campo} />
                  </div>
                  <div>
                    <label className={rotuloCampo} htmlFor={`p-horas-${p.id}`}>Horas/semana</label>
                    <input id={`p-horas-${p.id}`} name="horasSemana" inputMode="decimal" defaultValue={p.horas_semana ?? ""} className={campo} />
                  </div>
                  <div>
                    <label className={rotuloCampo} htmlFor={`p-saida-${p.id}`}>Último dia</label>
                    <input id={`p-saida-${p.id}`} name="saidaEm" type="date" defaultValue={p.saida_em ?? ""} className={campo} />
                  </div>
                </FormAcao>
              ) : (
                <p className="text-sm">
                  {p.nome} · {p.processos} processo(s)
                  <span className="text-xs text-texto-suave">
                    {p.pontos_por_dia ? ` · ${p.pontos_por_dia} pontos/dia` : ""}{p.horas_semana ? ` · ${p.horas_semana} h/semana` : ""}
                  </span>
                </p>
              )}
            </div>
          ))}
        </div>
      </Secao>
    </div>
  );
}
