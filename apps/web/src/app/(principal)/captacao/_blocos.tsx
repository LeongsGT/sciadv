import Link from "next/link";
import {
  calcularScore, criarProposta, decidirPublicidade, enviarProposta, fecharProposta, guardarPublicidade, indicarPorParceiro,
  mexerProposta, salvarOrigem, salvarParceiro,
} from "@/app/acoes";
import { ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dinheiro } from "@/lib/formato";

// Captação (backlog 305, 311, 312, 313, 319, 320): proposta de honorários, score do caso, origem
// do lead, parceiros que indicam, publicidade pelo Provimento 205/2021 e o relatório.

async function carregar<T>(fn: () => Promise<T>): Promise<T | { erro: string }> {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}
const falhou = (x: unknown): x is { erro: string } => !!x && typeof x === "object" && !Array.isArray(x) && "erro" in x;

const ESTADO_PROPOSTA: Record<string, string> = {
  rascunho: "Rascunho", enviada: "Enviada", aceita: "Aceita", recusada: "Recusada", vencida: "Venceu sem resposta",
};
const ONDE: Record<string, string> = {
  site: "Site", instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", google: "Google", whatsapp: "WhatsApp", impresso: "Impresso", outro: "Outro",
};

/** Resumo de uma opção da proposta, em palavras. */
function opcaoEmPalavras(o: { entrada: number; parcelas: number; valorParcela: number; exitoPct: number | null }): string {
  const partes: string[] = [];
  if (o.entrada > 0) partes.push(`entrada de ${dinheiro(o.entrada)}`);
  if (o.valorParcela > 0) partes.push(`${o.parcelas}× ${dinheiro(o.valorParcela)}`);
  if (o.exitoPct) partes.push(`${o.exitoPct}% de êxito`);
  return partes.join(" + ") || "sem valor";
}

// --- 313: propostas -----------------------------------------------------------------------------

