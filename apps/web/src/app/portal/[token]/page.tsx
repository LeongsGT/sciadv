import type { Metadata } from "next";
import { Suspense } from "react";
import { boletimPortal, decidirAprovacaoNoPortal, documentoPortal, mensagemPortal } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { apiPublica, type DadosPortal, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { normalizarIdioma, TEXTOS_PORTAL, type Idioma } from "@/lib/i18n";

// Portal do cliente (backlog 94 e 466): página aberta pelo link que o escritório manda. Sem login; nada de
// dados internos (prazos, anotações, financeiro). Não aparece em buscadores.
export const metadata: Metadata = { title: "Acompanhe seu processo", robots: { index: false, follow: false } };

const dataHora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const data = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

export default function Portal({ params, searchParams }: PageProps<"/portal/[token]">) {
  return (
    <div className="min-h-screen bg-fundo px-4 py-6 text-texto">
      <div className="mx-auto flex max-w-2xl flex-col gap-5">
        <Suspense fallback={<p className="text-center text-sm text-texto-suave">Abrindo…</p>}>
          <Conteudo params={params} searchParams={searchParams} />
        </Suspense>
      </div>
    </div>
  );
}

async function Conteudo({ params, searchParams }: { params: PageProps<"/portal/[token]">["params"]; searchParams: PageProps<"/portal/[token]">["searchParams"] }) {
  const [{ token }, sp] = await Promise.all([params, searchParams]);
  const idioma: Idioma = normalizarIdioma(typeof sp.lang === "string" ? sp.lang : undefined);
  const t = TEXTOS_PORTAL[idioma];
  let d: DadosPortal;
  try {
    d = await apiPublica.portal(token);
  } catch (erro) {
    const msg = erro instanceof ErroApi ? erro.message : "Não foi possível abrir. Tente de novo mais tarde.";
    return <p className="mt-20 rounded-lg border border-borda bg-superficie p-6 text-center">{msg}</p>;
  }
  const marca = d.escritorio.marca ?? null;
  const corMarca = marca?.cor && /^#[0-9A-Fa-f]{6}$/.test(marca.cor) ? marca.cor : undefined;
  return (
    <>
      <header className="border-t-4 pt-3" style={corMarca ? { borderTopColor: corMarca } : undefined}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            {marca?.temLogo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/portal/${token}/logo`} alt={`Logo de ${d.escritorio.nome}`} className="h-10 max-w-36 object-contain" />
            )}
            <div>
              <p className="text-sm font-medium" style={corMarca ? { color: corMarca } : undefined}>
                {d.escritorio.nome}{d.escritorio.cidade ? ` · ${d.escritorio.cidade}/${d.escritorio.uf}` : ""}
              </p>
              {marca?.cabecalho && <p className="text-xs text-texto-suave whitespace-pre-line">{marca.cabecalho}</p>}
            </div>
          </div>
          <nav aria-label="Idioma" className="flex gap-1 text-xs">
            {([["pt-BR", "PT"], ["es", "ES"], ["en", "EN"]] as const).map(([cod, sigla]) => (
              <a
                key={cod}
                href={`/portal/${token}?lang=${cod}`}
                aria-current={idioma === cod ? "true" : undefined}
                className={`rounded border px-2 py-0.5 ${idioma === cod ? "border-destaque bg-destaque text-superficie" : "border-borda bg-superficie hover:bg-fundo"}`}
              >
                {sigla}
              </a>
            ))}
          </nav>
        </div>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">{t.ola}, {d.cliente.split(" ")[0]}</h1>
        <p className="text-sm text-texto-suave">{t.subtitulo}</p>
      </header>

      {d.resumo && d.processos.length > 0 && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Resumo dos seus processos">
          {([[t.emAndamento, d.resumo.emAndamento], [t.encerrados, d.resumo.encerrados], [t.audienciasMarcadas, d.resumo.proximasAudiencias], [t.movimentados30, d.resumo.movimentados30dias]] as const).map(([rotulo, n]) => (
            <div key={rotulo} className="rounded-lg border border-borda bg-superficie px-3 py-2"><dt className="text-xs text-texto-suave">{rotulo}</dt><dd className="text-lg font-semibold">{n}</dd></div>
          ))}
        </dl>
      )}
      {d.processos.length === 0 && <p className="rounded-lg border border-borda bg-superficie p-4 text-sm">{t.nenhumProcesso}</p>}

      {/* Backlog 389: o cliente empresa recebe blocos que a pessoa física não vê. */}
      <Suspense fallback={null}>
        <BlocosEmpresa token={token} />
      </Suspense>
      {d.processos.map((p) => (
        <section key={p.id} className="rounded-lg border border-borda bg-superficie">
          <div className="border-b border-borda px-4 py-3">
            <p className="font-mono text-sm">{p.numero_cnj}</p>
            <p className="font-medium">{[p.classe, p.assunto].filter(Boolean).join(" · ") || "Processo"}</p>
            <p className="text-xs text-texto-suave">{[p.orgao, t.situacao[p.situacao] ?? p.situacao].filter(Boolean).join(" · ")}</p>
            {p.fase && <p className="mt-1 text-sm">{t.fase}: <strong>{p.fase}</strong>{p.fase_desde ? <span className="text-xs text-texto-suave"> {t.desde} {data(p.fase_desde)}</span> : null}</p>}
            {p.proximo_passo && <p className="mt-1 rounded-md bg-fundo px-3 py-2 text-sm"><span className="font-medium">{t.proximoPasso}:</span> {p.proximo_passo}</p>}
          </div>
          {p.audiencias.length > 0 && (
            <div className="border-b border-borda bg-atencao-fundo px-4 py-3 text-sm">
              {p.audiencias.map((a, i) => (
                <p key={i}><strong>{t.audiencia} {dataHora(a.inicio)}</strong>{a.modalidade === "virtual" ? ` (${t.virtual})` : a.endereco ? ` · ${a.endereco}` : ""}</p>
              ))}
            </div>
          )}
          <ul className="divide-y divide-borda">
            {p.andamentos.length === 0 && <li className="px-4 py-3 text-sm text-texto-suave">{t.semAndamentos}</li>}
            {p.andamentos.slice(0, 15).map((a, i) => (
              <li key={i} className="px-4 py-2.5 text-sm">
                <span className="mr-2 font-mono text-xs text-texto-suave">{data(a.data)}</span>{a.descricao}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {d.documentos.length > 0 && (
        <section className="rounded-lg border border-borda bg-superficie">
          <h2 className="border-b border-borda px-4 py-3 font-medium">{t.documentos}</h2>
          <ul className="divide-y divide-borda">
            {d.documentos.map((doc) => (
              <li key={doc.id} className="px-4 py-2.5 text-sm">
                <a href={`/portal/${token}/documentos/${doc.id}`} target="_blank" rel="noreferrer" className="font-medium text-destaque hover:underline">
                  {doc.descricao ?? doc.nome}
                </a>
                <p className="text-xs text-texto-suave">{[data(doc.criado_em), doc.numero_cnj].filter(Boolean).join(" · ")}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Suspense fallback={null}>
        <Pedidos token={token} />
      </Suspense>
      <Suspense fallback={null}>
        <Conversa token={token} processos={d.processos.map((p) => ({ id: p.id, numero: p.numero_cnj }))} />
      </Suspense>
      <section className="rounded-lg border border-borda bg-superficie px-4 py-3 text-sm" aria-labelledby="boletim">
        <h2 id="boletim" className="font-medium">{t.boletimTitulo}</h2>
        <p className="text-texto-suave">{t.boletimTexto}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <FormAcao acao={boletimPortal} rotulo={t.queroReceber} variante="secundario" className="flex items-center gap-2"><input type="hidden" name="token" value={token} /><input type="hidden" name="receber" value="sim" /></FormAcao>
          <FormAcao acao={boletimPortal} rotulo={t.naoQueroReceber} variante="secundario" className="flex items-center gap-2"><input type="hidden" name="token" value={token} /><input type="hidden" name="receber" value="nao" /></FormAcao>
        </div>
      </section>
      {marca?.rodape && (
        <p className="border-t border-borda pt-3 text-center text-xs text-texto-suave whitespace-pre-line">{marca.rodape}</p>
      )}
      <p className="text-center text-xs text-texto-suave">{t.rodapeLink} {dataHora(new Date().toISOString())}.</p>
    </>
  );
}

/** Documentos que o escritório pediu (backlog 250): o cliente envia item por item. */
async function Pedidos({ token }: { token: string }) {
  const pedidos = await apiPublica.pedidosPortal(token).catch(() => []);
  if (!pedidos.length) return null;
  return (
    <section className="rounded-lg border border-atencao/40 bg-superficie" aria-labelledby="pedidos">
      <h2 id="pedidos" className="border-b border-borda px-4 py-3 font-medium">Documentos que o escritório precisa</h2>
      {pedidos.map((p) => (
        <div key={p.id} className="border-b border-borda px-4 py-3 last:border-b-0">
          <p className="text-sm font-medium">{p.titulo}</p>
          <p className="text-xs text-texto-suave">{[p.prazo ? `Até ${data(`${p.prazo}T12:00:00`)}` : null, p.numero_cnj ? `Processo ${p.numero_cnj}` : null].filter(Boolean).join(" · ")}</p>
          <ul className="mt-2 flex flex-col gap-2">
            {p.itens.map((i) => (
              <li key={i.id} className="text-sm">
                {i.recebido ? <p><span aria-hidden>✓</span> {i.descricao} <span className="text-xs text-ok">recebido</span></p> : (
                  <FormAcao acao={documentoPortal} rotulo="Enviar" pendente="Enviando…" variante="secundario" className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="token" value={token} /><input type="hidden" name="itemId" value={i.id} />
                    <label htmlFor={`item-${i.id}`} className="min-w-40 flex-1">{i.descricao}</label>
                    <input id={`item-${i.id}`} name="arquivo" type="file" required accept="application/pdf,image/jpeg,image/png" className="text-sm" />
                  </FormAcao>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** Mensagens com o escritório e envio de documentos pelo cliente (backlog 184). */
async function Conversa({ token, processos }: { token: string; processos: { id: string; numero: string }[] }) {
  const c = await apiPublica.conversaPortal(token).catch(() => null);
  if (!c) return null;
  const escolhaProcesso = processos.length > 1 && (
    <select name="processoId" aria-label="Sobre qual processo" defaultValue="" className={campo}>
      <option value="">Assunto geral</option>{processos.map((p) => <option key={p.id} value={p.id}>Processo {p.numero}</option>)}
    </select>
  );
  return (
    <section className="rounded-lg border border-borda bg-superficie" aria-labelledby="fale">
      <h2 id="fale" className="border-b border-borda px-4 py-3 font-medium">Fale com o escritório</h2>
      <div className="flex flex-col gap-4 px-4 py-3">
        <FormAcao acao={mensagemPortal} rotulo="Enviar mensagem" pendente="Enviando…" limparAoSalvar className="flex flex-col gap-2">
          <input type="hidden" name="token" value={token} />
          <label className={rotuloCampo} htmlFor="msg-portal">Sua mensagem</label>
          <textarea id="msg-portal" name="texto" required rows={3} maxLength={3000} className={campo} />
          {escolhaProcesso}
        </FormAcao>
        <FormAcao acao={documentoPortal} rotulo="Enviar documento" pendente="Enviando…" limparAoSalvar variante="secundario" className="flex flex-col gap-2">
          <input type="hidden" name="token" value={token} />
          <label className={rotuloCampo} htmlFor="doc-portal">Documento (PDF ou foto, até 10 MB)</label>
          <input id="doc-portal" name="arquivo" type="file" required accept="application/pdf,image/jpeg,image/png" className="text-sm" />
          <input name="descricao" aria-label="O que é o documento" placeholder="O que é (ex.: comprovante de residência)" maxLength={300} className={campo} />
          {escolhaProcesso}
        </FormAcao>
        {c.mensagens.length > 0 && (
          <ol className="flex flex-col gap-2" aria-label="Conversa">
            {c.mensagens.map((m) => (
              <li key={m.id} className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${m.direcao === "entrada" ? "self-end bg-destaque/10" : "self-start bg-fundo"}`}>
                <p className="whitespace-pre-wrap">{m.texto}</p>
                <p className="mt-1 text-[11px] text-texto-suave">{m.direcao === "entrada" ? "Você" : m.autor ?? "Escritório"} · {dataHora(m.criado_em)}{m.numero_cnj ? ` · ${m.numero_cnj}` : ""}</p>
              </li>
            ))}
          </ol>
        )}
        {c.enviados.length > 0 && (
          <p className="text-xs text-texto-suave">Você já enviou: {c.enviados.map((d) => d.nome).join(", ")}.</p>
        )}
      </div>
    </section>
  );
}

