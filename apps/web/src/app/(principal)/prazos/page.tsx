import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { conferirPrazo, definirConferenciaDupla, exigirConferenciaDupla, excluirEventoCalendario, importarCatalogoFeriados, reabrirPrazo, recalcularPrazo } from "@/app/acoes";
import { BarraFiltros } from "@/components/barra-filtros";
import { PainelPrazosPessoas } from "@/components/painel-prazos";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { Calculadora, EditorEsteira, FormCalendario, ImportarCalendario } from "@/components/prazos";
import { api, ErroApi, type FiltroSalvo, type PrazoLista } from "@/lib/api";
import { ListaPrescricoes, RevisaoETransferencia } from "@/components/prazos3";
import { dataBr, dataLocal, diasAte, hojeLocal, rotuloDias, statusPrazo, tomDias, unidade } from "@/lib/formato";

export const metadata: Metadata = { title: "Prazos" };

const ABAS = [
  { id: "lista", rotulo: "Prazos" },
  { id: "painel", rotulo: "Por pessoa" },
  { id: "calendario", rotulo: "Calendário do escritório" },
  { id: "calculadora", rotulo: "Calculadora" },
  { id: "esteiras", rotulo: "Esteiras de tarefas" },
  { id: "conferencia", rotulo: "Conferência" },
  { id: "prescricao", rotulo: "Prescrição" },
] as const;
const FILTROS = [
  { id: "abertos", rotulo: "Em aberto" },
  { id: "hoje", rotulo: "Vencem hoje" },
  { id: "semana", rotulo: "Próximos 7 dias" },
  { id: "vencidos", rotulo: "Vencidos" },
  { id: "sem_conferencia", rotulo: "Sem conferência" },
  { id: "baixados", rotulo: "Baixados (30 dias)" },
] as const;
const EFEITO: Record<string, string> = { dia_nao_util: "feriado", suspensao_prazos: "suspensão de prazos", indisponibilidade_sistema: "sistema fora do ar" };

export default function Prazos({ searchParams }: PageProps<"/prazos">) {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">Prazos</h1>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/prazos">["searchParams"] }) {
  const sp = await searchParams;
  const aba = ABAS.some((a) => a.id === sp.aba) ? (sp.aba as (typeof ABAS)[number]["id"]) : "lista";
  return (
    <>
      <nav className="flex flex-wrap gap-1 border-b border-borda" aria-label="Seções de prazos">
        {ABAS.map((a) => (
          <Link key={a.id} href={`/prazos?aba=${a.id}`} aria-current={aba === a.id ? "page" : undefined}
                className={`-mb-px border-b-2 px-3 py-2 text-sm ${aba === a.id ? "border-destaque font-medium" : "border-transparent text-texto-suave hover:text-texto"}`}>
            {a.rotulo}
          </Link>
        ))}
      </nav>
      <Suspense fallback={<Carregando />}>
        {aba === "lista" && <Lista filtro={typeof sp.filtro === "string" ? sp.filtro : "abertos"} responsavel={typeof sp.responsavel === "string" ? sp.responsavel : ""} />}
        {aba === "painel" && <Painel dias={typeof sp.dias === "string" ? Number(sp.dias) : 14} />}
        {aba === "calendario" && <Calendario ano={typeof sp.ano === "string" ? Number(sp.ano) : undefined} />}
        {aba === "calendario" && <Catalogo uf={typeof sp.uf === "string" ? sp.uf : ""} municipio={typeof sp.municipio === "string" ? sp.municipio : ""} />}
        {aba === "conferencia" && <Conferencia />}
        {aba === "prescricao" && <Prescricoes todas={sp.todas === "1"} />}
        {aba === "calendario" && <RevisaoETransferencia ano={(typeof sp.ano === "string" ? Number(sp.ano) : new Date().getFullYear()) + (typeof sp.ano === "string" ? 0 : 1)} />}
        {aba === "calculadora" && <AbaCalculadora />}
        {aba === "esteiras" && <Esteiras />}
      </Suspense>
    </>
  );
}

