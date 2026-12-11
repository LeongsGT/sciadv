import Link from "next/link";
import {
  apagarCanalChat, assinarLoteImportacaoAcao, cancelarAusencia, desfazerLoteImportacaoAcao, marcarPasso, novaAusencia, novaChaveApi, novaFilial, novoCanalChat, redistribuirAusencia, responderProvaTreinamentoAcao, revogarChaveApi, testarCanalChat,
} from "@/app/acoes";
import { ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { ImportarOutros } from "@/components/importar-outros";
import { Correios, Webhooks } from "./_integracoes3";
import { FichaChegada } from "./_onboarding";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, dinheiro } from "@/lib/formato";

// Abas da tela Equipe (backlog 191 a 200).

async function carregar<T>(fn: () => Promise<T>): Promise<T | { erro: string }> {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}
const falhou = (x: unknown): x is { erro: string } => !!x && typeof x === "object" && !Array.isArray(x) && "erro" in x;
const MOTIVO: Record<string, string> = { ferias: "Férias", licenca: "Licença", saude: "Saúde", curso: "Curso", outro: "Outro" };
const horas = (min: number) => `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;

// --- 191: ausências ------------------------------------------------------------------------------------

export async function Ausencias({ gestao, eu, abrir }: { gestao: boolean; eu: string; abrir?: string }) {
  const [r, usuarios, pend] = await Promise.all([carregar(() => api.ausencias()), api.usuarios().catch(() => []), abrir ? carregar(() => api.pendenciasAusencia(abrir)) : Promise.resolve(null)]);
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  return (
    <div className="flex flex-col gap-4">
      <Secao titulo="Registrar ausência">
        <FormAcao acao={novaAusencia} rotulo="Registrar" className="grid gap-2 px-4 py-3 text-sm sm:grid-cols-3 sm:items-end">
          <div><label className={rotuloCampo} htmlFor="au-quem">Quem</label>
            <select id="au-quem" name="usuarioId" defaultValue={eu} disabled={!gestao} className={campo}>{usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}</select>
            {!gestao && <input type="hidden" name="usuarioId" value={eu} />}</div>
          <div><label className={rotuloCampo} htmlFor="au-ini">De</label><input id="au-ini" name="inicio" type="date" required className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="au-fim">Até</label><input id="au-fim" name="fim" type="date" required className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="au-mot">Motivo</label>
            <select id="au-mot" name="motivo" className={campo}>{Object.entries(MOTIVO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div><label className={rotuloCampo} htmlFor="au-sub">Substituto (recebe o que for atribuído)</label>
            <select id="au-sub" name="substitutoId" defaultValue="" className={campo}><option value="">Nenhum (só sem prazo no período; a gestão é avisada)</option>{usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}</select></div>
          <div><label className={rotuloCampo} htmlFor="au-obs">Observação</label><input id="au-obs" name="observacao" maxLength={500} className={campo} /></div>
        </FormAcao>
      </Secao>
      <Secao titulo="Ausências atuais e próximas" contagem={r.itens.length}>
        {!r.itens.length ? <Vazio texto="Ninguém ausente nem com férias marcadas." /> : (
          <ul className="divide-y divide-borda">
            {r.itens.map((a) => (
              <li key={a.id} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p><strong className="font-medium">{a.nome}</strong> · {MOTIVO[a.motivo]} de {dataBr(a.inicio)} a {dataBr(a.fim)}{a.fora_hoje && <span className="ml-2 rounded bg-atencao-fundo px-1.5 py-0.5 text-xs text-atencao">fora hoje</span>}</p>
                  <p className="text-xs text-texto-suave">{a.substituto ? `Substituto: ${a.substituto}` : "Sem substituto"} · {a.prazos_no_periodo} prazo(s) vencendo no período · {a.tarefas_abertas} tarefa(s) aberta(s){a.observacao ? ` · ${a.observacao}` : ""}</p>
                </div>
                <div className="flex shrink-0 gap-2 text-xs">
                  {gestao && <Link href={`/equipe?aba=ausencias&abrir=${a.id}`} className="rounded-md border border-borda px-2 py-1 hover:bg-fundo">Redistribuir</Link>}
                  {(gestao || a.usuario_id === eu) && <FormAcao acao={cancelarAusencia} rotulo="Cancelar" variante="secundario" className="flex items-center"><input type="hidden" name="id" value={a.id} /></FormAcao>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Secao>
      {pend && !falhou(pend) && (
        <Secao titulo="Redistribuir o que vence no período">
          <FormAcao acao={redistribuirAusencia} rotulo="Passar para quem assume" className="flex flex-col gap-2 px-4 py-3 text-sm">
            <input type="hidden" name="id" value={abrir} />
            <div className="sm:w-80"><label className={rotuloCampo} htmlFor="rd-para">Quem assume</label>
              <select id="rd-para" name="paraId" defaultValue={pend.substituto_id ?? ""} className={campo}><option value="" disabled>Escolha</option>{usuarios.filter((u) => u.id !== pend.usuario_id).map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}</select></div>
            {!pend.prazos.length && !pend.tarefas.length && <p className="text-texto-suave">Nada pendente nesse período.</p>}
            {pend.prazos.map((p) => <label key={p.id} className="flex items-center gap-2"><input type="checkbox" name="prazos" value={p.id} defaultChecked /> Prazo: {p.descricao} · vence {dataBr(p.vencimento)} · {p.numero_cnj}</label>)}
            {pend.tarefas.map((t) => <label key={t.id} className="flex items-center gap-2"><input type="checkbox" name="tarefas" value={t.id} defaultChecked /> Tarefa: {t.titulo}{t.data ? ` · ${dataBr(t.data)}` : ""}{t.numero_cnj ? ` · ${t.numero_cnj}` : ""}</label>)}
          </FormAcao>
        </Secao>
      )}
    </div>
  );
}

// --- 192: produtividade -------------------------------------------------------------------------------------

export async function Produtividade({ de, ate }: { de?: string; ate?: string }) {
  const r = await carregar(() => api.produtividade(de, ate));
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  const celula = "px-2 py-1.5 text-right tabular-nums";
  return (
    <Secao titulo={`Produtividade de ${dataBr(r.de)} a ${dataBr(r.ate)}`}>
      <form className="flex flex-wrap items-end gap-2 border-b border-borda px-4 py-2 text-sm">
        <input type="hidden" name="aba" value="produtividade" />
        <div><label className={rotuloCampo} htmlFor="pr-de">De</label><input id="pr-de" name="de" type="date" defaultValue={r.de} className={campo} /></div>
        <div><label className={rotuloCampo} htmlFor="pr-ate">Até</label><input id="pr-ate" name="ate" type="date" defaultValue={r.ate} className={campo} /></div>
        <button className="rounded-md border border-borda px-3 py-2 hover:bg-fundo">Ver</button>
      </form>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tabela de produtividade">
        <table className="w-full min-w-[48rem] text-sm">
          <thead><tr className="text-xs text-texto-suave">
            <th scope="col" className="px-2 py-1.5 text-left">Pessoa</th><th scope="col" className={celula}>Prazos cumpridos</th><th scope="col" className={celula}>No prazo</th>
            <th scope="col" className={celula}>Perdidos</th><th scope="col" className={celula}>Atrasados agora</th><th scope="col" className={celula}>Tarefas concluídas</th>
            <th scope="col" className={celula}>Horas</th><th scope="col" className={celula}>Carga: prazos 7 dias / tarefas</th>
          </tr></thead>
          <tbody>
            {r.pessoas.map((p) => (
              <tr key={p.id} className="border-t border-borda">
                <th scope="row" className="px-2 py-1.5 text-left font-normal">{p.nome}{p.ausente && <span className="ml-1 text-xs text-atencao">(ausente)</span>}</th>
                <td className={celula}>{p.prazos_cumpridos}</td>
                <td className={celula}>{p.prazos_cumpridos ? `${Math.round((p.prazos_no_prazo / p.prazos_cumpridos) * 100)}%` : "—"}</td>
                <td className={`${celula} ${p.prazos_perdidos ? "text-critico" : ""}`}>{p.prazos_perdidos}</td>
                <td className={`${celula} ${p.prazos_atrasados ? "text-atencao" : ""}`}>{p.prazos_atrasados}</td>
                <td className={celula}>{p.tarefas_concluidas}{p.devolucoes ? <span className="text-xs text-texto-suave"> ({p.devolucoes} devolvida(s))</span> : null}</td>
                <td className={celula}>{horas(p.minutos)}</td>
                <td className={celula}>{p.carga_prazos_semana} / {p.carga_tarefas}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-borda px-4 py-2 text-xs text-texto-suave">
        {r.todos ? "Para planejar e equilibrar a carga, não para ranquear: sem tempo de tela nem monitoramento. Cada pessoa vê só os próprios números." : "Seus números no período. A gestão vê os da equipe para equilibrar a carga."}
      </p>
    </Secao>
  );
}

// --- 196: treinamento ------------------------------------------------------------------------------------------

export async function Treinamento({ gestao, eu }: { gestao: boolean; eu: string }) {
  const [t, equipe, minha, acompanho] = await Promise.all([
    carregar(() => api.treinamento()), gestao ? carregar(() => api.treinamentoEquipe()) : Promise.resolve(null),
    eu ? api.onboardingDe(eu).catch(() => null) : Promise.resolve(null), api.onboardingAcompanho().catch(() => []),
  ]);
  if (falhou(t)) return <ErroCarga mensagem={t.erro} />;
  return (
    <div className="flex flex-col gap-4">
      {minha && <FichaChegada p={minha} gestao={false} eu={eu} />}
      {acompanho.filter((p) => !p.caso?.concluido_em).map((p) => <FichaChegada key={p.id} p={p} gestao={false} eu={eu} />)}
      <Secao titulo={`${t.titulo} · ${t.concluidos} de ${t.passos.length}`}>
        <ol className="divide-y divide-borda">
          {t.passos.map((p, i) => (
            <li key={p.id} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="font-medium">{i + 1}. {p.titulo}{p.concluido && <span className="ml-2 text-xs text-ok">✓ feito</span>}</p>
                <p className="text-texto-suave">{p.texto}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2 text-xs">
                <Link href={p.link} className="rounded-md border border-borda px-2 py-1 hover:bg-fundo">Ir</Link>
                <FormAcao acao={marcarPasso} rotulo={p.concluido ? "Desmarcar" : "Marcar como feito"} variante="secundario" className="flex items-center">
                  <input type="hidden" name="passo" value={p.id} />{p.concluido && <input type="hidden" name="desfazer" value="sim" />}
                </FormAcao>
              </div>
            </li>
          ))}
        </ol>
      </Secao>
      {equipe && !falhou(equipe) && (
        <Secao titulo="Andamento da equipe">
          <ul className="divide-y divide-borda">
            {equipe.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                <span>{p.nome}</span>
                <span className="flex items-center gap-2 text-xs text-texto-suave">
                  <span className="inline-block h-2 w-24 rounded-full bg-fundo" role="progressbar" aria-label={`Trilha de ${p.nome}`} aria-valuenow={p.concluidos} aria-valuemin={0} aria-valuemax={p.total}>
                    <span className="block h-2 rounded-full bg-ok" style={{ width: `${(p.concluidos / Math.max(1, p.total)) * 100}%` }} />
                  </span>
                  {p.concluidos}/{p.total}
                </span>
              </li>
            ))}
          </ul>
        </Secao>
      )}
      <ProvaCurta />
    </div>
  );
}

/** Prova curta do treinamento por papel (backlog 474), com registro de quem fez. */
async function ProvaCurta() {
  const prova = await api.provaTreinamento().catch(() => null);
  if (!prova) return null;
  return (
    <Secao titulo="Prova curta de conclusão (por papel)">
      <div className="flex flex-col gap-4 px-4 py-3 text-sm">
        <p className="text-xs text-texto-suave">
          Responda às {prova.perguntas.length} perguntas do seu perfil ({prova.papel}) para registrar a conclusão do treinamento.
        </p>
        <FormAcao acao={responderProvaTreinamentoAcao} rotulo="Enviar respostas" pendente="Corrigindo…" className="flex flex-col gap-3">
          <input type="hidden" name="papel" value={prova.papel} />
          <input type="hidden" name="total" value={String(prova.perguntas.length)} />
          {prova.perguntas.map((p) => (
            <fieldset key={p.indice} className="rounded-md border border-borda p-3">
              <legend className="px-1 text-sm font-medium">{p.indice + 1}. {p.enunciado}</legend>
              <div className="mt-2 flex flex-col gap-1.5">
                {p.opcoes.map((op, j) => (
                  <label key={j} className="flex items-start gap-2 text-xs">
                    <input type="radio" name={`r_${p.indice}`} value={String(j)} required className="mt-0.5" />
                    <span>{op}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </FormAcao>
        {prova.registros.length > 0 && (
          <div className="border-t border-borda pt-3">
            <p className="text-xs font-medium text-texto-suave">Registros de quem fez</p>
            <ul className="mt-1.5 divide-y divide-borda text-xs">
              {prova.registros.slice(0, 15).map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <span><strong>{r.usuario_nome}</strong> · {r.papel}</span>
                  <span className={r.aprovado ? "text-ok" : "text-atencao"}>
                    {r.acertos}/{r.total} ({r.aprovado ? "aprovado" : "refazer"}) · {dataBr(dataLocal(r.concluido_em))}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Secao>
  );
}

// --- 198 e 199: integrações ---------------------------------------------------------------------------------------

export async function Integracoes({ origem }: { origem: string }) {
  const [canais, chaves] = await Promise.all([carregar(() => api.canaisChat()), carregar(() => api.chavesApi())]);
  if (falhou(canais)) return <ErroCarga mensagem={canais.erro} />;
  if (falhou(chaves)) return <ErroCarga mensagem={chaves.erro} />;
  return (
    <div className="flex flex-col gap-4">
      <Secao titulo="Alertas no Teams ou no Slack" contagem={canais.length}>
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          <p className="text-xs text-texto-suave">
            Slack: crie um &quot;Incoming Webhook&quot; no canal. Teams: no canal, Workflows → &quot;Postar em um canal quando um pedido de webhook for recebido&quot;.
            Cole o endereço aqui. Os alertas dos níveis escolhidos chegam ao canal a cada 5 minutos.
          </p>
          {canais.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-borda px-3 py-2">
              <span>{c.tipo === "slack" ? "Slack" : "Teams"} · <strong className="font-medium">{c.nome}</strong> · …{c.urlFinal} · níveis: {c.niveis.join(", ")}
                {c.ultimo_erro ? <span className="text-critico"> · último erro: {c.ultimo_erro}</span> : c.ultimo_envio ? <span className="text-texto-suave"> · último envio {dataBr(dataLocal(c.ultimo_envio))}</span> : null}</span>
              <span className="flex gap-2">
                <FormAcao acao={testarCanalChat} rotulo="Testar" variante="secundario" className="flex items-center text-xs"><input type="hidden" name="id" value={c.id} /></FormAcao>
                <FormAcao acao={apagarCanalChat} rotulo="Remover" variante="secundario" className="flex items-center text-xs"><input type="hidden" name="id" value={c.id} /></FormAcao>
              </span>
            </div>
          ))}
          <FormAcao acao={novoCanalChat} rotulo="Ligar canal" className="grid gap-2 sm:grid-cols-4 sm:items-end">
            <div><label className={rotuloCampo} htmlFor="ch-tipo">Serviço</label><select id="ch-tipo" name="tipo" className={campo}><option value="teams">Microsoft Teams</option><option value="slack">Slack</option></select></div>
            <div><label className={rotuloCampo} htmlFor="ch-nome">Nome do canal</label><input id="ch-nome" name="nome" required maxLength={80} placeholder="Prazos críticos" className={campo} /></div>
            <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="ch-url">Endereço do webhook</label><input id="ch-url" name="url" type="url" required className={`${campo} font-mono`} /></div>
            <fieldset className="flex flex-wrap gap-3 text-xs sm:col-span-4">
              <legend className="sr-only">Níveis</legend>
              {[["critico", "Críticos"], ["alto", "Altos"], ["medio", "Médios"], ["informativo", "Informativos"]].map(([v, r]) => (
                <label key={v} className="flex items-center gap-1"><input type="checkbox" name="niveis" value={v} defaultChecked={v === "critico" || v === "alto"} /> {r}</label>
              ))}
            </fieldset>
          </FormAcao>
        </div>
      </Secao>

      <Secao titulo="API do SciAdv" contagem={chaves.filter((k) => !k.revogada_em).length}>
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          <p className="text-xs text-texto-suave">
            Para ligar outros sistemas (site, BI, ERP). Endereço: <span className="font-mono">{origem}/api/v1/</span> (processos, processos/&lt;id&gt;, prazos, clientes;
            com escrita: POST clientes e clientes/&lt;id&gt;/atendimentos). Mande a chave em <span className="font-mono">Authorization: Bearer sciadv_…</span>.
            Cada chave age com as permissões e a carteira de quem a criou; até 120 pedidos por minuto.
          
            {" "}Para BI (Power BI, Excel, Google Planilhas): <span className="font-mono">GET /v1/bi/processos.csv</span>, <span className="font-mono">prazos.csv</span>,{" "}
            <span className="font-mono">tarefas.csv</span>, <span className="font-mono">intimacoes.csv</span> e <span className="font-mono">lancamentos.csv</span> trazem a tabela inteira em CSV.
            No servidor próprio, com SCIADV_BI_DIR, os mesmos arquivos são gravados todo dia numa pasta.</p>
          {chaves.map((k) => (
            <div key={k.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-md border border-borda px-3 py-2 ${k.revogada_em ? "opacity-60" : ""}`}>
              <span><strong className="font-medium">{k.nome}</strong> · <span className="font-mono">sciadv_{k.prefixo}_…</span> · {k.escrita ? "leitura e escrita" : "só leitura"} · criada por {k.criado_por}
                {k.ultimo_uso ? ` · usada em ${dataBr(dataLocal(k.ultimo_uso))} (${k.usos})` : " · nunca usada"}{k.revogada_em ? " · revogada" : ""}</span>
              {!k.revogada_em && <FormAcao acao={revogarChaveApi} rotulo="Revogar" variante="perigo" className="flex items-center text-xs"><input type="hidden" name="id" value={k.id} /></FormAcao>}
            </div>
          ))}
          <FormAcao acao={novaChaveApi} rotulo="Criar chave" className="flex flex-wrap items-end gap-2">
            <div><label className={rotuloCampo} htmlFor="ck-nome">Para quê</label><input id="ck-nome" name="nome" required maxLength={80} placeholder="Ex.: site do escritório" className={campo} /></div>
            <label className="flex items-center gap-1 pb-2 text-xs"><input type="checkbox" name="escrita" /> Pode gravar (criar clientes e atendimentos)</label>
          </FormAcao>
          <p className="text-xs"><Link href="/integracoes/api" className="text-destaque underline">Documentação da API, com exemplos</Link> (para quem vai programar, ou para ligar no Zapier e no Make).</p>
        </div>
      </Secao>
      <Webhooks />
      <Correios />
    </div>
  );
}