// --- Cliente empresa (backlog 389, 390, 394 e 395) ---------------------------------------------
// Estes blocos só aparecem para cliente pessoa jurídica: a API devolve { empresa: false } para a
// pessoa física, e aí nada disto é desenhado.

async function BlocosEmpresa({ token }: { token: string }) {
  let e: Awaited<ReturnType<typeof apiPublica.portalEmpresa>>;
  try {
    e = await apiPublica.portalEmpresa(token);
  } catch {
    return null;
  }
  if (!e.empresa) return null;
  const pendentes = (e.aprovacoes ?? []).filter((a) => a.estado === "pendente");
  const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const dataBr = (iso: string | null) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "—");

  return (
    <>
      {pendentes.length > 0 && (
        <section className="rounded-lg border border-atencao/40 bg-superficie" aria-labelledby="autorizar">
          <header className="border-b border-borda px-4 py-2.5">
            <h2 id="autorizar" className="text-sm font-semibold">Esperando a sua autorização</h2>
            <p className="text-xs text-texto-suave">O escritório não vai seguir nestes pontos sem a sua palavra.</p>
          </header>
          <ul className="flex flex-col gap-3 px-4 py-3">
            {pendentes.map((a) => (
              <li key={a.id} className="rounded-md border border-borda p-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{a.titulo}</span>
                  <span className="text-xs text-texto-suave">
                    {a.tipo}{a.valor !== null ? ` · ${reais(a.valor)}` : ""}{a.numero_cnj ? ` · ${a.numero_cnj}` : ""}
                  </span>
                </div>
                {a.justificativa && <p className="mt-1 text-xs">{a.justificativa}</p>}
                {a.prazo && <p className="text-xs text-texto-suave">A resposta serve até {dataBr(a.prazo)}.</p>}
                <div className="mt-2 flex flex-wrap gap-3">
                  {([["sim", "Autorizo", "primario"], ["nao", "Não autorizo", "secundario"]] as const).map(([valor, rotulo, variante]) => (
                    <FormAcao
                      key={valor}
                      acao={decidirAprovacaoNoPortal}
                      rotulo={rotulo}
                      variante={variante}
                      pendente="Enviando…"
                      className="flex flex-wrap items-end gap-2"
                    >
                      <input type="hidden" name="token" value={token} />
                      <input type="hidden" name="id" value={a.id} />
                      <input type="hidden" name="aprovar" value={valor} />
                      <div>
                        <label htmlFor={`quem-${a.id}-${valor}`} className={rotuloCampo}>Seu nome *</label>
                        <input id={`quem-${a.id}-${valor}`} name="quem" className={campo} required maxLength={160} />
                      </div>
                    </FormAcao>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(e.prazoCombinado ?? []).length > 0 && (
        <section className="rounded-lg border border-borda bg-superficie" aria-labelledby="prazo-combinado">
          <header className="border-b border-borda px-4 py-2.5">
            <h2 id="prazo-combinado" className="text-sm font-semibold">O prazo combinado</h2>
            <p className="text-xs text-texto-suave">O que combinamos e o que foi cumprido de verdade.</p>
          </header>
          <ul className="flex flex-col gap-1 px-4 py-3 text-sm">
            {(e.prazoCombinado ?? []).map((s) => (
              <li key={s.tipo}>
                <span className="font-medium">{s.tipo}</span>: resposta em até {s.horasResposta}h —{" "}
                {s.respondidasNoPrazo} de {s.respondidas} no prazo
                {s.horasEntrega !== null && <> · entrega em até {s.horasEntrega}h — {s.entreguesNoPrazo} de {s.entregues} no prazo</>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(e.demandas ?? []).length > 0 && (
        <section className="rounded-lg border border-borda bg-superficie" aria-labelledby="demandas">
          <header className="border-b border-borda px-4 py-2.5">
            <h2 id="demandas" className="text-sm font-semibold">Consultas e pedidos</h2>
            <p className="text-xs text-texto-suave">O que não é processo: parecer, contrato, dúvida.</p>
          </header>
          <ul className="flex flex-col gap-1 px-4 py-3 text-sm">
            {(e.demandas ?? []).slice(0, 20).map((d2) => (
              <li key={d2.id} className="border-b border-borda/50 py-1 last:border-0">
                {d2.titulo}
                <span className="text-xs text-texto-suave">
                  {" "}· {d2.tipo} · {d2.estado.replace(/_/g, " ")}
                  {d2.prazo ? ` · prazo ${dataBr(d2.prazo)}` : ""}
                  {d2.responsavel ? ` · ${d2.responsavel}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(e.orcamentos ?? []).length > 0 && (
        <section className="rounded-lg border border-borda bg-superficie" aria-labelledby="orcamentos">
          <header className="border-b border-borda px-4 py-2.5">
            <h2 id="orcamentos" className="text-sm font-semibold">Orçamentos</h2>
            <p className="text-xs text-texto-suave">O que foi aprovado e quanto já foi trabalhado.</p>
          </header>
          <ul className="flex flex-col gap-1 px-4 py-3 text-sm">
            {(e.orcamentos ?? []).map((o) => (
              <li key={o.id} className="border-b border-borda/50 py-1 last:border-0">
                {o.titulo}
                <span className="text-xs text-texto-suave">
                  {" "}· {o.estado}
                  {o.horasPrevistas !== null && ` · ${String(o.horasFeitas).replace(".", ",")}h de ${String(o.horasPrevistas).replace(".", ",")}h`}
                  {o.valorPrevisto !== null && ` · aprovado ${reais(Number(o.valorPrevisto))}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {e.contingencia && e.contingencia.faixas.length > 0 && (
        <section className="rounded-lg border border-borda bg-superficie" aria-labelledby="contingencia">
          <header className="border-b border-borda px-4 py-2.5">
            <h2 id="contingencia" className="text-sm font-semibold">Contingência</h2>
            <p className="text-xs text-texto-suave">Nos termos que o seu balanço usa.</p>
          </header>
          <ul className="flex flex-col gap-1 px-4 py-3 text-sm">
            {e.contingencia.faixas.map((f) => (
              <li key={f.risco}>
                <span className="font-medium">{f.rotulo}</span>: {f.processos} processo(s), {reais(Number(f.valor))}
                <span className="text-xs text-texto-suave">{f.provisiona ? " · provisiona" : " · apenas informa em nota"}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
