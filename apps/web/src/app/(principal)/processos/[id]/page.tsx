import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { IntimacaoPortal, PrescricoesDoProcesso } from "@/components/prazos3";
import { atualizarAndamentos, baixarPrazo, cancelarPrazo, criarPrazo, criarTarefa, editarProcesso, editarTarefa, resumirProcesso } from "@/app/acoes";
import { BaixaPrazo, FormAcao, NovoPrazo, SelectSalva } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { EnviarDocumento, ListaDocumentos } from "@/components/clientes";
import { FinanceiroProcesso } from "@/components/financeiro-ficha";
import { AvisoConflito, Envolvidos, Gestao, LinhaDoTempo, Partes, Relacionados, RISCO } from "@/components/processo-extras";
import { explicarAndamento, linkWhatsappTexto, mensagemCliente } from "@/lib/whatsapp";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { api, ErroApi, type Eu, type ContatoResumo, type ProcessoFicha, type TipoPrazo, type Usuario } from "@/lib/api";
import { BotaoCronometro } from "@/components/cronometro";
import { BotaoOutraJanela } from "@/components/duas-telas";
import { PresencaProcesso } from "@/components/presenca-processo";
import {
  area, AREAS, dataBr, dataCurta, dataLocal, diasAte, dinheiro, hojeLocal, hora, marco, rotuloDias, statusPrazo, statusProcesso,
  STATUS_TAREFA, statusTarefa, tomDias, unidade,
} from "@/lib/formato";

export const metadata: Metadata = { title: "Processo" };

const RITOS: Record<string, string> = {
  comum: "Comum (CPC)", juizado_especial: "Juizado Especial Cível", juizado_fazenda: "Juizado da Fazenda Pública / Federal", trabalhista: "Trabalhista (CLT)", penal: "Penal (CPP)",
};
const TIPOS_CASO: Record<string, string> = { consultivo: "Consultivo", administrativo: "Administrativo", extrajudicial: "Extrajudicial" };

