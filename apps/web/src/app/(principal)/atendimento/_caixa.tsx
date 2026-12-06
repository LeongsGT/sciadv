import Link from "next/link";
import {
  anotarConversa, enviarModeloConversa, ligarModeloWhatsapp, mexerConversa, responderConversa, salvarConfigAtendimento,
  salvarModeloWhatsapp, salvarRodizio, triarConversa,
} from "@/app/acoes";
import { ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi, type ConversaResumo, type MensagemConversa, type Triagem } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal } from "@/lib/formato";

// Caixa de atendimento (backlog 301 a 307, 310 e 315): todas as conversas numa tela, a conversa
// aberta ao lado, a triagem e como o escritório atende.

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

const CANAL: Record<string, string> = { whatsapp: "WhatsApp", email: "E-mail", portal: "Portal", telefone: "Telefone", presencial: "No escritório" };
const ESTADO: Record<string, string> = { aberta: "Esperando o escritório", aguardando: "Esperando a pessoa", resolvida: "Resolvida" };
const SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const AREAS = ["civel", "trabalhista", "previdenciario", "tributario", "criminal", "familia", "consumidor", "administrativo", "empresarial", "outra"];
const AREA_NOME: Record<string, string> = {
  civel: "Cível", trabalhista: "Trabalhista", previdenciario: "Previdenciário", tributario: "Tributário", criminal: "Criminal",
  familia: "Família", consumidor: "Consumidor", administrativo: "Administrativo", empresarial: "Empresarial", outra: "Outra",
};
const URGENCIA: Record<string, string> = { alta: "Urgente", media: "Normal", baixa: "Pode esperar" };

