import Link from "next/link";
import {
  aprovarPreCadastro, cancelarPreCadastro, descartarAvisoCliente, enviarAvisoCliente, gerarPreCadastro, salvarAgendaPublica, salvarPaginaPublica,
  salvarRecebimentoWhatsapp, verificarAvisos,
} from "@/app/acoes";
import { ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal } from "@/lib/formato";

// Abas do painel de atendimento (backlog 181 a 188).

async function carregar<T>(fn: () => Promise<T>): Promise<T | { erro: string }> {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}
const falhou = (x: unknown): x is { erro: string } => !!x && typeof x === "object" && !Array.isArray(x) && "erro" in x;
const quando = (iso: string) => `${dataBr(dataLocal(iso))} ${new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })}`;
const SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const MARCO: Record<string, string> = {
  sentenca: "Sentença", acordao: "Julgamento do recurso", audiencia: "Audiência marcada", liminar: "Liminar", transito: "Trânsito em julgado",
  acordo: "Acordo homologado", alvara: "Alvará", pericia: "Perícia marcada", manual: "Aviso",
};

function Canais({ portal = true, email, whatsapp, prefixo }: { portal?: boolean; email: boolean; whatsapp: boolean; prefixo: string }) {
  return (
    <fieldset className="flex flex-wrap gap-3 text-xs">
      <legend className="sr-only">Mandar por</legend>
      <label className="flex items-center gap-1"><input type="checkbox" name="canais" value="portal" defaultChecked={portal} /> Portal</label>
      <label className={`flex items-center gap-1 ${email ? "" : "opacity-50"}`}><input type="checkbox" name="canais" value="email" disabled={!email} id={`${prefixo}-email`} /> E-mail</label>
      <label className={`flex items-center gap-1 ${whatsapp ? "" : "opacity-50"}`}><input type="checkbox" name="canais" value="whatsapp" disabled={!whatsapp} id={`${prefixo}-whats`} /> WhatsApp</label>
    </fieldset>
  );
}

// --- Mensagens ---------------------------------------------------------------------------------

export async function Mensagens() {
  const r = await carregar(() => api.mensagensNaoLidas());
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  return (
    <Secao titulo="Mensagens de clientes sem resposta" contagem={r.length}>
      {!r.length ? <Vazio texto="Nenhuma mensagem nova. As mensagens do portal e do WhatsApp aparecem aqui e na ficha do cliente." /> : (
        <ul className="divide-y divide-borda">
          {r.map((m) => (
            <li key={m.pessoa_id} className="px-4 py-3">
              <Link href={`/clientes/${m.pessoa_id}#mensagens`} className="text-sm font-medium text-destaque hover:underline">{m.nome}</Link>
              <span className="text-xs text-texto-suave"> · {m.quantidade} nova(s) · {m.canal === "whatsapp" ? "WhatsApp" : "portal"} · {quando(m.ultima)}</span>
              <p className="mt-0.5 line-clamp-2 text-sm">{m.texto}</p>
            </li>
          ))}
        </ul>
      )}
    </Secao>
  );
}

// --- 183: avisos de andamento ---------------------------------------------------------------------

