import type { Metadata } from "next";
import { Suspense } from "react";
import { boletimPortal, documentoPortal, mensagemPortal } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { apiPublica, type DadosPortal, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";

// Portal do cliente (backlog 94): página aberta pelo link que o escritório manda. Sem login; nada de
// dados internos (prazos, anotações, financeiro). Não aparece em buscadores.
export const metadata: Metadata = { title: "Acompanhe seu processo", robots: { index: false, follow: false } };

const dataHora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const data = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const SITUACAO: Record<string, string> = { ativo: "em andamento", suspenso: "suspenso", arquivado: "arquivado" };

export default function Portal({ params }: PageProps<"/portal/[token]">) {
  return (
    <div className="min-h-screen bg-fundo px-4 py-6 text-texto">
      <div className="mx-auto flex max-w-2xl flex-col gap-5">
        <Suspense fallback={<p className="text-center text-sm text-texto-suave">Abrindo…</p>}>
          <Conteudo params={params} />
        </Suspense>
      </div>
    </div>
  );
}

async function Conteudo({ params }: { params: PageProps<"/portal/[token]">["params"] }) {
  const { token } = await params;
  let d: DadosPortal;
  try {
    d = await apiPublica.portal(token);
  } catch (erro) {
    const msg = erro instanceof ErroApi ? erro.message : "Não foi possível abrir. Tente de novo mais tarde.";
    return <p className="mt-20 rounded-lg border border-borda bg-superficie p-6 text-center">{msg}</p>;
  }
  return (
    <>
      <header>
        <p className="text-sm text-texto-suave">{d.escritorio.nome}{d.escritorio.cidade ? ` · ${d.escritorio.cidade}/${d.escritorio.uf}` : ""}</p>
        <h1 className="text-2xl font-semibold tracking-tight">Olá, {d.cliente.split(" ")[0]}</h1>
        <p className="text-sm text-texto-suave">Acompanhe aqui seus processos. Dúvidas, fale com o escritório.</p>
      </header>

      {d.resumo && d.processos.length > 0 && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Resumo dos seus processos">
          {([["Em andamento", d.resumo.emAndamento], ["Encerrados", d.resumo.encerrados], ["Audiências marcadas", d.resumo.proximasAudiencias], ["Movimentados em 30 dias", d.resumo.movimentados30dias]] as const).map(([rotulo, n]) => (
            <div key={rotulo} className="rounded-lg border border-borda bg-superficie px-3 py-2"><dt className="text-xs text-texto-suave">{rotulo}</dt><dd className="text-lg font-semibold">{n}</dd></div>
          ))}
        </dl>
      )}
      {d.processos.length === 0 && <p className="rounded-lg border border-borda bg-superficie p-4 text-sm">Nenhum processo para mostrar.</p>}
      {d.processos.map((p) => (
        <section key={p.id} className="rounded-lg border border-borda bg-superficie">
          <div className="border-b border-borda px-4 py-3">
            <p className="font-mono text-sm">{p.numero_cnj}</p>
            <p className="font-medium">{[p.classe, p.assunto].filter(Boolean).join(" · ") || "Processo"}</p>
            <p className="text-xs text-texto-suave">{[p.orgao, SITUACAO[p.situacao] ?? p.situacao].filter(Boolean).join(" · ")}</p>
            {p.fase && <p className="mt-1 text-sm">Fase: <strong>{p.fase}</strong>{p.fase_desde ? <span className="text-xs text-texto-suave"> desde {data(p.fase_desde)}</span> : null}</p>}
            {p.proximo_passo && <p className="mt-1 rounded-md bg-fundo px-3 py-2 text-sm"><span className="font-medium">Próximo passo:</span> {p.proximo_passo}</p>}
          </div>
          {p.audiencias.length > 0 && (
            <div className="border-b border-borda bg-atencao-fundo px-4 py-3 text-sm">
              {p.audiencias.map((a, i) => (
                <p key={i}><strong>Audiência {dataHora(a.inicio)}</strong>{a.modalidade === "virtual" ? " (virtual)" : a.endereco ? ` · ${a.endereco}` : ""}</p>
              ))}
            </div>
          )}
          <ul className="divide-y divide-borda">
            {p.andamentos.length === 0 && <li className="px-4 py-3 text-sm text-texto-suave">Ainda sem andamentos registrados.</li>}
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
          <h2 className="border-b border-borda px-4 py-3 font-medium">Documentos</h2>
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
        <h2 id="boletim" className="font-medium">Boletim do escritório</h2>
        <p className="text-texto-suave">Novidades legais e avisos gerais por e-mail, de vez em quando. Você pode sair quando quiser.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <FormAcao acao={boletimPortal} rotulo="Quero receber" variante="secundario" className="flex items-center gap-2"><input type="hidden" name="token" value={token} /><input type="hidden" name="receber" value="sim" /></FormAcao>
          <FormAcao acao={boletimPortal} rotulo="Não quero receber" variante="secundario" className="flex items-center gap-2"><input type="hidden" name="token" value={token} /><input type="hidden" name="receber" value="nao" /></FormAcao>
        </div>
      </section>
      <p className="text-center text-xs text-texto-suave">Link pessoal: não compartilhe. Atualizado em {dataHora(new Date().toISOString())}.</p>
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