/** Minutos de espera (contados pela API, no banco), em palavras. */
function espera(min: number): string {
  if (min < 60) return `${Math.max(0, min)} min`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h`;
  return `${Math.round(min / 1440)} dias`;
}

function Etiqueta({ texto, tom = "neutro" }: { texto: string; tom?: "neutro" | "alerta" | "bom" }) {
  const cores = {
    neutro: "border-borda text-texto-suave",
    alerta: "border-aviso text-aviso",
    bom: "border-destaque text-destaque",
  } as const;
  return <span className={`rounded border px-1.5 py-0.5 text-[11px] ${cores[tom]}`}>{texto}</span>;
}

function TriagemResumo({ t }: { t: Triagem }) {
  if (t.erro) return <Etiqueta texto="Triagem falhou" tom="alerta" />;
  return (
    <>
      {t.area ? <Etiqueta texto={AREA_NOME[t.area] ?? t.area} /> : null}
      {t.urgencia ? <Etiqueta texto={URGENCIA[t.urgencia] ?? t.urgencia} tom={t.urgencia === "alta" ? "alerta" : "neutro"} /> : null}
      {t.comarca ? <Etiqueta texto={t.comarca} /> : null}
      {t.juridico === false ? <Etiqueta texto="Não é caso jurídico" tom="alerta" /> : null}
      {t.por === "ia" ? <Etiqueta texto="pela IA" /> : null}
    </>
  );
}

// --- A caixa ------------------------------------------------------------------------------------

export async function Caixa({ estado, minhas, conversa }: { estado?: string; minhas: boolean; conversa?: string }) {
  const r = await carregar(() => api.caixa(estado, minhas));
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  const filtro = (id: string, rotulo: string, ligado: boolean) => (
    <Link href={`/atendimento?aba=caixa${id}`} aria-current={ligado ? "page" : undefined}
          className={`rounded border px-2 py-1 text-xs ${ligado ? "border-destaque text-destaque" : "border-borda text-texto-suave hover:text-texto"}`}>{rotulo}</Link>
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { rotulo: "Esperando resposta", valor: r.resumo.abertas },
          { rotulo: "Minhas", valor: r.resumo.minhas },
          { rotulo: "Passou da meta", valor: r.resumo.atrasadas },
          { rotulo: "Sem dono", valor: r.resumo.sem_atendente },
        ].map((c) => (
          <div key={c.rotulo} className="rounded-lg border border-borda bg-superficie px-3 py-2">
            <p className="text-xs text-texto-suave">{c.rotulo}</p>
            <p className="text-xl font-semibold">{c.valor}</p>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {filtro("", "Todas", !estado && !minhas)}
        {filtro("&estado=aberta", "Esperando o escritório", estado === "aberta")}
        {filtro("&estado=aguardando", "Esperando a pessoa", estado === "aguardando")}
        {filtro("&estado=resolvida", "Resolvidas", estado === "resolvida")}
        {filtro("&minhas=1", "Minhas", minhas)}
        <span className="ml-auto text-xs text-texto-suave">Meta de primeira resposta: {r.config.meta_resposta_min} min</span>
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <Secao titulo="Conversas" contagem={r.itens.length}>
          {!r.itens.length ? <Vazio texto="Nada aqui. As mensagens do WhatsApp, do portal e do e-mail caem nesta caixa." /> : (
            <ul className="divide-y divide-borda">
              {r.itens.map((c) => (
                <li key={c.id} className={conversa === c.id ? "bg-fundo-sutil" : undefined}>
                  <Link href={`/atendimento?aba=caixa&conversa=${c.id}`} className="block px-4 py-3 hover:bg-fundo-sutil">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="text-sm font-medium">{c.pessoa}</span>
                      {!c.eh_cliente ? <Etiqueta texto="novo" tom="bom" /> : null}
                      {c.nao_lidas ? <Etiqueta texto={`${c.nao_lidas} nova(s)`} tom="bom" /> : null}
                      {c.resposta_atrasada && !c.primeira_resposta_em ? <Etiqueta texto="passou da meta" tom="alerta" /> : null}
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-sm text-texto-suave">{c.ultima ?? "Sem mensagem ainda."}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-texto-suave">
                      <span>{CANAL[c.canal] ?? c.canal}</span>
                      <span>·</span>
                      <span>{c.atendente ?? "sem dono"}</span>
                      {c.esperando_min !== null ? <><span>·</span><span>esperando há {espera(c.esperando_min)}</span></> : null}
                      {c.triagem ? <TriagemResumo t={c.triagem} /> : null}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Secao>
        {conversa ? <Conversa id={conversa} /> : (
          <Secao titulo="Conversa">
            <Vazio texto="Escolha uma conversa à esquerda para ler e responder." />
          </Secao>
        )}
      </div>
    </div>
  );
}

// --- Uma conversa -------------------------------------------------------------------------------

function Mensagem({ m }: { m: MensagemConversa }) {
  const minha = m.direcao === "saida";
  return (
    <li className={`flex flex-col ${minha ? "items-end" : "items-start"}`}>
      <div className={`max-w-[85%] rounded-lg border px-3 py-2 text-sm ${minha ? "border-destaque/40 bg-destaque/5" : "border-borda bg-superficie"}`}>
        <p className="whitespace-pre-wrap">{m.texto}</p>
        {m.anexo ? <p className="mt-1 text-xs text-texto-suave">Anexo: {m.anexo.nome}</p> : null}
      </div>
      <p className="mt-0.5 text-[11px] text-texto-suave">
        {m.autor ? `${m.autor} · ` : ""}{quando(m.criado_em)}{m.erro ? ` · não saiu: ${m.erro}` : ""}
      </p>
    </li>
  );
}

async function Conversa({ id }: { id: string }) {
  const r = await carregar(() => api.conversa(id));
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  const { conversa: c, mensagens, modelos } = r;
  const naJanela = c.canal === "whatsapp" && c.na_janela === true;
  return (
    <div className="flex flex-col gap-3">
      <Secao titulo={`${c.pessoa} · ${CANAL[c.canal] ?? c.canal}`}>
        <div className="flex flex-col gap-3 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-texto-suave">
            <Etiqueta texto={ESTADO[c.estado] ?? c.estado} tom={c.estado === "aberta" ? "alerta" : "neutro"} />
            {c.triagem ? <TriagemResumo t={c.triagem} /> : null}
            {c.score ? <Etiqueta texto={`score ${Number(c.score).toFixed(0)}`} /> : null}
            <Link href={`/clientes/${c.pessoa_id}`} className="text-destaque hover:underline">ficha</Link>
            {c.processo_id ? <Link href={`/processos/${c.processo_id}`} className="text-destaque hover:underline">processo</Link> : null}
            {c.whatsapp || c.telefone ? <span>{c.whatsapp ?? c.telefone}</span> : null}
          </div>
          {c.score_detalhe ? (
            <p className="text-xs text-texto-suave">
              Score (confiança {c.score_detalhe.confianca}): {c.score_detalhe.pontos.map((p) => `${p.rotulo}: ${p.valor}`).join(" · ")}
            </p>
          ) : null}
          <ul className="flex max-h-96 flex-col gap-2 overflow-y-auto">
            {!mensagens.length ? <Vazio texto="Nenhuma mensagem nesta conversa ainda." /> : mensagens.map((m) => <Mensagem key={m.id} m={m} />)}
          </ul>
          {c.canal === "telefone" || c.canal === "presencial" ? (
            <FormAcao acao={anotarConversa} rotulo="Anotar o que a pessoa disse" variante="secundario" limparAoSalvar>
              <input type="hidden" name="id" value={c.id} />
              <label className={rotuloCampo} htmlFor={`anotar-${c.id}`}>O que a pessoa disse</label>
              <textarea id={`anotar-${c.id}`} name="texto" rows={2} required maxLength={5000} className={campo} />
            </FormAcao>
          ) : null}
          <FormAcao acao={responderConversa} rotulo="Responder" limparAoSalvar>
            <input type="hidden" name="id" value={c.id} />
            <label className={rotuloCampo} htmlFor={`resposta-${c.id}`}>Resposta</label>
            <textarea id={`resposta-${c.id}`} name="texto" rows={3} required maxLength={5000} className={campo}
                      placeholder={c.canal === "whatsapp" && !naJanela ? "Fora da janela de 24 horas o WhatsApp só aceita modelo aprovado (abaixo)." : undefined} />
            {c.canal === "whatsapp" ? (
              <p className="text-xs text-texto-suave">
                {naJanela
                  ? "A pessoa escreveu nas últimas 24 horas: a resposta vai como texto livre."
                  : "A pessoa não escreve há mais de 24 horas: o WhatsApp recusa texto livre. Use um modelo aprovado."}
              </p>
            ) : null}
          </FormAcao>
          {c.canal === "whatsapp" && modelos.length ? (
            <FormAcao acao={enviarModeloConversa} rotulo="Enviar modelo aprovado" variante="secundario">
              <input type="hidden" name="id" value={c.id} />
              <label className={rotuloCampo} htmlFor={`modelo-${c.id}`}>Modelo</label>
              <select id={`modelo-${c.id}`} name="modeloId" className={campo} required>
                {modelos.map((m) => <option key={m.id} value={m.id}>{m.rotulo}</option>)}
              </select>
              <label className={rotuloCampo} htmlFor={`livre-${c.id}`}>Campo livre do modelo (quando tiver)</label>
              <input id={`livre-${c.id}`} name="livres" className={campo} maxLength={900} />
            </FormAcao>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <FormAcao acao={mexerConversa} rotulo={c.estado === "resolvida" ? "Reabrir" : "Marcar como resolvida"} variante="secundario" className="contents">
              <input type="hidden" name="id" value={c.id} />
              <input type="hidden" name="estado" value={c.estado === "resolvida" ? "aberta" : "resolvida"} />
            </FormAcao>
          </div>
        </div>
      </Secao>
      <Secao titulo="Triagem">
        <FormAcao acao={triarConversa} rotulo="Salvar triagem" className="flex flex-col gap-3 px-4 py-3">
          <input type="hidden" name="id" value={c.id} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={rotuloCampo} htmlFor={`area-${c.id}`}>Área</label>
              <select id={`area-${c.id}`} name="area" defaultValue={c.triagem?.area ?? ""} className={campo}>
                <option value="">—</option>
                {AREAS.map((a) => <option key={a} value={a}>{AREA_NOME[a]}</option>)}
              </select>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor={`urg-${c.id}`}>Urgência</label>
              <select id={`urg-${c.id}`} name="urgencia" defaultValue={c.triagem?.urgencia ?? ""} className={campo}>
                <option value="">—</option>
                {Object.entries(URGENCIA).map(([v, n]) => <option key={v} value={v}>{n}</option>)}
              </select>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor={`com-${c.id}`}>Comarca</label>
              <input id={`com-${c.id}`} name="comarca" defaultValue={c.triagem?.comarca ?? ""} maxLength={120} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor={`esc-${c.id}`}>É caso do escritório?</label>
              <select id={`esc-${c.id}`} name="doEscritorio" defaultValue={c.triagem?.do_escritorio === true ? "sim" : c.triagem?.do_escritorio === false ? "nao" : ""} className={campo}>
                <option value="">—</option>
                <option value="sim">Sim</option>
                <option value="nao">Não</option>
              </select>
            </div>
          </div>
          <div>
            <label className={rotuloCampo} htmlFor={`res-${c.id}`}>Resumo</label>
            <input id={`res-${c.id}`} name="resumo" defaultValue={c.triagem?.resumo ?? ""} maxLength={300} className={campo} />
          </div>
        </FormAcao>
      </Secao>
    </div>
  );
}

// --- Como o escritório atende -------------------------------------------------------------------

export async function ComoAtendemos({ gestao }: { gestao: boolean }) {
  const r = await carregar(() => api.configAtendimento());
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  const { config: cfg, candidatos, modelos } = r;
  if (!gestao) {
    return (
      <Secao titulo="Como o escritório atende">
        <div className="px-4 py-3 text-sm">
          <p>Atende {cfg.dias_semana.map((d) => SEMANA[d]).join(", ")}, das {cfg.hora_inicio.slice(0, 5)} às {cfg.hora_fim.slice(0, 5)}.</p>
          <p className="text-texto-suave">Meta de primeira resposta: {cfg.meta_resposta_min} minutos. Só sócio ou coordenação muda isto.</p>
        </div>
      </Secao>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <Secao titulo="Horário, meta e automações">
        <FormAcao acao={salvarConfigAtendimento} rotulo="Salvar" className="flex flex-col gap-3 px-4 py-3">
          <fieldset>
            <legend className={rotuloCampo}>Dias de atendimento</legend>
            <div className="flex flex-wrap gap-3 text-sm">
              {SEMANA.map((nome, d) => (
                <label key={d} className="flex items-center gap-1">
                  <input type="checkbox" name="diasSemana" value={d} defaultChecked={cfg.dias_semana.includes(d)} /> {nome}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className={rotuloCampo} htmlFor="horaInicio">Abre às</label>
              <input id="horaInicio" name="horaInicio" type="time" defaultValue={cfg.hora_inicio.slice(0, 5)} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="horaFim">Fecha às</label>
              <input id="horaFim" name="horaFim" type="time" defaultValue={cfg.hora_fim.slice(0, 5)} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="metaRespostaMin">Meta de primeira resposta (min)</label>
              <input id="metaRespostaMin" name="metaRespostaMin" type="number" min={5} max={2880} defaultValue={cfg.meta_resposta_min} className={campo} />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="foraHorarioAtivo" defaultChecked={cfg.fora_horario_ativo} />
            Responder sozinho quem escreve fora do horário, dizendo quando respondemos
          </label>
          <div>
            <label className={rotuloCampo} htmlFor="foraHorarioTexto">Linha a mais na resposta fora do horário</label>
            <input id="foraHorarioTexto" name="foraHorarioTexto" defaultValue={cfg.fora_horario_texto ?? ""} maxLength={1000} className={campo}
                   placeholder="Ex.: Plantão para urgências: (31) 90000-0000." />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={rotuloCampo} htmlFor="distribuicao">Distribuição dos leads</label>
              <select id="distribuicao" name="distribuicao" defaultValue={cfg.distribuicao} className={campo}>
                <option value="manual">Ninguém: cada um assume o que pegar</option>
                <option value="rodizio">Rodízio entre quem recebe leads</option>
                <option value="area">Rodízio por área do direito</option>
              </select>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="retomadaDias">Retomar o lead parado em (dias)</label>
              <input id="retomadaDias" name="retomadaDias" defaultValue={cfg.retomada_dias.join(", ")} className={campo} placeholder="2, 7, 30" />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="triagemIa" defaultChecked={cfg.triagem_ia} />
            Triar a primeira mensagem com a IA (área, urgência, comarca), para a pessoa conferir
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="avaliacaoAtiva" defaultChecked={cfg.avaliacao_ativa} />
            Pedir nota de 1 a 5 depois de resolver a conversa
          </label>
        </FormAcao>
      </Secao>
      <Secao titulo="Quem recebe lead no rodízio" contagem={candidatos.length}>
        <FormAcao acao={salvarRodizio} rotulo="Salvar o rodízio" className="flex flex-col gap-2 px-4 py-3">
          <p className="text-xs text-texto-suave">Quem está de férias ou licença fica de fora sozinho. O próximo lead vai para quem tem menos conversa aberta.</p>
          {candidatos.map((p) => (
            <label key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
              <input type="checkbox" name="usuarios" value={p.id} defaultChecked />
              {p.nome}
              <span className="text-xs text-texto-suave">{p.abertos} conversa(s) aberta(s){p.ausente ? " · fora agora" : ""}</span>
            </label>
          ))}
          {!candidatos.length ? <p className="text-sm text-texto-suave">Ninguém no rodízio. Marque quem atende para os leads terem dono.</p> : null}
        </FormAcao>
      </Secao>
      <Secao titulo="Modelos aprovados do WhatsApp" contagem={modelos.length}>
        <div className="flex flex-col gap-3 px-4 py-3">
          <p className="text-xs text-texto-suave">
            Fora da janela de 24 horas, o WhatsApp só aceita modelo aprovado pela Meta. Cadastre aqui o modelo com o mesmo nome e o mesmo
            texto que estão lá, e diga o que cada {"{{n}}"} significa.
          </p>
          {modelos.length ? (
            <ul className="divide-y divide-borda">
              {modelos.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <span className="font-medium">{m.rotulo}</span>
                  <span className="text-xs text-texto-suave">{m.nome} · {m.campos.join(", ") || "sem campos"}</span>
                  {m.ativo === false ? <Etiqueta texto="desligado" tom="alerta" /> : null}
                  <FormAcao acao={ligarModeloWhatsapp} rotulo={m.ativo === false ? "Ligar" : "Desligar"} variante="secundario" className="contents">
                    <input type="hidden" name="id" value={m.id} />
                    <input type="hidden" name="ativo" value={m.ativo === false ? "sim" : "nao"} />
                  </FormAcao>
                </li>
              ))}
            </ul>
          ) : null}
          <FormAcao acao={salvarModeloWhatsapp} rotulo="Guardar modelo" limparAoSalvar>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={rotuloCampo} htmlFor="mw-nome">Nome na Meta</label>
                <input id="mw-nome" name="nome" required maxLength={100} className={campo} placeholder="retomada_lead" />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="mw-rotulo">Nome na tela</label>
                <input id="mw-rotulo" name="rotulo" required maxLength={120} className={campo} placeholder="Retomada do lead" />
              </div>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="mw-corpo">Texto do modelo</label>
              <textarea id="mw-corpo" name="corpo" rows={2} required maxLength={1024} className={campo} placeholder="Olá {{1}}, ainda podemos ajudar no seu caso?" />
            </div>
            <fieldset>
              <legend className={rotuloCampo}>O que cada campo recebe, na ordem</legend>
              <div className="flex flex-wrap gap-2">
                {[1, 2, 3].map((n) => (
                  <label key={n} className="flex items-center gap-1 text-sm">
                    <span className="text-xs text-texto-suave">{`{{${n}}}`}</span>
                    <select name="campos" defaultValue="" className={`${campo} w-40 max-w-full`}>
                      <option value="">—</option>
                      <option value="cliente">Nome da pessoa</option>
                      <option value="processo">Número do processo</option>
                      <option value="escritorio">Nome do escritório</option>
                      <option value="data">Data de hoje</option>
                      <option value="titulo">Nome do modelo</option>
                      <option value="livre">Eu escrevo na hora</option>
                    </select>
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <label className={rotuloCampo} htmlFor="mw-uso">Para que serve</label>
              <select id="mw-uso" name="uso" defaultValue="livre" className={campo}>
                <option value="livre">Qualquer coisa</option>
                <option value="aviso">Aviso de andamento</option>
                <option value="cobranca">Cobrança</option>
                <option value="audiencia">Audiência</option>
                <option value="retomada">Retomada de lead</option>
                <option value="proposta">Proposta</option>
              </select>
            </div>
          </FormAcao>
        </div>
      </Secao>
    </div>
  );
}

// --- 307: tempo de primeira resposta -----------------------------------------------------------

export async function TempoDeResposta() {
  const r = await carregar(() => api.relatorioResposta(30));
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  return (
    <div className="flex flex-col gap-3">
      <Secao titulo={`Primeira resposta nos últimos ${r.janela} dias`}>
        {!r.porCanal.length ? <Vazio texto="Sem conversa no período." /> : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-texto-suave">
              <tr><th className="px-4 py-2">Canal</th><th className="px-4 py-2">Conversas</th><th className="px-4 py-2">Respondidas</th><th className="px-4 py-2">Mediana</th><th className="px-4 py-2">Pior caso</th></tr>
            </thead>
            <tbody className="divide-y divide-borda">
              {r.porCanal.map((c) => (
                <tr key={c.canal}>
                  <td className="px-4 py-2">{CANAL[c.canal] ?? c.canal}</td>
                  <td className="px-4 py-2">{c.conversas}</td>
                  <td className="px-4 py-2">{c.respondidas}</td>
                  <td className={`px-4 py-2 ${c.mediana_min !== null && c.mediana_min > r.meta ? "text-aviso" : ""}`}>{c.mediana_min === null ? "—" : `${c.mediana_min} min`}</td>
                  <td className="px-4 py-2">{c.pior_min === null ? "—" : `${c.pior_min} min`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Secao>
      <Secao titulo="Por pessoa" contagem={r.porPessoa.length}>
        {!r.porPessoa.length ? <Vazio texto="Nenhuma conversa com dono no período." /> : (
          <ul className="divide-y divide-borda">
            {r.porPessoa.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm">
                <span>{p.nome}</span>
                <span className="text-xs text-texto-suave">{p.conversas} conversa(s)</span>
                {p.atrasadas ? <Etiqueta texto={`${p.atrasadas} passou da meta`} tom="alerta" /> : null}
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </div>
  );
}

export type { ConversaResumo };