export async function Avisos({ status }: { status: string }) {
  const r = await carregar(() => api.avisosCliente(status));
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav aria-label="Situação dos avisos" className="flex gap-2 text-sm">
          {[["rascunho", "Para aprovar"], ["enviado", "Enviados"], ["descartado", "Descartados"]].map(([id, rot]) => (
            <Link key={id} href={`/atendimento?aba=avisos&status=${id}`} aria-current={status === id ? "page" : undefined}
                  className={`rounded-full border px-3 py-1 ${status === id ? "border-destaque bg-destaque text-superficie" : "border-borda hover:bg-fundo"}`}>{rot}</Link>
          ))}
        </nav>
        <FormAcao acao={verificarAvisos} rotulo="Procurar andamentos agora" pendente="Procurando…" variante="secundario" className="flex items-center gap-2 text-sm">{null}</FormAcao>
      </div>
      <Secao titulo="Avisos de andamento ao cliente" contagem={r.length}>
        {!r.length ? <Vazio texto={status === "rascunho" ? "Nada para aprovar. Sentenças, acordos, audiências e outros marcos viram rascunho aqui." : "Nenhum aviso."} /> : (
          <ul className="divide-y divide-borda">
            {r.map((a) => (
              <li key={a.id} className="flex flex-col gap-2 px-4 py-3">
                <p className="text-sm">
                  <span className="mr-2 rounded bg-fundo px-1.5 py-0.5 text-xs font-medium">{MARCO[a.marco] ?? a.marco}</span>
                  <Link href={`/clientes/${a.pessoa_id}`} className="font-medium text-destaque hover:underline">{a.cliente}</Link>
                  {" · "}<Link href={`/processos/${a.processo_id}`} className="font-mono text-xs hover:underline">{a.numero_cnj}</Link>
                  <span className="text-xs text-texto-suave"> · {quando(a.criado_em)}{a.decidido_por ? ` · ${a.status === "enviado" ? "enviado" : "descartado"} por ${a.decidido_por}` : ""}</span>
                </p>
                {a.andamento && <p className="text-xs text-texto-suave">Andamento: {a.andamento}</p>}
                {a.status === "rascunho" ? (
                  <div className="flex flex-col gap-2">
                    <FormAcao acao={enviarAvisoCliente} rotulo="Aprovar e enviar" pendente="Enviando…" className="flex flex-col gap-2">
                      <input type="hidden" name="id" value={a.id} />
                      <label className="sr-only" htmlFor={`av-${a.id}`}>Texto do aviso</label>
                      <textarea id={`av-${a.id}`} name="texto" rows={6} defaultValue={a.texto} maxLength={3000} className={campo} />
                      <div className="flex flex-wrap items-center gap-4">
                        <Canais email={a.tem_email} whatsapp={a.tem_whatsapp} prefixo={`av-${a.id}`} />
                        <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="pedirAvaliacao" defaultChecked={a.pedir_avaliacao} /> Pedir avaliação (NPS)</label>
                      </div>
                    </FormAcao>
                    <FormAcao acao={descartarAvisoCliente} rotulo="Descartar" variante="secundario" className="flex items-center text-xs"><input type="hidden" name="id" value={a.id} /></FormAcao>
                  </div>
                ) : <p className="whitespace-pre-wrap rounded-md bg-fundo px-3 py-2 text-sm">{a.texto}</p>}
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </div>
  );
}

// --- 181: pré-cadastros ------------------------------------------------------------------------------

export async function PreCadastros({ abrir }: { abrir?: string }) {
  const [r, detalhe] = await Promise.all([carregar(() => api.preCadastros()), abrir ? carregar(() => api.preCadastro(abrir)) : Promise.resolve(null)]);
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  const rotulo: Record<string, string> = { aberto: "aguardando o cliente", enviado: "preenchido: conferir", aprovado: "aprovado", cancelado: "cancelado" };
  return (
    <div className="flex flex-col gap-4">
      <Secao titulo="Novo link de pré-cadastro">
        <FormAcao acao={gerarPreCadastro} rotulo="Gerar link" pendente="Gerando…" className="grid gap-2 px-4 py-3 sm:grid-cols-3 sm:items-end">
          <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="pc-nome">Nome do cliente (opcional)</label><input id="pc-nome" name="nome" maxLength={200} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="pc-dias">Vale por (dias)</label><input id="pc-dias" name="validadeDias" type="number" min={1} max={90} defaultValue={15} className={campo} /></div>
          <p className="text-xs text-texto-suave sm:col-span-3">Mande o link ao cliente (WhatsApp ou e-mail). Ele preenche os dados e anexa os documentos; você confere e aprova aqui.</p>
        </FormAcao>
      </Secao>
      {detalhe && !falhou(detalhe) && (
        <Secao titulo={`Pré-cadastro de ${detalhe.dados?.nome ?? detalhe.nome_sugerido ?? "cliente"}`}>
          <div className="flex flex-col gap-3 px-4 py-3 text-sm">
            {detalhe.conflito.contrarias.length > 0 && (
              <p role="alert" className="rounded-md bg-atencao-fundo px-3 py-2 text-atencao">
                Atenção: conflito de interesses. Já é parte contrária em {detalhe.conflito.contrarias.map((x) => x.numero_cnj).join(", ")}.
              </p>
            )}
            {detalhe.conflito.clientes.length > 0 && <p className="text-xs text-texto-suave">Já existe cliente parecido: {detalhe.conflito.clientes.map((x) => x.nome).join(", ")}.</p>}
            {detalhe.dados ? (
              <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[10rem_1fr]">
                {Object.entries(detalhe.dados).filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-texto-suave">{k}</dt><dd>{String(v)}</dd></div>)}
              </dl>
            ) : <p className="text-texto-suave">O cliente ainda não preencheu.</p>}
            {detalhe.arquivos.length > 0 && <p>Documentos: {detalhe.arquivos.map((a) => a.nome).join(", ")} (entram nos documentos do cliente ao aprovar).</p>}
            {detalhe.status === "enviado" && (
              <div className="flex flex-wrap gap-2">
                <FormAcao acao={aprovarPreCadastro} rotulo={detalhe.pessoa_id ? "Atualizar o cadastro do cliente" : "Aprovar e cadastrar o cliente"} pendente="Salvando…" className="flex items-center gap-2"><input type="hidden" name="id" value={detalhe.id} /></FormAcao>
                <FormAcao acao={cancelarPreCadastro} rotulo="Recusar" variante="secundario" className="flex items-center gap-2"><input type="hidden" name="id" value={detalhe.id} /></FormAcao>
              </div>
            )}
          </div>
        </Secao>
      )}
      <Secao titulo="Pré-cadastros" contagem={r.length}>
        {!r.length ? <Vazio texto="Nenhum link gerado." /> : (
          <ul className="divide-y divide-borda">
            {r.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                <span>
                  <Link href={`/atendimento?aba=precadastros&abrir=${p.id}`} className="font-medium text-destaque hover:underline">{p.nome_enviado ?? p.pessoa ?? p.nome_sugerido ?? "Sem nome"}</Link>
                  <span className="text-xs text-texto-suave"> · {p.vencido ? "vencido" : rotulo[p.status]}{p.arquivos ? ` · ${p.arquivos} documento(s)` : ""} · gerado por {p.criado_por} em {dataBr(dataLocal(p.criado_em))}</span>
                </span>
                {p.status === "aberto" && !p.vencido && (
                  <FormAcao acao={cancelarPreCadastro} rotulo="Cancelar link" variante="secundario" className="flex items-center text-xs"><input type="hidden" name="id" value={p.id} /></FormAcao>
                )}
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </div>
  );
}

// --- 186: aniversários e datas ------------------------------------------------------------------------

export async function Datas() {
  const r = await carregar(() => api.aniversariantes(30));
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  return (
    <Secao titulo="Aniversários e datas dos próximos 30 dias" contagem={r.length}>
      {!r.length ? <Vazio texto="Nenhuma data nos próximos 30 dias. A data de nascimento fica no cadastro do cliente; outras datas, na ficha dele." /> : (
        <ul className="divide-y divide-borda">
          {r.map((d, i) => (
            <li key={`${d.pessoa_id}-${i}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
              <span>
                <Link href={`/clientes/${d.pessoa_id}`} className="font-medium text-destaque hover:underline">{d.nome}</Link>
                <span className="text-texto-suave"> · {d.titulo}{d.idade ? ` (${d.idade} anos)` : ""} · {dataBr(d.proxima)}</span>
              </span>
              <span className={`text-xs ${d.dias === 0 ? "font-semibold text-ok" : "text-texto-suave"}`}>{d.dias === 0 ? "hoje" : d.dias === 1 ? "amanhã" : `em ${d.dias} dias`}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-borda px-4 py-2 text-xs text-texto-suave">No dia, quem cuida do cliente recebe um aviso no SciAdv.</p>
    </Secao>
  );
}

// --- 185: satisfação ---------------------------------------------------------------------------------

export async function Satisfacao() {
  const r = await carregar(() => api.nps(180));
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  return (
    <Secao titulo="Satisfação dos clientes (últimos 6 meses)">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[["NPS", r.nps === null ? "—" : String(r.nps)], ["Respostas", `${r.total} de ${r.enviadas}`], ["Promotores (9–10)", String(r.promotores)], ["Detratores (0–6)", String(r.detratores)]].map(([t, v]) => (
            <div key={t} className="rounded-md border border-borda px-3 py-2"><p className="text-xs text-texto-suave">{t}</p><p className="text-xl font-semibold">{v}</p></div>
          ))}
        </div>
        <p className="text-xs text-texto-suave">NPS = % de promotores menos % de detratores (de −100 a 100). A pesquisa sai junto com os avisos de sentença, acordo e trânsito em julgado, ou pela ficha do cliente.</p>
        {r.respostas.length > 0 && (
          <ul className="divide-y divide-borda rounded-md border border-borda">
            {r.respostas.map((x, i) => (
              <li key={i} className="px-3 py-2">
                <span className={`mr-2 font-mono font-semibold ${x.nota >= 9 ? "text-ok" : x.nota <= 6 ? "text-critico" : "text-atencao"}`}>{x.nota}</span>
                <Link href={`/clientes/${x.pessoa_id}`} className="text-destaque hover:underline">{x.cliente}</Link>
                <span className="text-xs text-texto-suave"> · {dataBr(dataLocal(x.respondida_em))}{x.numero_cnj ? ` · ${x.numero_cnj}` : ""}</span>
                {x.comentario && <p className="text-sm">“{x.comentario}”</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Secao>
  );
}

// --- 182, 187 e 188: página pública, agenda e WhatsApp ----------------------------------------------------

export async function PaginaAgenda({ socio, origem }: { socio: boolean; origem: string }) {
  const [pagina, minha, whats] = await Promise.all([carregar(() => api.paginaPublica()), carregar(() => api.minhaAgendaPublica()), socio ? carregar(() => api.recebimentoWhatsapp()) : Promise.resolve(null)]);
  if (falhou(pagina)) return <ErroCarga mensagem={pagina.erro} />;
  if (falhou(minha)) return <ErroCarga mensagem={minha.erro} />;
  const a = minha.agenda;
  const base = (pagina.endereco || origem).replace(/\/$/, "");
  return (
    <div className="flex flex-col gap-4">
      <Secao titulo="Página do escritório">
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          <p className="text-xs text-texto-suave">
            Uma página aberta ao público com o formulário de contato (cada contato vira um lead em Captação) e os horários livres de quem abriu a agenda.
            Para funcionar fora da rede do escritório, o SciAdv precisa estar acessível pela internet (servidor hospedado ou o acesso externo de Configurações).
          </p>
          {pagina.ativa && pagina.slug && <p>Endereço: <a href={`${base}/e/${pagina.slug}`} target="_blank" rel="noreferrer" className="font-mono text-destaque hover:underline">{base}/e/{pagina.slug}</a></p>}
          {socio ? (
            <FormAcao acao={salvarPaginaPublica} rotulo="Salvar página" className="grid gap-2 sm:grid-cols-2">
              <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" name="ativa" defaultChecked={pagina.ativa} /> Página no ar</label>
              <div><label className={rotuloCampo} htmlFor="pg-slug">Endereço (depois de /e/)</label><input id="pg-slug" name="slug" required defaultValue={pagina.slug ?? ""} placeholder="andrade-lima" pattern="[a-z0-9-]{3,50}" className={campo} /></div>
              <div><label className={rotuloCampo} htmlFor="pg-end">Endereço público do SciAdv (opcional)</label><input id="pg-end" name="endereco" defaultValue={pagina.endereco ?? ""} placeholder="https://sciadv.seuescritorio.com.br" className={campo} /></div>
              <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="pg-apres">Apresentação</label><textarea id="pg-apres" name="apresentacao" rows={3} maxLength={1500} defaultValue={pagina.apresentacao ?? ""} className={campo} /></div>
              <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="pg-areas">Áreas de atuação</label><input id="pg-areas" name="areas" maxLength={300} defaultValue={pagina.areas ?? ""} className={campo} /></div>
            </FormAcao>
          ) : <p className="text-xs text-texto-suave">Só o sócio administrador muda a página.</p>}
        </div>
      </Secao>

      <Secao titulo="Minha agenda aberta para clientes">
        <FormAcao acao={salvarAgendaPublica} rotulo="Salvar minha agenda" className="grid gap-2 px-4 py-3 text-sm sm:grid-cols-4 sm:items-end">
          <label className="flex items-center gap-2 sm:col-span-4"><input type="checkbox" name="ativa" defaultChecked={a?.ativa ?? false} /> Clientes podem marcar horário comigo pela página do escritório</label>
          <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="ag-titulo">Nome do atendimento</label><input id="ag-titulo" name="titulo" defaultValue={a?.titulo ?? "Atendimento"} maxLength={80} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="ag-dur">Duração (min)</label><input id="ag-dur" name="duracaoMin" type="number" min={15} max={240} step={15} defaultValue={a?.duracao_min ?? 60} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="ag-mod">Modalidade</label>
            <select id="ag-mod" name="modalidade" defaultValue={a?.modalidade ?? "virtual"} className={campo}><option value="virtual">Por vídeo</option><option value="presencial">Presencial</option><option value="hibrida">Os dois</option></select></div>
          <fieldset className="flex flex-wrap gap-2 sm:col-span-4">
            <legend className={rotuloCampo}>Dias</legend>
            {SEMANA.map((d, i) => <label key={d} className="flex items-center gap-1"><input type="checkbox" name="diasSemana" value={i} defaultChecked={(a?.dias_semana ?? [1, 2, 3, 4, 5]).includes(i)} /> {d}</label>)}
          </fieldset>
          <div><label className={rotuloCampo} htmlFor="ag-ini">Das</label><input id="ag-ini" name="horaInicio" type="time" defaultValue={(a?.hora_inicio ?? "09:00").slice(0, 5)} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="ag-fim">Até</label><input id="ag-fim" name="horaFim" type="time" defaultValue={(a?.hora_fim ?? "18:00").slice(0, 5)} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="ag-ant">Antecedência (h)</label><input id="ag-ant" name="antecedenciaHoras" type="number" min={0} max={720} defaultValue={a?.antecedencia_horas ?? 24} className={campo} /></div>
          <div><label className={rotuloCampo} htmlFor="ag-jan">Até quantos dias à frente</label><input id="ag-jan" name="janelaDias" type="number" min={1} max={120} defaultValue={a?.janela_dias ?? 30} className={campo} /></div>
          <p className="text-xs text-texto-suave sm:col-span-4">Os horários com compromisso na sua agenda (inclusive Google e Outlook) não aparecem para o cliente. O agendamento entra na sua agenda e você recebe um aviso.</p>
        </FormAcao>
      </Secao>

      {whats && !falhou(whats) && (
        <Secao titulo="Mensagens recebidas pelo WhatsApp">
          <div className="flex flex-col gap-2 px-4 py-3 text-sm">
            <p className="text-xs text-texto-suave">
              Para as mensagens dos clientes entrarem no histórico, cadastre na Meta (WhatsApp Business, &quot;Webhooks&quot;) o endereço abaixo e o token de verificação,
              e assine o campo &quot;messages&quot;. O SciAdv precisa estar acessível pela internet com https.
            </p>
            <p>Endereço: <span className="font-mono">{base}{whats.caminho}</span></p>
            {whats.configurado && <p className="text-ok">Configurado (token de verificação: <span className="font-mono">{whats.verifyToken}</span>).</p>}
            <FormAcao acao={salvarRecebimentoWhatsapp} rotulo="Salvar" className="grid gap-2 sm:grid-cols-2 sm:items-end">
              <div><label className={rotuloCampo} htmlFor="wa-secret">App Secret (do app na Meta)</label><input id="wa-secret" name="appSecret" type="password" autoComplete="off" required className={`${campo} font-mono`} /></div>
              <div><label className={rotuloCampo} htmlFor="wa-verify">Token de verificação (em branco: gera um)</label><input id="wa-verify" name="verifyToken" minLength={16} maxLength={100} defaultValue={whats.verifyToken ?? ""} className={`${campo} font-mono`} /></div>
            </FormAcao>
          </div>
        </Secao>
      )}
    </div>
  );
}
