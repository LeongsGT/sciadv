import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { conferirPrazo, excluirEventoCalendario, reabrirPrazo, recalcularPrazo } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { campo } from "@/lib/estilos";
import { Calculadora, EditorEsteira, FormCalendario, ImportarCalendario } from "@/components/prazos";
import { api, ErroApi, type PrazoLista } from "@/lib/api";
import { dataBr, dataLocal, diasAte, hojeLocal, rotuloDias, statusPrazo, tomDias, unidade } from "@/lib/formato";

export const metadata: Metadata = { title: "Prazos" };

const ABAS = [
  { id: "lista", rotulo: "Prazos" },
  { id: "calendario", rotulo: "Calendário do escritório" },
  { id: "calculadora", rotulo: "Calculadora" },
  { id: "esteiras", rotulo: "Esteiras de tarefas" },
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
        {aba === "calendario" && <Calendario ano={typeof sp.ano === "string" ? Number(sp.ano) : undefined} />}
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
  try {
    const [p, u, eu] = await Promise.all([api.listaPrazos(filtro, responsavel || undefined), api.usuarios(), api.eu()]);
    [prazos, usuarios, papel] = [p, u, eu.papel];
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const eu = usuarios.find((u) => u.eu)!;
  const gestor = papel === "socio_admin" || papel === "coordenador";
  const hoje = hojeLocal();
  const q = (extra: Record<string, string>) => `/prazos?${new URLSearchParams({ aba: "lista", filtro, ...(responsavel ? { responsavel } : {}), ...extra })}`;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {FILTROS.map((f) => (
          <Link key={f.id} href={q({ filtro: f.id })}
                className={`rounded-full border px-3 py-1 text-sm ${filtro === f.id ? "border-destaque bg-destaque text-superficie" : "border-borda bg-superficie hover:bg-fundo"}`}>
            {f.rotulo}
          </Link>
        ))}
        <form className="ml-auto flex items-center gap-2 text-sm">
          <input type="hidden" name="aba" value="lista" /><input type="hidden" name="filtro" value={filtro} />
          <label htmlFor="resp" className="text-texto-suave">Responsável</label>
          <select id="resp" name="responsavel" defaultValue={responsavel} className={`${campo} w-auto py-1`}>
            <option value="">Todos</option>
            {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
          </select>
          <button className="rounded-md border border-borda px-2 py-1 hover:bg-fundo">Filtrar</button>
        </form>
      </div>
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
                        ? <span className="text-ok">✓ conferido por {p.conferido_por} em {dataBr(dataLocal(p.conferido_em))}</span>
                        : <span className="text-atencao">aguardando conferência (cadastrado por {p.criado_por})</span>)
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
                      {aberto && !p.conferido_em && p.criado_por_id !== eu.id && (
                        <FormAcao acao={conferirPrazo} rotulo="Conferir" variante="secundario" pendente="…" className="flex items-center gap-2">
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