export default function FichaProcesso({ params }: PageProps<"/processos/[id]">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <Link href="/processos" className="text-sm text-texto-suave hover:underline">← Processos</Link>
      <Suspense fallback={<Carregando texto="Abrindo o processo…" />}>
        <Conteudo params={params} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ params }: { params: PageProps<"/processos/[id]">["params"] }) {
  // Assinatura eletrônica ligada? (botão "Enviar para assinatura" nos PDFs)
  const zapsign = (await api.configAssinatura().catch(() => null))?.ligada ?? false;
  const { id } = await params;
  let p: ProcessoFicha, usuarios: Usuario[], tipos: TipoPrazo[], eu: Eu, contatos: ContatoResumo[];
  try {
    [p, usuarios, tipos, eu, contatos] = await Promise.all([api.processo(id), api.usuarios(), api.tiposPrazo(), api.eu(), api.contatos()]);
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 404) notFound();
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const gestor = eu.papel === "socio_admin" || eu.papel === "coordenador";
  const hoje = hojeLocal();
  const clientes = p.partes.filter((x) => x.eh_cliente);
  const abertos = p.prazos.filter((x) => x.status === "aberto");
  const encerrados = p.prazos.filter((x) => x.status !== "aberto");
  const opcoesUsuarios = usuarios.map((u) => ({ valor: u.id, rotulo: u.nome }));

  return (
    <>
      <PresencaProcesso processoId={p.id} atualizadoEmInicial={p.atualizado_em} />
      <AvisoConflito itens={p.conflito.map((x) => ({
        chave: x.parte,
        texto: <>A parte contrária <strong>{x.parte}</strong> parece ser cliente do escritório: {x.clientes.map((c, i) => (
          <span key={c.id}>{i > 0 && ", "}<Link href={`/clientes/${c.id}`} className="underline">{c.nome}</Link></span>))}.</>,
      }))} />
      <header>
        <div className="flex flex-wrap items-start justify-between gap-3">
          {/* min-w-0 e break-all: o número CNJ é uma palavra só de 25 caracteres. Com a letra em
              200% (quem aumenta a fonte do celular) ele fica mais largo que a tela, e sem poder
              encolher nem quebrar empurra a página toda para o lado — a pessoa passa a ter de rolar
              na horizontal para ler qualquer coisa. Quebrar o número em duas linhas é bem melhor. */}
          <div className="min-w-0">
            <p className="font-mono text-lg break-all">{p.numero_cnj}</p>
            <h1 className="text-2xl font-semibold tracking-tight">
              {clientes.length ? clientes.map((c, i) => (
                <span key={c.id}>{i > 0 && ", "}{c.pessoa_id ? <Link href={`/clientes/${c.pessoa_id}`} className="hover:underline">{c.nome}</Link> : c.nome}</span>
              )) : "Processo"}
            </h1>
          </div>
          <BotaoOutraJanela href={`/processos/${p.id}/pecas`} rotulo="Peças em outra janela" nomeJanela={`sciadv-pecas-${p.id}`} />
        </div>
        <p className="text-sm text-texto-suave">
          {[p.tribunal, p.classe, area(p.area) !== "—" ? area(p.area) : null, p.fase, `responsável: ${p.responsavel ?? "—"}`]
            .filter(Boolean).join(" · ")}
          {p.status !== "ativo" && ` · ${statusProcesso(p.status)}`}
          {p.sigiloso_interno && <span className="ml-2 text-atencao">🔒 sigiloso</span>}
          {p.vinculo === "acompanhamento" && <span className="ml-2 rounded bg-fundo px-1.5 py-0.5 text-xs">só acompanhamento{p.motivo_acompanhamento ? `: ${p.motivo_acompanhamento}` : ""}</span>}
        </p>
        <nav aria-label="Mais deste processo" className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <Link href={`/processos/${p.id}/linha-do-tempo`} className="text-destaque hover:underline">Linha do tempo completa</Link>
          <Link href={`/processos/${p.id}/jurisprudencia`} className="text-destaque hover:underline">Jurisprudência</Link>
          <Link href={`/calculos?processoId=${p.id}`} className="text-destaque hover:underline">Cálculos</Link>
          <Link href={`/processos/${p.id}/pecas`} className="text-destaque hover:underline">Peças</Link>
          <Link href={`/processos/${p.id}/protocolo`} className="text-destaque hover:underline">Preparar protocolo</Link>
          <Link href={`/processos/${p.id}/alvaras`} className="text-destaque hover:underline">Alvarás</Link>
          <Link href={`/processos/${p.id}/honorarios-fase`} className="text-destaque hover:underline">Honorários por fase</Link>
          <Link href={`/processos/${p.id}/correspondencia`} className="text-destaque hover:underline">E-mail e Correios</Link>
          {/* A exportação (433) existia só como rota: sem este link, o advogado não tinha por onde
              pedir o processo inteiro para mandar a outro advogado ou devolver ao cliente. */}
          <a href={`/exportacao-processo/${p.id}`} className="text-destaque hover:underline">Exportar o processo inteiro</a>
        </nav>
        {p.tags.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {p.tags.map((t) => <Link key={t} href={`/processos?etiqueta=${encodeURIComponent(t)}`} className="rounded bg-fundo px-1.5 py-0.5 text-xs text-texto-suave hover:underline">#{t}</Link>)}
          </div>
        )}
      </header>

      {/* Sumário: a ficha tem mais de três telas de altura, e os andamentos ficam no fim. Daqui se
          pula direto para a seção, já vendo quantos itens cada uma tem. */}
      <nav aria-label="Seções do processo" className="flex flex-wrap gap-1.5 text-xs">
        {[
          ["prazos", "Prazos", abertos.length], ["tarefas", "Tarefas", p.tarefas.length], ["intimacoes", "Intimações", p.intimacoes.length],
          ["documentos", "Documentos", p.documentos.length], ["andamentos", "Andamentos", p.andamentos.length], ["partes", "Partes", null], ["dados", "Dados", null],
        ].map(([ancora, rotulo, n]) => (
          <a key={ancora as string} href={`#${ancora}`} className="rounded-full border border-borda bg-superficie px-2.5 py-1 hover:bg-fundo">
            {rotulo}{n !== null && <span className="ml-1 text-texto-suave">{n}</span>}
          </a>
        ))}
      </nav>

      <Secao id="prazos" titulo="Prazos em aberto" contagem={abertos.length}>
        {abertos.length === 0 ? <Vazio texto="Nenhum prazo em aberto." /> : (
          <ul className="divide-y divide-borda">
            {abertos.map((pz) => {
              const dias = diasAte(hoje, pz.data_vencimento);
              return (
                <li key={pz.id} className="px-4 py-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{pz.descricao}</p>
                      <p className="text-xs text-texto-suave">
                        {pz.quantidade} {unidade(pz.unidade)}{pz.em_dobro ? " (em dobro)" : ""} · publicação {dataBr(pz.data_publicacao)} ·
                        contagem desde {dataBr(pz.data_inicio_contagem)} · {pz.responsavel}
                      </p>
                      {pz.marcos && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {pz.marcos.map((m) => (
                            <span key={m.tipo} className={`rounded px-1.5 py-0.5 text-[11px] ${m.concluido ? "text-ok line-through" : "bg-fundo text-texto-suave"}`}>
                              {marco(m.tipo)} {dataCurta(m.limite_em)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-end sm:gap-0.5">
                      <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${tomDias(dias)}`}>{rotuloDias(dias)}</span>
                      <span className="text-xs text-texto-suave">fatal {dataBr(pz.data_vencimento)}{pz.hora_vencimento ? ` às ${pz.hora_vencimento.slice(0, 5)}` : ""}</span>
                    </div>
                  </div>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-sm text-destaque">Dar baixa (cumprido)</summary>
                    <div className="mt-2 rounded-md border border-borda p-3">
                      <BaixaPrazo acao={baixarPrazo} id={pz.id} gestor={gestor} />
                    </div>
                  </details>
                  {gestor && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs text-texto-suave">Cancelar prazo</summary>
                      <div className="mt-2">
                        <FormAcao acao={cancelarPrazo} rotulo="Cancelar este prazo" variante="perigo" pendente="Cancelando…">
                          <input type="hidden" name="id" value={pz.id} />
                          <p className="text-xs text-texto-suave">Use só para prazo criado por engano. As tarefas ligadas a ele também são canceladas.</p>
                        </FormAcao>
                      </div>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <details className="border-t border-borda px-4 py-3" open={abertos.length === 0}>
          <summary className="cursor-pointer text-sm font-medium text-destaque">+ Novo prazo</summary>
          <div className="mt-3">
            <NovoPrazo acao={criarPrazo} processoId={p.id} tipos={tipos} usuarios={usuarios} euId={eu.id} />
          </div>
        </details>
      </Secao>

      <Suspense fallback={null}>
        <PrescricoesDoProcesso processoId={p.id} />
      </Suspense>
      <div className="px-1"><IntimacaoPortal processoId={p.id} /></div>

      <Secao id="tarefas" titulo="Tarefas" contagem={p.tarefas.length}>
        {p.tarefas.length === 0 ? <Vazio texto="Nenhuma tarefa neste processo." /> : (
          <ul className="divide-y divide-borda">
            {p.tarefas.map((t) => (
              <li key={t.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className={`text-sm ${t.status === "concluida" ? "text-texto-suave line-through" : "font-medium"}`}>
                    {t.etapa_ordem ? `${t.etapa_ordem}. ` : ""}{t.titulo}
                  </p>
                  <p className="text-xs text-texto-suave">
                    {t.responsavel ?? "Sem responsável"}{t.data_interna ? ` · até ${dataCurta(t.data_interna)}` : ""}
                  </p>
                </div>
                {t.status === "bloqueada" ? (
                  <span className="text-xs text-texto-suave">{statusTarefa(t.status)}</span>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <SelectSalva acao={editarTarefa} id={t.id} nome="status" rotulo="Status" valor={t.status}
                                 opcoes={STATUS_TAREFA.map((s) => ({ valor: s, rotulo: statusTarefa(s) }))} />
                    <SelectSalva acao={editarTarefa} id={t.id} nome="responsavelId" rotulo="Responsável"
                                 valor={usuarios.find((u) => u.nome === t.responsavel)?.id ?? null} opcoes={opcoesUsuarios} vazio="Sem responsável" />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <details className="border-t border-borda px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium text-destaque">+ Nova tarefa</summary>
          <div className="mt-3">
            <FormAcao acao={criarTarefa} rotulo="Criar tarefa" limparAoSalvar className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="processoId" value={p.id} />
              <div className="sm:col-span-2">
                <label className={rotuloCampo} htmlFor="titulo">O que precisa ser feito *</label>
                <input id="titulo" name="titulo" required className={campo} placeholder="Ex.: Pedir documentos ao cliente" />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="t-resp">Responsável</label>
                <select id="t-resp" name="responsavelId" defaultValue={eu.id} className={campo}>
                  {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}{u.eu ? " (você)" : ""}</option>)}
                </select>
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="t-data">Fazer até</label>
                <input id="t-data" name="dataInterna" type="date" className={campo} />
              </div>
            </FormAcao>
          </div>
        </details>
      </Secao>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Secao id="dados" titulo="Dados do processo">
          <div className="px-4 py-3 text-sm">
            <dl className="grid grid-cols-[120px_1fr] gap-y-1">
              <dt className="text-texto-suave">Classe</dt><dd>{p.classe ?? "—"}<DoTribunal campo="classe" p={p} /></dd>
              <dt className="text-texto-suave">Assunto</dt><dd>{p.assunto ?? "—"}<DoTribunal campo="assunto" p={p} /></dd>
              <dt className="text-texto-suave">Comarca</dt><dd>{p.comarca ?? <span className="text-texto-suave">— (informe para considerar feriados locais)</span>}</dd>
              <dt className="text-texto-suave">Órgão julgador</dt><dd>{p.orgao_julgador ?? "—"}<DoTribunal campo="orgao_julgador" p={p} /></dd>
              <dt className="text-texto-suave">Juiz</dt><dd>{p.juiz ?? "—"}</dd>
              <dt className="text-texto-suave">Valor da causa</dt><dd>{dinheiro(p.valor_causa)}</dd>
              <dt className="text-texto-suave">{p.tipo_caso === "judicial" ? "Rito" : "Tipo"}</dt>
              <dd>{p.tipo_caso === "judicial" ? RITOS[p.rito] ?? p.rito : TIPOS_CASO[p.tipo_caso] ?? p.tipo_caso}</dd>
              <dt className="text-texto-suave">Partes</dt>
              <dd>{p.partes.map((x) => `${x.nome} (${x.polo === "ativo" ? "autor" : x.polo === "passivo" ? "réu" : "terceiro"}${x.eh_cliente ? ", cliente" : ""})`).join("; ") || "—"}</dd>
              <dt className="text-texto-suave">Cadastro</dt><dd>{dataBr(p.criado_em)} · {p.origem}</dd>
            </dl>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <BotaoCronometro processoId={p.id} rotulo="Cronometrar horas neste processo" />
              <Link href={`/modelos/gerar?processoId=${p.id}`} className="text-xs text-destaque hover:underline">Gerar documento (procuração, contrato…)</Link>
            </div>
            <details className="mt-3">
              <summary className="cursor-pointer text-sm text-destaque">Editar dados</summary>
              <div className="mt-3">
                <FormAcao acao={editarProcesso} rotulo="Salvar" className="grid gap-3 sm:grid-cols-2">
                  <input type="hidden" name="id" value={p.id} />
                  <div><label className={rotuloCampo} htmlFor="e-classe">Classe</label><input id="e-classe" name="classe" defaultValue={p.classe ?? ""} className={campo} /></div>
                  <div><label className={rotuloCampo} htmlFor="e-assunto">Assunto</label><input id="e-assunto" name="assunto" defaultValue={p.assunto ?? ""} className={campo} /></div>
                  <div>
                    <label className={rotuloCampo} htmlFor="e-area">Área</label>
                    <select id="e-area" name="area" defaultValue={p.area ?? ""} className={campo}>
                      <option value="">—</option>
                      {AREAS.map((a) => <option key={a} value={a}>{area(a)}</option>)}
                    </select>
                  </div>
                  <div><label className={rotuloCampo} htmlFor="e-comarca">Comarca</label><input id="e-comarca" name="comarca" defaultValue={p.comarca ?? ""} className={campo} /></div>
                  <div><label className={rotuloCampo} htmlFor="e-vara">Vara / órgão julgador</label><input id="e-vara" name="orgaoJulgador" defaultValue={p.orgao_julgador ?? ""} className={campo} /></div>
                  <div>
                    <label className={rotuloCampo} htmlFor="e-rito">Rito (regras de prazo)</label>
                    <select id="e-rito" name="rito" defaultValue={p.rito} className={campo}>
                      {Object.entries(RITOS).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
                    </select>
                  </div>
                  <div><label className={rotuloCampo} htmlFor="e-juiz">Juiz</label><input id="e-juiz" name="juiz" defaultValue={p.juiz ?? ""} placeholder="Para os indicadores de êxito" className={campo} /></div>
                  <div><label className={rotuloCampo} htmlFor="e-fase">Fase</label><input id="e-fase" name="fase" defaultValue={p.fase ?? ""} className={campo} /></div>
                  <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="e-passo">Próximo passo (o cliente vê no portal)</label><input id="e-passo" name="proximoPassoCliente" maxLength={500} defaultValue={p.proximo_passo_cliente ?? ""} placeholder="Ex.: aguardamos a audiência; avisaremos a data." className={campo} /></div>
                  <div><label className={rotuloCampo} htmlFor="e-valor">Valor da causa (R$)</label><input id="e-valor" name="valorCausa" defaultValue={p.valor_causa ? String(p.valor_causa).replace(".", ",") : ""} className={campo} /></div>
                  <div>
                    <label className={rotuloCampo} htmlFor="e-resp">Responsável</label>
                    <select id="e-resp" name="responsavelId" defaultValue={p.responsavel_id ?? ""} className={campo}>
                      {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className={rotuloCampo} htmlFor="e-status">Situação</label>
                    <select id="e-status" name="status" defaultValue={p.status} className={campo}>
                      {["ativo", "suspenso", "arquivado"].map((s) => <option key={s} value={s}>{statusProcesso(s)}</option>)}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className={rotuloCampo} htmlFor="e-tags">Etiquetas (separadas por vírgula)</label>
                    <input id="e-tags" name="etiquetas" defaultValue={p.tags.join(", ")} placeholder="Ex.: bancário, urgente, revisional" className={campo} />
                  </div>
                  {gestor && (
                    <>
                      <div>
                        <label className={rotuloCampo} htmlFor="e-risco">Risco de perda</label>
                        <select id="e-risco" name="risco" defaultValue={p.risco ?? ""} className={campo}>
                          <option value="">Não avaliado</option>
                          {Object.entries(RISCO).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className={rotuloCampo} htmlFor="e-prov">Valor provisionado (R$)</label>
                        <input id="e-prov" name="valorProvisionado" inputMode="decimal" defaultValue={p.valor_provisionado ? String(p.valor_provisionado).replace(".", ",") : ""} className={campo} />
                      </div>
                      <div>
                        <label className={rotuloCampo} htmlFor="e-chance">Chance de êxito (%)</label>
                        <input id="e-chance" name="chanceExito" type="number" min={0} max={100} defaultValue={p.chance_exito ?? ""} className={campo} />
                      </div>
                    </>
                  )}
                </FormAcao>
              </div>
            </details>
          </div>
        </Secao>

        <Secao id="intimacoes" titulo="Intimações" contagem={p.intimacoes.length}>
          {p.intimacoes.length === 0 ? <Vazio texto="Nenhuma intimação vinculada." /> : (
            <ul className="divide-y divide-borda">
              {p.intimacoes.map((i) => (
                <li key={i.id}>
                  <Link href={`/intimacoes/${i.id}`} className="block px-4 py-3 hover:bg-fundo">
                    <p className="text-xs text-texto-suave">{dataBr(i.data_disponibilizacao)} · {i.status === "pendente" || i.status === "verificar" ? "para triar" : i.status}</p>
                    <p className="line-clamp-2 text-sm">{i.resumo}</p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Secao>
      </div>

      {encerrados.length > 0 && (
        <Secao titulo="Prazos encerrados" contagem={encerrados.length}>
          <ul className="divide-y divide-borda">
            {encerrados.map((pz) => (
              <li key={pz.id} className="px-4 py-3 text-sm">
                <p><span className="font-medium">{pz.descricao}</span> · fatal {dataBr(pz.data_vencimento)} · {statusPrazo(pz.status)}</p>
                <p className="text-xs text-texto-suave">
                  {pz.baixado_por ? `baixado por ${pz.baixado_por} em ${dataBr(pz.baixado_em)}` : ""}
                  {pz.comprovante ? ` · comprovante: ${pz.comprovante}` : ""}
                  {pz.justificativa_baixa ? ` · justificativa: ${pz.justificativa_baixa}` : ""}
                </p>
              </li>
            ))}
          </ul>
        </Secao>
      )}

      <Secao id="documentos" titulo="Documentos" contagem={p.documentos.length}>
        <ListaDocumentos documentos={p.documentos} zapsign={zapsign} />
        <details className="border-t border-borda px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium text-destaque">+ Enviar documento</summary>
          <div className="mt-3"><EnviarDocumento processoId={p.id} tipoPadrao="peca" /></div>
        </details>
        <p className="border-t border-borda px-4 py-2 text-sm">
          <Link href={`/digitalizar?processoId=${p.id}`} className="text-destaque hover:underline">Digitalizar pelo celular</Link>
        </p>
      </Secao>

      <Suspense fallback={null}>
        <FinanceiroProcesso processoId={p.id} clienteId={clientes.find((x) => x.pessoa_id)?.pessoa_id} />
      </Suspense>

      {p.ia_ligada && (
        <Secao titulo="Resumo do assistente">
          <div className="px-4 py-3 text-sm">
            {p.resumo_ia ? (
              <>
                <p className="whitespace-pre-wrap leading-relaxed">{p.resumo_ia}</p>
                <p className="mt-2 text-xs text-texto-suave">
                  Gerado em {dataBr(p.resumo_ia_em)} às {hora(p.resumo_ia_em!)} a partir dos andamentos e intimações. Confira nos autos antes de agir.
                </p>
              </>
            ) : (
              <p className="text-texto-suave">Um resumo de em que pé o processo está, feito pelo assistente de IA a partir dos andamentos e das intimações do Diário.</p>
            )}
            <div className="mt-3">
              <FormAcao acao={resumirProcesso} rotulo={p.resumo_ia ? "Atualizar resumo" : "Resumir o processo"} pendente="Resumindo…" variante="secundario" className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="id" value={p.id} />
              </FormAcao>
            </div>
          </div>
        </Secao>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div id="partes" className="scroll-mt-4" />
        <Partes p={p} contatos={contatos.filter((c) => c.categorias.includes("parte_contraria"))} />
        <Envolvidos p={p} contatos={contatos.filter((c) => !c.categorias.includes("parte_contraria") || c.categorias.length > 1)} />
      </div>
      <Relacionados p={p} />
      <Suspense fallback={null}>
        <Arvore id={p.id} />
      </Suspense>

      <LinhaDoTempo p={p} />

      <Andamentos p={p} escritorio={eu.escritorio} />

      {gestor && <Gestao p={p} usuarios={usuarios} />}
      {gestor && (
        <Suspense fallback={null}>
          <HistoricoProvisao id={p.id} />
        </Suspense>
      )}
    </>
  );
}

const RELACAO_ARVORE: Record<string, string> = { incidente: "incidente", recurso: "recurso", cumprimento_sentenca: "cumprimento de sentença", apenso: "apenso", outro: "relacionado" };

/** Árvore de relacionados (backlog 159): do principal aos recursos e incidentes, com o próximo prazo de cada um. */
async function Arvore({ id }: { id: string }) {
  const nos = await api.arvoreProcesso(id).catch(() => []);
  if (nos.length < 2) return null;
  return (
    <Secao titulo="Árvore do caso" contagem={nos.length}>
      <ul className="py-2 text-sm" aria-label="Processos do caso">
        {nos.map((n) => (
          <li key={n.id} aria-current={n.atual ? "true" : undefined}
              className={`flex flex-wrap items-baseline justify-between gap-2 py-1.5 pr-4 ${n.atual ? "bg-fundo" : ""}`} style={{ paddingLeft: `${16 + n.nivel * 24}px` }}>
            <span>
              {n.nivel > 0 && <span className="text-texto-suave">└ </span>}
              {n.atual ? <strong className="font-mono">{n.numero_cnj}</strong> : <Link href={`/processos/${n.id}`} className="font-mono hover:underline">{n.numero_cnj}</Link>}
              <span className="text-xs text-texto-suave"> {n.tipo ? RELACAO_ARVORE[n.tipo] ?? n.tipo : "principal"}{n.classe ? ` · ${n.classe}` : ""}{n.status !== "ativo" ? ` · ${statusProcesso(n.status)}` : ""}</span>
            </span>
            <span className="text-xs">{n.proximo_prazo ? `${n.proximo_prazo.descricao} · ${dataBr(n.proximo_prazo.vencimento)}` : <span className="text-texto-suave">sem prazo aberto</span>}</span>
          </li>
        ))}
      </ul>
    </Secao>
  );
}

/** Evolução da provisão e da chance de êxito (backlog 154). */
async function HistoricoProvisao({ id }: { id: string }) {
  const h = await api.provisoes(id).catch(() => []);
  if (!h.length) return null;
  return (
    <Secao titulo="Evolução da provisão" contagem={h.length}>
      <ul className="divide-y divide-borda text-sm">
        {h.map((x, i) => (
          <li key={i} className="flex flex-wrap justify-between gap-2 px-4 py-2">
            <span>{x.risco ? RISCO[x.risco] ?? x.risco : "Não avaliado"}{x.valor ? ` · ${dinheiro(x.valor)}` : ""}{x.chance_exito !== null ? ` · ${x.chance_exito}% de êxito` : ""}</span>
            <span className="text-xs text-texto-suave">{dataBr(dataLocal(x.registrado_em))}{x.registrado_por ? ` · ${x.registrado_por}` : ""}</span>
          </li>
        ))}
      </ul>
    </Secao>
  );
}

function DoTribunal({ campo, p }: { campo: string; p: ProcessoFicha }) {
  return p.origem_campos?.[campo] === "tribunal"
    ? <span className="ml-1.5 rounded bg-fundo px-1 py-0.5 text-[10px] text-texto-suave" title="Preenchido automaticamente pelo DataJud (CNJ)">do tribunal</span>
    : null;
}

const MOSTRAR_ANDAMENTOS = 15;

/** Andamentos vindos do DataJud (CNJ), mais recentes primeiro, com as decisões em destaque. */
function Andamentos({ p, escritorio }: { p: ProcessoFicha; escritorio: string }) {
  const decisoes = p.andamentos.filter((a) => a.eh_decisao).length;
  // Cliente com WhatsApp: cada andamento vira uma mensagem em linguagem simples, revisada antes de enviar.
  const cliente = p.partes.find((x) => x.eh_cliente && x.whatsapp);
  const item = (a: ProcessoFicha["andamentos"][number]) => (
    <li key={a.id} className={`px-4 py-2 text-sm ${a.eh_decisao ? "border-l-2 border-atencao bg-atencao-fundo/40" : ""}`}>
      <span className="text-xs text-texto-suave">{dataBr(dataLocal(a.data_hora))} {hora(a.data_hora)}</span>
      {" · "}{a.eh_decisao && <span className="mr-1 rounded bg-atencao-fundo px-1 text-[11px] font-medium text-atencao">decisão</span>}
      {a.descricao}
      {a.complemento && <span className="text-texto-suave"> — {a.complemento}</span>}
      {cliente?.whatsapp && (
        <a href={linkWhatsappTexto(cliente.whatsapp, mensagemCliente({
             cliente: cliente.nome, numero: p.numero_cnj, descricao: a.descricao, data: dataBr(dataLocal(a.data_hora)), escritorio }))}
           target="_blank" rel="noreferrer" title={`Avisar ${cliente.nome} pelo WhatsApp: ${explicarAndamento(a.descricao)}`}
           className="ml-2 text-xs text-destaque hover:underline">avisar cliente</a>
      )}
    </li>
  );
  return (
    <Secao id="andamentos" titulo={decisoes ? `Andamentos · ${decisoes} decisão(ões)` : "Andamentos"} contagem={p.andamentos.length}>
      <div className="flex flex-col gap-2 border-b border-borda px-4 py-3">
        <p className="min-w-0 text-xs text-texto-suave">
          {p.andamentos_consultados_em
            ? <>Consultado no DataJud (CNJ) em {dataBr(dataLocal(p.andamentos_consultados_em))} às {hora(p.andamentos_consultados_em)}: {p.andamentos_resultado}</>
            : "Ainda não consultado no DataJud (CNJ). A consulta automática roda a cada 12 horas."}
        </p>
        {p.arquivo_morto_em ? (
          <p className="rounded-md bg-fundo px-3 py-2 text-xs text-texto-suave">
            No arquivo morto desde {dataBr(dataLocal(p.arquivo_morto_em))}: os andamentos ficam guardados de forma compacta e o texto dos documentos
            sai da busca, para o dia a dia ficar leve. Tudo continua aqui; reativar o processo traz tudo de volta.
          </p>
        ) : null}
        {p.andamentos_compactados ? (
          <p className="text-xs text-texto-suave">
            {p.andamentos_compactados} andamento(s) antigo(s) guardado(s) de forma compactada (processo arquivado há anos). Aparecem aqui
            normalmente; reativar o processo desfaz a compactação.
          </p>
        ) : null}
        <FormAcao acao={atualizarAndamentos} rotulo="Atualizar andamentos" pendente="Consultando o CNJ…" variante="secundario" className="min-w-0">
          <input type="hidden" name="id" value={p.id} />
        </FormAcao>
      </div>
      {p.andamentos.length === 0 ? <Vazio texto="Nenhum andamento registrado." /> : (
        <>
          <ul className="divide-y divide-borda">{p.andamentos.slice(0, MOSTRAR_ANDAMENTOS).map(item)}</ul>
          {p.andamentos.length > MOSTRAR_ANDAMENTOS && (
            <details className="border-t border-borda">
              <summary className="cursor-pointer px-4 py-2 text-sm text-destaque">Ver os outros {p.andamentos.length - MOSTRAR_ANDAMENTOS}</summary>
              <ul className="divide-y divide-borda">{p.andamentos.slice(MOSTRAR_ANDAMENTOS).map(item)}</ul>
            </details>
          )}
        </>
      )}
    </Secao>
  );
}