async function Lista({ filtro, responsavel }: { filtro: string; responsavel: string }) {
  let prazos: PrazoLista[];
  let usuarios: { id: string; nome: string; eu: boolean }[];
  let papel: string;
  let salvos: FiltroSalvo[];
  let ultimo: { consulta: string | null };
  try {
    const [p, u, eu, fs, ul] = await Promise.all([
      api.listaPrazos(filtro, responsavel || undefined),
      api.usuarios(),
      api.eu(),
      api.filtrosSalvos("prazos").catch(() => []),
      api.ultimoFiltro("prazos").catch(() => ({ tela: "prazos", consulta: null })),
    ]);
    [prazos, usuarios, papel, salvos, ultimo] = [p, u, eu.papel, fs, ul];
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const eu = usuarios.find((u) => u.eu)!;
  const gestor = papel === "socio_admin" || papel === "coordenador";
  const hoje = hojeLocal();
  const q = (extra: Record<string, string>) => `/prazos?${new URLSearchParams({ aba: "lista", filtro, ...(responsavel ? { responsavel } : {}), ...extra })}`;
  const paramsPrazos = new URLSearchParams();
  if (filtro !== "abertos") paramsPrazos.set("filtro", filtro);
  if (responsavel) paramsPrazos.set("responsavel", responsavel);
  const consultaPrazos = paramsPrazos.toString();
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {FILTROS.map((f) => (
          <Link key={f.id} href={q({ filtro: f.id })}
                className={`rounded-full border px-3 py-1 text-sm ${filtro === f.id ? "border-destaque bg-destaque text-superficie" : "border-borda bg-superficie hover:bg-fundo"}`}>
            {f.rotulo}
          </Link>
        ))}
        <form className="ml-auto flex flex-wrap items-center gap-2 text-sm">
          <input type="hidden" name="aba" value="lista" /><input type="hidden" name="filtro" value={filtro} />
          <label htmlFor="resp" className="text-texto-suave">Responsável</label>
          <select id="resp" name="responsavel" defaultValue={responsavel} className={`${campo} w-auto py-1`}>
            <option value="">Todos</option>
            {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
          </select>
          <button className="rounded-md border border-borda px-2 py-1 hover:bg-fundo">Filtrar</button>
        </form>
      </div>
      <BarraFiltros tela="prazos" caminhoBase="/prazos" consultaAtual={consultaPrazos} salvos={salvos} ultimoFiltro={ultimo.consulta} />
      <Secao titulo={FILTROS.find((f) => f.id === filtro)?.rotulo ?? "Prazos"} contagem={prazos.length}>
        {prazos.length === 0 ? <Vazio texto="Nenhum prazo neste filtro." /> : (
          <ul className="divide-y divide-borda">
            {prazos.map((p) => {
              const dias = diasAte(hoje, p.data_vencimento);
              const aberto = p.status === "aberto";
              return (
                <li key={p.id} className="flex flex-col gap-2 px-4 py-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{p.descricao}</p>
                    <p className="text-xs text-texto-suave">
                      <Link href={`/processos/${p.processo_id}`} className="font-mono hover:underline">{p.numero_cnj}</Link>
                      {[p.clientes, p.tribunal, p.comarca, `${p.quantidade} ${unidade(p.unidade)}${p.em_dobro ? " (em dobro)" : ""}`, p.responsavel].filter(Boolean).map((x) => ` · ${x}`)}
                    </p>
                    <p className="mt-0.5 text-xs">
                      {aberto ? (p.conferido_em
                        ? <span className={p.conferencias_exigidas === 2 && !p.conferido2_em ? "text-atencao" : "text-ok"}>
                            ✓ conferido por {p.conferido_por} em {dataBr(dataLocal(p.conferido_em))}
                            {p.conferencias_exigidas === 2 && (p.conferido2_em ? ` e por ${p.conferido2_por} em ${dataBr(dataLocal(p.conferido2_em))}` : " · falta a segunda conferência")}
                          </span>
                        : <span className="text-atencao">aguardando {p.conferencias_exigidas === 2 ? "duas conferências" : "conferência"} (cadastrado por {p.criado_por})</span>)
                        : <span className="text-texto-suave">{statusPrazo(p.status)} · baixado por {p.baixado_por} em {dataBr(dataLocal(p.baixado_em!))}</span>}
                      {p.recalculado_em && <span className="text-texto-suave"> · recalculado em {dataBr(dataLocal(p.recalculado_em))}</span>}
                      {p.reaberto_em && <span className="text-texto-suave"> · reaberto: {p.justificativa_reabertura}</span>}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-start gap-2 lg:flex-col lg:items-end">
                    <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${aberto ? tomDias(dias) : "bg-fundo text-texto-suave"}`}>
                      {aberto ? `${rotuloDias(dias)} · ` : ""}fatal {dataBr(p.data_vencimento)}
                    </span>
                    {p.data_vencimento !== p.vencimento_calculado && <span className="text-[11px] text-texto-suave">calculado {dataBr(p.vencimento_calculado)}</span>}
                    <div className="flex flex-wrap gap-2 text-xs">
                      <Link href={`/prazos/${p.id}/historico`} className="self-center text-texto-suave hover:text-texto hover:underline">Histórico</Link>
                      {aberto && p.criado_por_id !== eu.id && (!p.conferido_em || (p.conferencias_exigidas === 2 && !p.conferido2_em && p.conferido_por !== eu.nome)) && (
                        <FormAcao acao={conferirPrazo} rotulo="Conferir" variante="secundario" pendente="…" className="flex items-center gap-2">
                          <input type="hidden" name="id" value={p.id} />
                        </FormAcao>
                      )}
                      {aberto && p.conferencias_exigidas === 1 && (p.criado_por_id === eu.id || papel === "socio_admin" || papel === "coordenador") && (
                        <FormAcao acao={exigirConferenciaDupla} rotulo="Exigir 2 conferências" variante="secundario" pendente="…" className="flex items-center gap-2">
                          <input type="hidden" name="id" value={p.id} />
                        </FormAcao>
                      )}
                      {aberto && (
                        <FormAcao acao={recalcularPrazo} rotulo="Recalcular" variante="secundario" pendente="Calculando…" className="flex items-center gap-2">
                          <input type="hidden" name="id" value={p.id} />
                        </FormAcao>
                      )}
                      {!aberto && gestor && (
                        <details>
                          <summary className="cursor-pointer text-texto-suave hover:text-texto">Reabrir</summary>
                          <div className="mt-2 w-72">
                            <FormAcao acao={reabrirPrazo} rotulo="Reabrir prazo" variante="perigo" pendente="Reabrindo…">
                              <input type="hidden" name="id" value={p.id} />
                              <input name="justificativa" required minLength={10} placeholder="Por que volta a ficar aberto?" aria-label="Justificativa" className={campo} />
                            </FormAcao>
                          </div>
                        </details>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Secao>
      <p className="text-xs text-texto-suave">
        Conferência: outra pessoa confirma o cálculo de quem cadastrou. Recalcular: refaz a conta com o calendário de hoje (ex.: depois de cadastrar um feriado local).
      </p>
    </>
  );
}

async function Calendario({ ano: anoPedido }: { ano?: number }) {
  let dados, tribunais, papel: string;
  try {
    [dados, tribunais, { papel }] = await Promise.all([api.calendarioEscritorio(anoPedido), api.tribunais(), api.eu()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const gestor = papel === "socio_admin" || papel === "coordenador";
  const periodo = (e: { data_inicio: string; data_fim: string }) => e.data_inicio === e.data_fim ? dataBr(e.data_inicio) : `${dataBr(e.data_inicio)} a ${dataBr(e.data_fim)}`;
  const onde = (e: { abrangencia: string; uf: string | null; tribunal: string | null; comarca?: string | null }) =>
    e.abrangencia === "comarca" ? `${e.tribunal} · comarca de ${e.comarca}` : e.abrangencia === "tribunal" ? e.tribunal : e.abrangencia === "uf" || e.abrangencia === "estadual" ? `estado ${e.uf}` : e.abrangencia === "nacional" ? "nacional" : "todos os processos";
  return (
    <>
      <div className="flex items-center gap-2 text-sm">
        <Link href={`/prazos?aba=calendario&ano=${dados.ano - 1}`} className="rounded-md border border-borda px-2 py-1 hover:bg-fundo">‹ {dados.ano - 1}</Link>
        <strong>{dados.ano}</strong>
        <Link href={`/prazos?aba=calendario&ano=${dados.ano + 1}`} className="rounded-md border border-borda px-2 py-1 hover:bg-fundo">{dados.ano + 1} ›</Link>
      </div>
      <div className="rounded-lg border border-atencao/40 bg-atencao-fundo px-4 py-3 text-sm text-atencao">
        O SciAdv traz só o calendário nacional (feriados, recesso). Feriados estaduais e municipais e portarias de suspensão dos tribunais
        precisam ser cadastrados aqui pelo escritório, com a fonte. Um dia faltando ou errado muda o vencimento.
      </div>
      <Secao titulo={`Datas do escritório em ${dados.ano}`} contagem={dados.escritorio.length}>
        {dados.escritorio.length === 0 ? <Vazio texto="Nenhuma data cadastrada pelo escritório neste ano." /> : (
          <ul className="divide-y divide-borda">
            {dados.escritorio.map((e) => (
              <li key={e.id} className="flex flex-col gap-1 px-4 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p><span className="font-mono">{periodo(e)}</span> · <strong>{e.descricao}</strong></p>
                  <p className="text-xs text-texto-suave">{[EFEITO[e.efeito], onde(e), e.fonte, e.criado_por && `cadastrado por ${e.criado_por}`].filter(Boolean).join(" · ")}</p>
                </div>
                {gestor && (
                  <details className="text-xs">
                    <summary className="cursor-pointer text-texto-suave hover:text-critico">Excluir</summary>
                    <div className="mt-2"><FormAcao acao={excluirEventoCalendario} rotulo="Confirmar exclusão" variante="perigo"><input type="hidden" name="id" value={e.id} /></FormAcao></div>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
        {gestor && (
          <>
            <details className="border-t border-borda px-4 py-3">
              <summary className="cursor-pointer text-sm font-medium text-destaque">+ Cadastrar data</summary>
              <div className="mt-3"><FormCalendario tribunais={tribunais} /></div>
            </details>
            <details className="border-t border-borda px-4 py-3">
              <summary className="cursor-pointer text-sm font-medium text-destaque">+ Importar várias (colar lista)</summary>
              <div className="mt-3"><ImportarCalendario tribunais={tribunais} /></div>
            </details>
          </>
        )}
      </Secao>
      <Secao titulo={`Calendário nacional e dos tribunais em ${dados.ano}`} contagem={dados.referencia.length}>
        <ul className="divide-y divide-borda">
          {dados.referencia.map((e) => (
            <li key={e.id} className="px-4 py-2 text-sm">
              <span className="font-mono">{periodo(e)}</span> · {e.descricao}
              <span className="text-xs text-texto-suave"> · {[EFEITO[e.efeito], onde(e), e.fonte].filter(Boolean).join(" · ")}</span>
            </li>
          ))}
        </ul>
      </Secao>
    </>
  );
}

async function AbaCalculadora() {
  const tribunais = await api.tribunais();
  return (
    <Secao titulo="Calculadora de prazos">
      <div className="px-4 py-4"><Calculadora tribunais={tribunais} hoje={hojeLocal()} /></div>
    </Secao>
  );
}

async function Esteiras() {
  let modelos, papel: string;
  try {
    [modelos, { papel }] = await Promise.all([api.modelosEsteira(), api.eu()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const gestor = papel === "socio_admin" || papel === "coordenador";
  return (
    <>
      <p className="text-sm text-texto-suave">
        Ao cadastrar um prazo com &quot;criar esteira&quot;, o SciAdv cria estas tarefas em sequência, com datas contadas em dias úteis antes do prazo fatal.
      </p>
      {modelos.map((m) => (
        <Secao key={m.id} titulo={m.nome} contagem={m.etapas.length}>
          <div className="px-4 py-3">
            {m.tipos_prazo && <p className="mb-3 text-xs text-texto-suave">Usada em: {m.tipos_prazo}</p>}
            {gestor ? <EditorEsteira modelo={m} /> : (
              <ol className="list-decimal pl-5 text-sm">
                {m.etapas.map((e) => <li key={e.ordem}>{e.titulo} <span className="text-texto-suave">· {e.dias} dia(s) útil(eis) antes do fatal</span></li>)}
              </ol>
            )}
          </div>
        </Secao>
      ))}
    </>
  );
}

async function Painel({ dias }: { dias: number }) {
  let dados, eu;
  try {
    [dados, eu] = await Promise.all([api.painelPrazos(dias), api.eu()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <form className="flex items-center gap-2 text-sm" aria-label="Período do painel">
        <input type="hidden" name="aba" value="painel" />
        <label htmlFor="dias-painel" className="text-texto-suave">Próximos</label>
        <select id="dias-painel" name="dias" defaultValue={String(dados.dias)} className="rounded-md border border-borda bg-superficie px-2 py-1">
          {[7, 14, 30, 60].map((d) => <option key={d} value={d}>{d} dias</option>)}
        </select>
        <button className="rounded-md border border-borda px-2 py-1 hover:bg-fundo">Ver</button>
      </form>
      <PainelPrazosPessoas dados={dados} gestor={eu.papel === "socio_admin" || eu.papel === "coordenador"} />
    </>
  );
}

const UFS_CATALOGO = ["AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA", "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO"];

/** Feriados prontos (backlog 143): o escritório escolhe a UF e o município, confere na fonte e importa. */
async function Catalogo({ uf, municipio }: { uf: string; municipio: string }) {
  const eu = await api.eu();
  const gestor = eu.papel === "socio_admin" || eu.papel === "coordenador";
  const ano = Number(hojeLocal().slice(0, 4));
  const cat = uf ? await api.catalogoFeriados(uf, municipio, ano) : null;
  return (
    <Secao titulo="Feriados prontos para importar">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          Feriados estaduais, municipais das capitais e os móveis do expediente forense (Carnaval, Semana Santa, Corpus Christi).
          Eles <strong>não entram no cálculo sozinhos</strong>: confira cada um na lei ou na portaria e importe. Os importados são renovados para o ano seguinte em dezembro.
        </p>
        <form className="flex flex-wrap items-end gap-2" aria-label="Escolher UF e município">
          <input type="hidden" name="aba" value="calendario" />
          <div>
            <label className={rotuloCampo} htmlFor="cat-uf">UF</label>
            <select id="cat-uf" name="uf" defaultValue={uf} className={campo}>
              <option value="">Escolha</option>
              {UFS_CATALOGO.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </div>
          {cat && cat.municipios.length > 0 && (
            <div>
              <label className={rotuloCampo} htmlFor="cat-mun">Município</label>
              <select id="cat-mun" name="municipio" defaultValue={municipio} className={campo}>
                <option value="">Só os estaduais e móveis</option>
                {cat.municipios.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
          )}
          <button className="rounded-md border border-borda px-3 py-2 hover:bg-fundo">Ver feriados</button>
        </form>
        {cat && (
          <FormAcao acao={importarCatalogoFeriados} rotulo="Importar os marcados" pendente="Importando…" className="flex flex-col gap-3">
            <ul className="divide-y divide-borda rounded-md border border-borda">
              {cat.itens.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <label className="flex items-start gap-2">
                    <input type="checkbox" name="ids" value={i.id} disabled={!gestor || i.datas.every((d) => d.importado)} className="mt-1" />
                    <span>
                      {i.descricao} <span className="text-xs text-texto-suave">({i.abrangencia === "movel" ? "móvel" : i.abrangencia === "forense" ? "Justiça Federal" : i.abrangencia === "estadual" ? `estadual, ${i.uf}` : `municipal, ${i.municipio}`})</span>
                      <span className="block text-xs text-texto-suave">Fonte: {i.fonte}</span>
                    </span>
                  </label>
                  <span className="text-xs">{i.datas.map((d) => `${dataBr(d.data)}${d.importado ? " ✓" : ""}`).join(" · ")}</span>
                </li>
              ))}
            </ul>
            {gestor && (
              <div className="flex flex-wrap items-center gap-4">
                {[ano, ano + 1].map((a) => <label key={a} className="flex items-center gap-1"><input type="checkbox" name="anos" value={a} defaultChecked /> {a}</label>)}
                <label className="flex items-center gap-1">Móveis só na comarca <input name="comarca" placeholder="(todas)" aria-label="Comarca dos feriados móveis" className={`${campo} w-40`} /></label>
                <label className="flex items-center gap-2 font-medium"><input type="checkbox" name="conferido" /> Conferi cada feriado marcado na fonte</label>
              </div>
            )}
          </FormAcao>
        )}
      </div>
    </Secao>
  );
}

/** Tipos de prazo que exigem duas conferências (backlog 142). */
async function Conferencia() {
  const [tipos, eu] = await Promise.all([api.tiposConferencia(), api.eu()]);
  const gestor = eu.papel === "socio_admin" || eu.papel === "coordenador";
  return (
    <Secao titulo="Conferência dupla por tipo de prazo">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          Todo prazo é conferido por alguém diferente de quem cadastrou. Nos tipos marcados (os mais arriscados, como contestação e recursos),
          são <strong>duas pessoas</strong>. Faltando 2 dias para o vencimento sem as conferências, a gestão é avisada.
        </p>
        <FormAcao acao={definirConferenciaDupla} rotulo="Salvar" variante="secundario" className="flex flex-col gap-3">
          <div className="grid gap-1 sm:grid-cols-2">
            {tipos.map((t) => (
              <label key={t.codigo} className="flex items-center gap-2">
                <input type="checkbox" name="tipos" value={t.codigo} defaultChecked={t.dupla} disabled={!gestor} /> {t.nome}
              </label>
            ))}
          </div>
        </FormAcao>
      </div>
    </Secao>
  );
}

/** Prescrições e decadências do escritório (backlog 233). Cadastro na ficha do processo. */
async function Prescricoes({ todas }: { todas: boolean }) {
  const itens = await api.prescricoes({ todas }).catch(() => null);
  if (!itens) return null;
  return (
    <Secao titulo="Prescrição e decadência" contagem={itens.length}>
      <p className="px-4 pt-3 text-xs text-texto-suave">
        Prazos de direito material dos processos e clientes. Cadastre na ficha do processo; o responsável é avisado 180, 90, 30 e 7 dias antes.
        {" "}<Link href={todas ? "/prazos?aba=prescricao" : "/prazos?aba=prescricao&todas=1"} className="text-destaque underline">{todas ? "Só as em aberto" : "Ver também as resolvidas"}</Link>
      </p>
      <ListaPrescricoes itens={itens} mostrarProcesso />
    </Secao>
  );
}
