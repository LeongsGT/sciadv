import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { agendarAudiencia, criarPrazo, criarTarefa, inteiroTeor, pedirRascunhoIa, sugerirComIa, triarIntimacao } from "@/app/acoes";
import { FormAcao, NovoPrazo } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { CienciaDoPortal } from "@/components/prazos3";
import { api, ErroApi, type Eu, type Intimacao, type ProcessoResumo, type SugestaoIaOk, type TipoPrazo, type Usuario } from "@/lib/api";
import { acaoTriagem, dataBr } from "@/lib/formato";

export const metadata: Metadata = { title: "Intimação" };

export default function PaginaIntimacao({ params }: PageProps<"/intimacoes/[id]">) {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <Link href="/intimacoes" className="text-sm text-texto-suave hover:underline">← Intimações</Link>
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

/**
 * Inteiro teor (backlog 50): o PDF do link da publicação, baixado sozinho ou a pedido; quando o
 * tribunal pede login, a pessoa baixa lá e envia aqui.
 */
function InteiroTeor({ i }: { i: Intimacao }) {
  const obtido = i.inteiro_teor_status === "obtido";
  return (
    <div className="mt-4 border-t border-borda pt-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">Inteiro teor</p>
        <span className="flex flex-wrap items-center gap-3 text-xs">
          {i.inteiro_teor_documento_id && (
            <a href={`/documentos/${i.inteiro_teor_documento_id}`} target="_blank" rel="noreferrer" className="text-destaque hover:underline">Abrir o PDF</a>
          )}
          {i.link_teor && <a href={i.link_teor} target="_blank" rel="noreferrer" className="text-destaque hover:underline">Link no tribunal</a>}
        </span>
      </div>
      {i.inteiro_teor_mensagem && (
        <p className={`mt-1 text-xs ${obtido ? "text-texto-suave" : "text-atencao"}`}>{i.inteiro_teor_mensagem}</p>
      )}
      {obtido && i.inteiro_teor && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-destaque">Ler o inteiro teor</summary>
          <div className="mt-2 max-h-[32rem] overflow-y-auto rounded-md bg-fundo p-3"><Teor texto={i.inteiro_teor} /></div>
        </details>
      )}
      {!obtido && (
        <div className="mt-2 flex flex-wrap items-start gap-3">
          {i.link_teor && (
            <FormAcao acao={inteiroTeor} rotulo="Buscar no tribunal" pendente="Baixando…" variante="secundario" className="flex items-center gap-2">
              <input type="hidden" name="id" value={i.id} />
            </FormAcao>
          )}
          <FormAcao acao={inteiroTeor} rotulo="Enviar o PDF" pendente="Lendo…" variante="secundario" className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="id" value={i.id} />
            <input name="arquivo" type="file" accept="application/pdf" required aria-label="PDF do inteiro teor" className="max-w-56 text-xs" />
          </FormAcao>
        </div>
      )}
    </div>
  );
}

/** Realça prazos, datas e valores no teor, como na triagem em tela dividida (RF-M4.2). */
function Teor({ texto }: { texto: string }) {
  const padrao = /(\d+\s*\([^)]*\)\s*dias(?:\s+úteis)?|\d+\s*dias(?:\s+úteis)?|\d{1,2}\/\d{1,2}\/\d{2,4}|dia\s+\d{1,2}\s+de\s+\w+|R\$\s*[\d.,]+|\d{1,2}h\d{0,2})/gi;
  const partes = texto.split(padrao);
  return (
    <p className="whitespace-pre-wrap text-[15px] leading-relaxed">
      {partes.map((p, i) => (i % 2 === 1 ? <mark key={i} className="rounded bg-atencao-fundo px-0.5 text-atencao">{p}</mark> : p))}
    </p>
  );
}