// --- 195: filiais ---------------------------------------------------------------------------------------------------

export async function Filiais() {
  const r = await carregar(() => api.consolidado());
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  const celula = "px-2 py-1.5 text-right tabular-nums";
  return (
    <div className="flex flex-col gap-4">
      {r.escritorios.length > 0 && r.total && (
        <Secao titulo="Números consolidados do grupo">
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tabela consolidada">
            <table className="w-full min-w-[44rem] text-sm">
              <thead><tr className="text-xs text-texto-suave">
                <th scope="col" className="px-2 py-1.5 text-left">Escritório</th><th scope="col" className={celula}>Processos ativos</th><th scope="col" className={celula}>Novos no mês</th>
                <th scope="col" className={celula}>Prazos abertos</th><th scope="col" className={celula}>Vencidos</th><th scope="col" className={celula}>Recebido no mês</th><th scope="col" className={celula}>A receber</th><th scope="col" className={celula}>Pessoas</th>
              </tr></thead>
              <tbody>
                {r.escritorios.map((e) => (
                  <tr key={e.id} className="border-t border-borda">
                    <th scope="row" className="px-2 py-1.5 text-left font-normal">{e.nome}{e.atual ? " (este)" : ""}</th>
                    <td className={celula}>{e.processos_ativos}</td><td className={celula}>{e.processos_novos_mes}</td><td className={celula}>{e.prazos_abertos}</td>
                    <td className={`${celula} ${e.prazos_vencidos ? "text-critico" : ""}`}>{e.prazos_vencidos}</td><td className={celula}>{dinheiro(e.recebido_mes)}</td>
                    <td className={celula}>{dinheiro(e.a_receber)}</td><td className={celula}>{e.pessoas}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-borda font-medium">
                  <th scope="row" className="px-2 py-1.5 text-left">Total</th>
                  <td className={celula}>{r.total.processos_ativos}</td><td className={celula}>{r.total.processos_novos_mes}</td><td className={celula}>{r.total.prazos_abertos}</td>
                  <td className={celula}>{r.total.prazos_vencidos}</td><td className={celula}>{dinheiro(r.total.recebido_mes ?? 0)}</td><td className={celula}>{dinheiro(r.total.a_receber ?? 0)}</td><td className={celula}>{r.total.pessoas}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Secao>
      )}
      <Secao titulo="Nova filial nesta instalação">
        <FormAcao acao={novaFilial} rotulo="Criar filial" className="grid gap-2 px-4 py-3 text-sm sm:grid-cols-2">
          <p className="text-xs text-texto-suave sm:col-span-2">
            A filial é um escritório separado (processos, clientes e financeiro próprios) no mesmo servidor, com os números somados aqui. Quem administra a filial
            entra com outro e-mail; cada pessoa de lá é convidada pela própria filial.
          </p>
          <div><label className={rotuloCampo} htmlFor="fl-nome">Nome da filial</label><input id="fl-nome" name="nome" required maxLength={200} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="fl-cnpj">CNPJ (opcional)</label><input id="fl-cnpj" name="cnpj" inputMode="numeric" className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="fl-adm">Quem administra</label><input id="fl-adm" name="administrador" required maxLength={200} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="fl-email">E-mail de acesso</label><input id="fl-email" name="email" type="email" required className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="fl-senha">Senha inicial (10+ caracteres)</label><input id="fl-senha" name="senha" type="password" required minLength={10} autoComplete="new-password" className={campo} /></div>
        </FormAcao>
      </Secao>
    </div>
  );
}

// --- 200 e 467 a 475: importação, conferência assinada e desfazer lote ---------------------------------------------

export async function Importar() {
  const lotes = await api.lotesImportacao().catch(() => []);
  return (
    <div className="flex flex-col gap-4">
      <Secao titulo="Trazer dados de outro sistema">
        <div className="px-4 py-3"><ImportarOutros /></div>
      </Secao>
      <Secao titulo="Lotes importados, conferência e desfazer" contagem={lotes.length}>
        {lotes.length === 0 ? (
          <Vazio texto="Nenhuma importação confirmada ainda. Faça um ensaio primeiro para conferir o resultado." />
        ) : (
          <ul className="divide-y divide-borda text-sm">
            {lotes.map((l) => (
              <li key={l.id} className="flex flex-col gap-2 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">
                      {l.tipo} · {l.sistema_origem} · <span className="font-normal text-texto-suave">{l.arquivo}</span>
                    </p>
                    <p className="text-xs text-texto-suave">
                      {l.resumo.importadas ?? 0} importada(s) de {l.resumo.total ?? 0}
                      {l.resumo.duplicadas ? ` · ${l.resumo.duplicadas} duplicada(s)` : ""}
                      {l.resumo.rejeitadas ? ` · ${l.resumo.rejeitadas} rejeitada(s)` : ""}
                      {" · "}por {l.criado_por} em {dataBr(dataLocal(l.criado_em))}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {l.desfeita_em ? (
                      <span className="rounded bg-fundo px-2 py-1 text-texto-suave">
                        Desfeita por {l.desfeita_por ?? "gestão"} em {dataBr(dataLocal(l.desfeita_em))}
                      </span>
                    ) : (
                      <>
                        {l.assinada_em ? (
                          <span className="rounded bg-fundo px-2 py-1 text-ok">
                            Conferência assinada por {l.assinada_por ?? "gestão"} em {dataBr(dataLocal(l.assinada_em))}
                          </span>
                        ) : (
                          <FormAcao acao={assinarLoteImportacaoAcao} rotulo="Assinar conferência" variante="secundario" className="flex items-center gap-2">
                            <input type="hidden" name="id" value={l.id} />
                          </FormAcao>
                        )}
                        <FormAcao acao={desfazerLoteImportacaoAcao} rotulo="Desfazer importação" variante="perigo" className="flex items-center gap-2">
                          <input type="hidden" name="id" value={l.id} />
                        </FormAcao>
                      </>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </div>
  );
}