export async function Propostas() {
  const [p, f] = await Promise.all([carregar(() => api.propostas()), carregar(() => api.funil())]);
  if (falhou(p)) return <ErroCarga mensagem={p.erro} />;
  const abertos = falhou(f) ? [] : f.itens.filter((o) => o.etapa === "lead" || o.etapa === "proposta");
  return (
    <Secao titulo="Propostas de honorários" contagem={p.itens.length}>
      <div className="flex flex-col gap-3 px-4 py-3">
        <details className="rounded border border-borda px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium text-destaque">+ Nova proposta, com até três opções</summary>
          <FormAcao acao={criarProposta} rotulo="Criar proposta" limparAoSalvar className="mt-3 flex flex-col gap-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={rotuloCampo} htmlFor="p-oport">Lead</label>
                <select id="p-oport" name="oportunidadeId" required className={campo}>
                  {abertos.map((o) => <option key={o.id} value={o.id}>{o.pessoa} — {o.titulo}</option>)}
                </select>
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="p-val">Vale até</label>
                <input id="p-val" name="validade" type="date" required className={campo} />
              </div>
            </div>
            {[0, 1, 2].map((i) => (
              <fieldset key={i} className="rounded border border-borda px-3 py-2">
                <legend className="px-1 text-xs text-texto-suave">Opção {i + 1}{i ? " (se quiser)" : ""}</legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
                  <div className="sm:col-span-2">
                    <label className={rotuloCampo} htmlFor={`p-nome${i}`}>Nome</label>
                    <input id={`p-nome${i}`} name={`nome${i}`} maxLength={80} className={campo} placeholder={i ? "" : "Só êxito"} required={i === 0} />
                  </div>
                  <div>
                    <label className={rotuloCampo} htmlFor={`p-ent${i}`}>Entrada</label>
                    <input id={`p-ent${i}`} name={`entrada${i}`} inputMode="decimal" className={campo} />
                  </div>
                  <div>
                    <label className={rotuloCampo} htmlFor={`p-par${i}`}>Parcelas</label>
                    <input id={`p-par${i}`} name={`parcelas${i}`} type="number" min={1} max={60} defaultValue={1} className={campo} />
                  </div>
                  <div>
                    <label className={rotuloCampo} htmlFor={`p-vp${i}`}>Cada parcela</label>
                    <input id={`p-vp${i}`} name={`valorParcela${i}`} inputMode="decimal" className={campo} />
                  </div>
                  <div className="sm:col-span-4">
                    <label className={rotuloCampo} htmlFor={`p-desc${i}`}>O que está incluído</label>
                    <input id={`p-desc${i}`} name={`descricao${i}`} maxLength={500} className={campo} />
                  </div>
                  <div>
                    <label className={rotuloCampo} htmlFor={`p-ex${i}`}>Êxito (%)</label>
                    <input id={`p-ex${i}`} name={`exitoPct${i}`} inputMode="decimal" className={campo} />
                  </div>
                </div>
              </fieldset>
            ))}
          </FormAcao>
        </details>
        {!p.itens.length ? <Vazio texto="Nenhuma proposta ainda. A proposta vai por link: a pessoa escolhe a opção e responde sem precisar de senha." /> : (
          <ul className="divide-y divide-borda">
            {p.itens.map((pr) => (
              <li key={pr.id} className="flex flex-col gap-2 py-3">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="text-sm font-medium">{pr.pessoa}</span>
                  <span className="text-sm text-texto-suave">{pr.titulo}</span>
                  <span className="rounded border border-borda px-1.5 py-0.5 text-[11px] text-texto-suave">{ESTADO_PROPOSTA[pr.estado] ?? pr.estado}</span>
                  <span className="text-xs text-texto-suave">vale até {dataBr(pr.validade)}</span>
                </div>
                <ol className="flex flex-col gap-0.5 text-xs text-texto-suave">
                  {pr.opcoes.map((o, i) => (
                    <li key={i} className={pr.opcao_aceita === i ? "font-medium text-texto" : undefined}>
                      {i + 1}. {o.nome}: {opcaoEmPalavras(o)}{pr.opcao_aceita === i ? " — escolhida" : ""}
                    </li>
                  ))}
                </ol>
                {pr.motivo_recusa ? <p className="text-xs text-texto-suave">Motivo da recusa: {pr.motivo_recusa}</p> : null}
                <div className="flex flex-wrap items-center gap-2">
                  {pr.estado === "rascunho" || pr.estado === "enviada" ? (
                    <FormAcao acao={enviarProposta} rotulo={pr.estado === "enviada" ? "Enviar de novo" : "Enviar"} variante="secundario" className="flex items-end gap-2">
                      <input type="hidden" name="id" value={pr.id} />
                      <label className="sr-only" htmlFor={`canal-${pr.id}`}>Por onde</label>
                      <select id={`canal-${pr.id}`} name="canal" defaultValue="whatsapp" className={`${campo} w-32`}>
                        <option value="whatsapp">WhatsApp</option>
                        <option value="email">E-mail</option>
                      </select>
                    </FormAcao>
                  ) : null}
                  {pr.estado === "aceita" || pr.estado === "enviada" ? (
                    <FormAcao acao={fecharProposta} rotulo="Fechar: gerar contrato e parcelas" className="flex items-end gap-2">
                      <input type="hidden" name="id" value={pr.id} />
                      <label className="sr-only" htmlFor={`op-${pr.id}`}>Opção</label>
                      <select id={`op-${pr.id}`} name="opcao" defaultValue={String(pr.opcao_aceita ?? 0)} className={`${campo} w-28`}>
                        {pr.opcoes.map((o, i) => <option key={i} value={i}>{o.nome}</option>)}
                      </select>
                    </FormAcao>
                  ) : null}
                  {pr.estado === "enviada" ? (
                    <FormAcao acao={mexerProposta} rotulo="A pessoa recusou" variante="perigo" className="flex items-end gap-2">
                      <input type="hidden" name="id" value={pr.id} />
                      <input type="hidden" name="estado" value="recusada" />
                      <label className="sr-only" htmlFor={`mot-${pr.id}`}>Motivo</label>
                      <input id={`mot-${pr.id}`} name="motivoRecusa" required maxLength={500} placeholder="Motivo" className={`${campo} w-48 max-w-full`} />
                    </FormAcao>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Secao>
  );
}

// --- 312 e 305: score e origem do lead ----------------------------------------------------------

export function ScoreEOrigem({ id, score, detalhe, origem }: {
  id: string;
  score: string | null;
  detalhe: { confianca: string; pontos: { rotulo: string; valor: string }[] } | null;
  origem: Record<string, string> | null;
}) {
  return (
    <details className="mt-1.5">
      <summary className="cursor-pointer text-[11px] text-texto-suave">
        {score ? `Score ${Number(score).toFixed(0)}/100` : "Score e origem"}
      </summary>
      <div className="mt-1 flex flex-col gap-2">
        {detalhe ? (
          <p className="text-[11px] text-texto-suave">
            Confiança {detalhe.confianca}: {detalhe.pontos.map((p) => `${p.rotulo}: ${p.valor}`).join(" · ")}
          </p>
        ) : null}
        <FormAcao acao={calcularScore} rotulo="Calcular o score" variante="secundario" className="flex items-center gap-1">
          <input type="hidden" name="id" value={id} />
        </FormAcao>
        {origem && Object.keys(origem).length ? (
          <p className="text-[11px] text-texto-suave">{Object.entries(origem).map(([k, v]) => `${k}: ${v}`).join(" · ")}</p>
        ) : null}
        <FormAcao acao={salvarOrigem} rotulo="Guardar a origem" variante="secundario" className="flex flex-col gap-1">
          <input type="hidden" name="id" value={id} />
          <input name="campanha" defaultValue={origem?.campanha ?? ""} placeholder="Campanha" aria-label="Campanha" maxLength={200} className={campo} />
          <input name="anuncio" defaultValue={origem?.anuncio ?? ""} placeholder="Anúncio" aria-label="Anúncio" maxLength={200} className={campo} />
          <input name="termo" defaultValue={origem?.termo ?? ""} placeholder="O que a pessoa buscou" aria-label="Termo buscado" maxLength={200} className={campo} />
        </FormAcao>
      </div>
    </details>
  );
}

// --- 319: parceiros que indicam -----------------------------------------------------------------

export async function Parceiros() {
  const [p, i, c, f] = await Promise.all([
    carregar(() => api.parceiros()), carregar(() => api.indicacoes()), carregar(() => api.contatos()), carregar(() => api.funil()),
  ]);
  if (falhou(p)) return <ErroCarga mensagem={p.erro} />;
  const pessoas = falhou(c) ? [] : c;
  const abertos = falhou(f) ? [] : f.itens.filter((o) => o.etapa === "lead" || o.etapa === "proposta");
  return (
    <Secao titulo="Quem indica casos para o escritório" contagem={p.itens.length}>
      <div className="flex flex-col gap-3 px-4 py-3">
        {p.itens.length ? (
          <ul className="divide-y divide-borda">
            {p.itens.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="font-medium">{x.nome}</span>
                <span className="text-xs text-texto-suave">{Number(x.comissao_pct)}% · {x.indicacoes} indicação(ões), {x.fechadas} fechada(s)</span>
                {x.observacao ? <span className="text-xs text-texto-suave">{x.observacao}</span> : null}
              </li>
            ))}
          </ul>
        ) : <Vazio texto="Nenhum parceiro cadastrado. A comissão do parceiro nasce como despesa quando a proposta é fechada." />}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormAcao acao={salvarParceiro} rotulo="Guardar parceiro" limparAoSalvar>
            <label className={rotuloCampo} htmlFor="pa-pessoa">Pessoa (contato já cadastrado)</label>
            <select id="pa-pessoa" name="pessoaId" required className={campo}>
              {pessoas.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </select>
            <label className={rotuloCampo} htmlFor="pa-pct">Comissão (%)</label>
            <input id="pa-pct" name="comissaoPct" inputMode="decimal" defaultValue="10" className={campo} />
            <label className={rotuloCampo} htmlFor="pa-obs">Observação</label>
            <input id="pa-obs" name="observacao" maxLength={500} className={campo} />
          </FormAcao>
          <FormAcao acao={indicarPorParceiro} rotulo="Ligar indicação ao lead" limparAoSalvar>
            <label className={rotuloCampo} htmlFor="pa-parc">Parceiro</label>
            <select id="pa-parc" name="parceiroId" required className={campo}>
              {p.itens.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </select>
            <label className={rotuloCampo} htmlFor="pa-lead">Lead indicado</label>
            <select id="pa-lead" name="oportunidadeId" required className={campo}>
              {abertos.map((o) => <option key={o.id} value={o.id}>{o.pessoa} — {o.titulo}</option>)}
            </select>
          </FormAcao>
        </div>
        {!falhou(i) && i.itens.length ? (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-texto-suave">
              <tr><th className="py-1">Parceiro</th><th className="py-1">Caso</th><th className="py-1">Etapa</th><th className="py-1">Comissão</th><th className="py-1">Pago</th></tr>
            </thead>
            <tbody className="divide-y divide-borda">
              {i.itens.map((x) => (
                <tr key={x.id}>
                  <td className="py-1">{x.parceiro}</td>
                  <td className="py-1">{x.titulo}</td>
                  <td className="py-1">{x.etapa}</td>
                  <td className="py-1">{x.comissao_valor ? dinheiro(x.comissao_valor) : `${Number(x.comissao_pct)}%`}</td>
                  <td className="py-1">{x.pago_em ? dataBr(x.pago_em) : x.lancamento_id ? "a pagar" : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
    </Secao>
  );
}

// --- 320: publicidade pelo Provimento 205/2021 --------------------------------------------------

export async function Publicidade() {
  const r = await carregar(() => api.publicidade());
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  return (
    <Secao titulo="Publicidade conferida antes de publicar" contagem={r.itens.length}>
      <div className="flex flex-col gap-3 px-4 py-3">
        <p className="text-xs text-texto-suave">
          A conferência é do sistema, pelo Provimento 205/2021 da OAB, e não substitui a análise de ninguém: o escritório decide e a decisão
          fica registrada com nome e data.
        </p>
        <FormAcao acao={guardarPublicidade} rotulo="Conferir e guardar" limparAoSalvar>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={rotuloCampo} htmlFor="pub-tit">Título</label>
              <input id="pub-tit" name="titulo" required maxLength={200} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="pub-onde">Onde vai sair</label>
              <select id="pub-onde" name="onde" defaultValue="instagram" className={campo}>
                {Object.entries(ONDE).map(([v, n]) => <option key={v} value={v}>{n}</option>)}
              </select>
            </div>
          </div>
          <label className={rotuloCampo} htmlFor="pub-texto">Texto</label>
          <textarea id="pub-texto" name="texto" rows={3} required maxLength={20000} className={campo} />
        </FormAcao>
        {!r.itens.length ? <Vazio texto="Nenhum texto conferido ainda." /> : (
          <ul className="divide-y divide-borda">
            {r.itens.map((t) => (
              <li key={t.id} className="flex flex-col gap-1 py-3">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="text-sm font-medium">{t.titulo}</span>
                  <span className="text-xs text-texto-suave">{ONDE[t.onde] ?? t.onde}</span>
                  <span className={`rounded border px-1.5 py-0.5 text-[11px] ${t.decisao === "aprovado" ? "border-destaque text-destaque" : t.decisao === "ajustar" ? "border-aviso text-aviso" : "border-borda text-texto-suave"}`}>
                    {t.decisao === "aprovado" ? "aprovado" : t.decisao === "ajustar" ? "a ajustar" : "rascunho"}
                  </span>
                  {t.decidido_por ? <span className="text-[11px] text-texto-suave">por {t.decidido_por}</span> : null}
                </div>
                <p className="line-clamp-2 text-xs text-texto-suave">{t.texto}</p>
                {t.pontos.length ? (
                  <ul className="flex flex-col gap-0.5 text-xs">
                    {t.pontos.map((p, i) => (
                      <li key={i} className={p.gravidade === "impedimento" ? "text-critico" : "text-aviso"}>
                        <strong>{p.regra}:</strong> {p.explicacao}{p.trecho ? ` — “${p.trecho}”` : ""}
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-xs text-texto-suave">Nenhum ponto levantado.</p>}
                <div className="flex flex-wrap gap-2">
                  <FormAcao acao={decidirPublicidade} rotulo="Vou ajustar" variante="secundario" className="contents">
                    <input type="hidden" name="id" value={t.id} /><input type="hidden" name="decisao" value="ajustar" />
                  </FormAcao>
                  <FormAcao acao={decidirPublicidade} rotulo="Publicar assim" className="contents">
                    <input type="hidden" name="id" value={t.id} /><input type="hidden" name="decisao" value="aprovado" />
                  </FormAcao>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Secao>
  );
}

// --- 311: o que traz e o que perde caso ---------------------------------------------------------

export async function RelatorioCaptacao() {
  const r = await carregar(() => api.relatorioCaptacao(180));
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  return (
    <Secao titulo={`O que traz e o que perde caso (${r.janela} dias)`}>
      <div className="grid grid-cols-1 gap-4 px-4 py-3 lg:grid-cols-2">
        <div>
          <h3 className="text-sm font-medium">Motivos de perda</h3>
          {!r.perdas.length ? <p className="text-xs text-texto-suave">Nenhum caso perdido no período.</p> : (
            <ul className="mt-1 flex flex-col gap-0.5 text-sm">
              {r.perdas.map((p) => (
                <li key={p.motivo} className="flex flex-wrap justify-between gap-2">
                  <span>{p.motivo}</span>
                  <span className="text-xs text-texto-suave">{p.total}{Number(p.valor) ? ` · ${dinheiro(p.valor)} deixados na mesa` : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h3 className="text-sm font-medium">De onde vêm os casos</h3>
          {!r.origens.length ? <p className="text-xs text-texto-suave">Nenhum lead no período.</p> : (
            <ul className="mt-1 flex flex-col gap-0.5 text-sm">
              {r.origens.map((o, i) => (
                <li key={`${o.origem}-${i}`} className="flex flex-wrap justify-between gap-2">
                  <span>{o.origem}{o.campanha && o.campanha !== "—" ? ` · ${o.campanha}` : ""}</span>
                  <span className="text-xs text-texto-suave">{o.fechados}/{o.total} fechado(s){Number(o.valor_fechado) ? ` · ${dinheiro(o.valor_fechado)}` : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="lg:col-span-2 text-sm text-texto-suave">
          Propostas: {r.propostas.enviadas} enviada(s), {r.propostas.aceitas} aceita(s), {r.propostas.recusadas} recusada(s), {r.propostas.vencidas} vencida(s).
          {r.avaliacoes.respostas ? ` Atendimento avaliado ${r.avaliacoes.respostas} vez(es), média ${r.avaliacoes.media}.` : ""}
          {" "}<Link href="/atendimento?aba=resposta" className="text-destaque underline">Ver o tempo de resposta</Link>
        </div>
      </div>
    </Secao>
  );
}