async function Conteudo({ params }: { params: PageProps<"/intimacoes/[id]">["params"] }) {
  const { id } = await params;
  let i: Intimacao, tipos: TipoPrazo[], usuarios: Usuario[], eu: Eu, processos: ProcessoResumo[];
  try {
    [i, tipos, usuarios, eu, processos] = await Promise.all([api.intimacao(id), api.tiposPrazo(), api.usuarios(), api.eu(), api.processos()]);
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 404) notFound();
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const pendente = i.status === "pendente" || i.status === "verificar";
  const portal = i.origem === "portal" ? await api.cienciaPortal(i.id).catch(() => null) : null;
  const iaOk = i.sugestao?.ia && !i.sugestao.ia.erro ? (i.sugestao.ia as SugestaoIaOk) : null;

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_420px]">
      <Secao titulo={`Disponibilizada em ${dataBr(i.data_disponibilizacao)}`}>
        <div className="px-4 py-3">
          <p className="mb-3 text-xs text-texto-suave">
            {[i.orgao, i.tipo_comunicacao, i.numero_cnj].filter(Boolean).join(" · ")}
            {i.data_publicacao && ` · publicação ${dataBr(i.data_publicacao)}`}
          </p>
          {i.origem === "portal" && (
            <Suspense fallback={null}>
              <CienciaDoPortal id={i.id} />
            </Suspense>
          )}
          <Teor texto={i.teor} />
          <InteiroTeor i={i} />
        </div>
      </Secao>

      <div className="flex flex-col gap-4">
        {!pendente && (
          <div className="rounded-lg border border-borda bg-superficie px-4 py-3 text-sm">
            Triada: <strong>{acaoTriagem(i.acao)}</strong> por {i.triada_por} em {dataBr(i.triada_em)}.
            {i.processo_id && <> <Link className="text-destaque hover:underline" href={`/processos/${i.processo_id}`}>Abrir processo</Link></>}
          </div>
        )}

        {pendente && i.processo_id && (
          <Secao titulo="Criar prazo a partir desta intimação">
            <div className="px-4 py-3">
              <p className="mb-3 text-xs text-texto-suave">
                Processo: <Link className="text-destaque hover:underline" href={`/processos/${i.processo_id}`}>{i.numero_cnj}</Link>
                {i.classe && ` · ${i.classe}`}
              </p>
              {iaOk && (
                <div className="mb-3 rounded-md border border-destaque/40 bg-fundo px-3 py-2 text-xs">
                  <p>
                    <strong>Sugestão da IA:</strong>{" "}
                    {iaOk.tipoNome ? `${iaOk.tipoNome}, ${iaOk.quantidade} dia(s)` : "a intimação não parece abrir prazo para a parte"}
                    {iaOk.usouInteiroTeor && " (lido também o inteiro teor)"}. Confira antes de salvar.
                  </p>
                  {iaOk.motivo && <p className="mt-1">{iaOk.motivo}</p>}
                  {iaOk.trecho && <span className="mt-1 block text-texto-suave">“{iaOk.trecho}”</span>}
                </div>
              )}
              {i.sugestao?.prazo && (
                <p className="mb-3 rounded-md bg-fundo px-3 py-2 text-xs">
                  <strong>Sugestão pelo {i.sugestao.prazo.doInteiroTeor ? "inteiro teor" : "teor"}:</strong> {i.sugestao.prazo.tipoNome}, {i.sugestao.prazo.quantidade} dia(s)
                  {i.sugestao.prazo.diasDoTexto ? " (citados no texto)" : " (padrão do tipo)"}. Confira antes de salvar.
                  <span className="mt-1 block text-texto-suave">“{i.sugestao.prazo.trecho}”</span>
                </p>
              )}
              {i.sugestao?.ia?.erro && <p className="mb-3 text-xs text-critico">A IA não conseguiu sugerir: {i.sugestao.ia.erro}</p>}
              <FormAcao acao={sugerirComIa} rotulo={iaOk ? "Sugerir de novo com a IA" : "Sugerir com a IA"} pendente="Lendo a intimação…" variante="secundario" className="mb-3 flex flex-wrap items-center gap-2">
                <input type="hidden" name="id" value={i.id} />
              </FormAcao>
              <NovoPrazo acao={criarPrazo} processoId={i.processo_id} intimacaoId={i.id}
                         sugestao={iaOk?.tipoPrazoId && iaOk.quantidade ? { tipoPrazoId: iaOk.tipoPrazoId, quantidade: iaOk.quantidade, unidade: iaOk.unidade } : i.sugestao?.prazo ?? null}
                         dataInicial={portal?.ciencia ?? i.data_disponibilizacao.slice(0, 10)} referenciaInicial={portal ? "publicacao" : "disponibilizacao"}
                         tipos={tipos} usuarios={usuarios} euId={eu.id} />
            </div>
          </Secao>
        )}

        {i.processo_id && (
          <Suspense fallback={null}>
            <RascunhoIa intimacaoId={i.id} />
          </Suspense>
        )}
        {pendente && i.processo_id && iaOk?.tarefa && (
          <Secao titulo="Tarefa sugerida pela IA">
            <FormAcao acao={criarTarefa} rotulo="Criar a tarefa" pendente="Criando…" className="flex flex-col gap-3 px-4 py-3">
              <input type="hidden" name="processoId" value={i.processo_id} />
              <div>
                <label className={rotuloCampo} htmlFor="ia-titulo">Título</label>
                <input id="ia-titulo" name="titulo" required maxLength={200} defaultValue={iaOk.tarefa.titulo} className={campo} />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="ia-desc">O que fazer</label>
                <textarea id="ia-desc" name="descricao" rows={3} defaultValue={iaOk.tarefa.descricao ?? ""} className={campo} />
              </div>
            </FormAcao>
          </Secao>
        )}

        {pendente && i.sugestao?.audiencia && (
          <Secao titulo="Audiência no texto">
            <div className="px-4 py-3">
              <p className="mb-2 text-xs text-texto-suave">Trecho: “{i.sugestao.audiencia.trecho}”</p>
              {!i.processo_id ? (
                <p className="text-sm text-atencao">Vincule a intimação a um processo para agendar.</p>
              ) : (
                <FormAcao acao={agendarAudiencia} rotulo="Agendar audiência" pendente="Agendando…" className="grid gap-2 sm:grid-cols-2">
                  <input type="hidden" name="id" value={i.id} />
                  <div className="sm:col-span-2">
                    <label className={rotuloCampo} htmlFor="aud-titulo">Título</label>
                    <input id="aud-titulo" name="titulo" required defaultValue={i.sugestao.audiencia.titulo} className={campo} />
                  </div>
                  <div>
                    <label className={rotuloCampo} htmlFor="aud-data">Data</label>
                    <input id="aud-data" name="data" type="date" required defaultValue={i.sugestao.audiencia.data} className={campo} />
                  </div>
                  <div>
                    <label className={rotuloCampo} htmlFor="aud-hora">Hora</label>
                    <input id="aud-hora" name="horaInicio" type="time" required defaultValue={i.sugestao.audiencia.hora ?? ""} className={campo} />
                  </div>
                  <div>
                    <label className={rotuloCampo} htmlFor="aud-mod">Modalidade</label>
                    <select id="aud-mod" name="modalidade" defaultValue={i.sugestao.audiencia.virtual ? "virtual" : "presencial"} className={campo}>
                      <option value="presencial">Presencial</option><option value="virtual">Virtual</option><option value="hibrida">Híbrida</option>
                    </select>
                  </div>
                  <div>
                    <label className={rotuloCampo} htmlFor="aud-link">Link (virtual)</label>
                    <input id="aud-link" name="linkSala" type="url" placeholder="https://" className={campo} />
                  </div>
                  <p className="text-xs text-texto-suave sm:col-span-2">Confira data e hora no teor. O responsável pelo processo é avisado e entra como participante.</p>
                </FormAcao>
              )}
            </div>
          </Secao>
        )}

        {pendente && !i.processo_id && (
          <Secao titulo="Vincular a um processo">
            <div className="px-4 py-3">
              <p className="mb-3 text-sm text-texto-suave">
                {i.status === "verificar"
                  ? "O nome bate, mas o processo não está na carteira: pode ser homônimo. Se for do escritório, vincule; senão, marque como não sendo do escritório."
                  : "Esta intimação ainda não está ligada a um processo da carteira."}
              </p>
              <FormAcao acao={triarIntimacao} rotulo="Vincular">
                <input type="hidden" name="id" value={i.id} />
                <input type="hidden" name="acao" value="vinculada" />
                <div>
                  <label className={rotuloCampo} htmlFor="processoId">Processo</label>
                  <select id="processoId" name="processoId" required className={campo} defaultValue="">
                    <option value="" disabled>Escolha…</option>
                    {processos.map((p) => <option key={p.id} value={p.id}>{p.numero_cnj} · {p.clientes ?? p.classe ?? ""}</option>)}
                  </select>
                </div>
              </FormAcao>
              <p className="mt-2 text-xs text-texto-suave">Processo ainda não cadastrado? <Link href={`/processos/novo?${new URLSearchParams({ ...(i.numero_cnj ? { cnj: i.numero_cnj, consultar: "1" } : {}), voltar: `/intimacoes/${i.id}` })}`} className="text-destaque hover:underline">Cadastre-o</Link>: o número já vai preenchido, e depois do cadastro você volta para esta intimação, já ligada ao processo.</p>
            </div>
          </Secao>
        )}

        {pendente && (
          <Secao titulo="Arquivar sem prazo">
            <div className="flex flex-col gap-3 px-4 py-3">
              <FormAcao acao={triarIntimacao} rotulo="Arquivar como ciência" variante="secundario" pendente="Arquivando…">
                <input type="hidden" name="id" value={i.id} />
                <input type="hidden" name="acao" value="ciencia" />
                <p className="text-xs text-texto-suave">Despacho de mero expediente, sem prazo a cumprir.</p>
              </FormAcao>
              <FormAcao acao={triarIntimacao} rotulo="Não é do escritório" variante="secundario" pendente="Arquivando…">
                <input type="hidden" name="id" value={i.id} />
                <input type="hidden" name="acao" value="nao_e_do_escritorio" />
              </FormAcao>
            </div>
          </Secao>
        )}
      </div>
    </div>
  );
}

/** Rascunho da peça pela IA a partir desta intimação e de um modelo do escritório (backlog 161). */
async function RascunhoIa({ intimacaoId }: { intimacaoId: string }) {
  const modelos = await api.modelos().catch(() => []);
  return (
    <Secao titulo="Rascunho da peça com a IA">
      <div className="px-4 py-3">
        <p className="mb-3 text-xs text-texto-suave">
          A IA lê o teor, o inteiro teor (se houver) e os últimos andamentos e escreve um rascunho em Word nos documentos do processo.
          É só um ponto de partida: o que faltar aparece como [COMPLETAR] e tudo precisa da sua revisão. Depende de o sócio liberar
          documentos para a IA em Configurações.
        </p>
        <FormAcao acao={pedirRascunhoIa} rotulo="Escrever rascunho" pendente="Escrevendo… (pode levar alguns minutos)" variante="secundario" className="grid gap-2">
          <input type="hidden" name="intimacaoId" value={intimacaoId} />
          <div>
            <label className={rotuloCampo} htmlFor="rasc-modelo">Modelo do escritório (opcional)</label>
            <select id="rasc-modelo" name="modeloId" defaultValue="" className={campo}>
              <option value="">Sem modelo</option>
              {modelos.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
            </select>
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="rasc-instr">Orientações para a IA (opcional)</label>
            <textarea id="rasc-instr" name="instrucoes" rows={3} maxLength={2000} placeholder="Ex.: alegar prescrição; pedir a produção de prova testemunhal" className={campo} />
          </div>
        </FormAcao>
      </div>
    </Secao>
  );
}
