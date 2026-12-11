import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { area, AREAS, dinheiro } from "@/lib/formato";

export const metadata: Metadata = { title: "Jurimetria e painel do sócio" };

const ABAS = [
  { id: "socio", rotulo: "Painel do sócio" },
  { id: "tempo", rotulo: "Tempo esperado" },
  { id: "juizo", rotulo: "Perfil do juízo" },
  { id: "estimativa", rotulo: "Chance e valor esperado" },
  { id: "perdas", rotulo: "Onde perdemos dinheiro" },
  { id: "adversarios", rotulo: "Adversário recorrente" },
  { id: "previsao", rotulo: "Previsão de entrada" },
  { id: "simulacao", rotulo: "Simulação de crescimento" },
  { id: "anual", rotulo: "Relatório anual" },
] as const;

type Sp = Record<string, string | string[] | undefined>;
type Props = { searchParams: Promise<Sp> };
const um = (sp: Sp, k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]) || undefined;

const formatarValor = (unidade: "numero" | "percentual" | "moeda", v: number | null) => {
  if (v === null) return "Sem base";
  if (unidade === "moeda") return dinheiro(v);
  if (unidade === "percentual") return `${v}%`;
  return String(v);
};

export default function PaginaJurimetria({ searchParams }: Props) {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <div>
        <Link href="/relatorios/indicadores" className="text-sm text-destaque hover:underline">← Indicadores</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Jurimetria e painel do sócio</h1>
        <p className="text-sm text-texto-suave">
          Números sustentados pelo histórico real do escritório e, quando solicitado, por amostra pública do DataJud. Onde a amostra é pequena, o sistema avisa em vez de inventar.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: Props) {
  const sp = await searchParams;
  const aba = ABAS.some((a) => a.id === sp.aba) ? (sp.aba as (typeof ABAS)[number]["id"]) : "socio";
  return (
    <>
      <nav aria-label="Abas de jurimetria" className="flex flex-wrap gap-2">
        {ABAS.map((a) => (
          <Link
            key={a.id}
            href={a.id === "socio" ? "/jurimetria" : `/jurimetria?aba=${a.id}`}
            className={`rounded-md border px-3 py-1.5 text-sm ${
              aba === a.id ? "border-destaque bg-destaque/10 font-medium" : "border-borda bg-superficie hover:bg-fundo"
            }`}
          >
            {a.rotulo}
          </Link>
        ))}
      </nav>
      {aba === "socio" && <AbaPainelSocio />}
      {aba === "tempo" && <AbaTempo sp={sp} />}
      {aba === "juizo" && <AbaJuizo sp={sp} />}
      {aba === "estimativa" && <AbaEstimativa sp={sp} />}
      {aba === "perdas" && <AbaPerdas sp={sp} />}
      {aba === "adversarios" && <AbaAdversarios />}
      {aba === "previsao" && <AbaPrevisao sp={sp} />}
      {aba === "simulacao" && <AbaSimulacao sp={sp} />}
      {aba === "anual" && <AbaAnual sp={sp} />}
    </>
  );
}

async function AbaPainelSocio() {
  let dados: Awaited<ReturnType<typeof api.jurimetriaPainelSocio>> | null = null;
  let erroMsg = "";
  try {
    dados = await api.jurimetriaPainelSocio();
  } catch (erro) {
    if (erro instanceof ErroApi) erroMsg = erro.message;
    else throw erro;
  }
  if (!dados) return <ErroCarga mensagem={erroMsg} />;

  return (
    <Secao titulo="Os seis números que importam (últimos 30 dias × 30 dias anteriores)">
      <div className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3">
        {dados.numeros.map((n) => (
          <div key={n.id} className="flex flex-col gap-1 rounded-lg border border-borda bg-fundo p-4">
            <p className="text-xs font-medium text-texto-suave">{n.titulo}</p>
            <p className="text-2xl font-semibold tracking-tight">{formatarValor(n.unidade, n.atual)}</p>
            {n.anterior !== null && (
              <p className="text-xs text-texto-suave">
                Anterior: {formatarValor(n.unidade, n.anterior)}
                {n.diferenca !== null && n.diferenca !== 0 ? ` (${n.diferenca > 0 ? "+" : ""}${formatarValor(n.unidade, n.diferenca)})` : ""}
              </p>
            )}
            <p className="mt-1 text-xs text-texto-suave">{n.motivo}</p>
          </div>
        ))}
      </div>
    </Secao>
  );
}

async function AbaTempo({ sp }: { sp: Sp }) {
  const vara = um(sp, "vara");
  const classe = um(sp, "classe");
  const tribunal = um(sp, "tribunal");
  const consultarDatajud = um(sp, "consultarDatajud");

  let dados: Awaited<ReturnType<typeof api.jurimetriaTempo>> | null = null;
  let erroMsg = "";
  try {
    dados = await api.jurimetriaTempo({ vara, classe, tribunal, consultarDatajud });
  } catch (erro) {
    if (erro instanceof ErroApi) erroMsg = erro.message;
    else throw erro;
  }
  if (!dados) return <ErroCarga mensagem={erroMsg} />;

  return (
    <>
      <form className="grid gap-3 rounded-lg border border-borda bg-superficie p-4 sm:grid-cols-4">
        <input type="hidden" name="aba" value="tempo" />
        <div>
          <label className={rotuloCampo} htmlFor="jt-vara">Vara / órgão</label>
          <input id="jt-vara" name="vara" defaultValue={vara ?? ""} placeholder="Ex.: 1ª Vara Cível" className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="jt-classe">Classe de ação</label>
          <input id="jt-classe" name="classe" defaultValue={classe ?? ""} placeholder="Ex.: Procedimento Comum" className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="jt-trib">Tribunal (sigla)</label>
          <input id="jt-trib" name="tribunal" defaultValue={tribunal ?? ""} placeholder="TJMG" className={`${campo} uppercase`} />
        </div>
        <div className="flex flex-col justify-end gap-2">
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" name="consultarDatajud" value="sim" defaultChecked={consultarDatajud === "sim"} />
            <span>Consultar amostra do DataJud (CNJ)</span>
          </label>
          <button className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Filtrar</button>
        </div>
      </form>

      {dados.datajud && (
        <Secao titulo={`Amostra externa do DataJud (${dados.datajud.tribunal})`}>
          <div className="px-4 py-3 text-sm">
            <p>
              Consultados: <strong>{dados.datajud.processosConsultados}</strong> · Com sentença: <strong>{dados.datajud.comSentenca}</strong>
              {dados.datajud.medianaDias !== null && <> · Mediana: <strong>{dados.datajud.medianaDias} dias</strong> (média {dados.datajud.mediaDias} d, de {dados.datajud.menorDias} a {dados.datajud.maiorDias} d)</>}
            </p>
            {dados.datajud.aviso && <p className="mt-1 text-xs text-atencao">{dados.datajud.aviso}</p>}
          </div>
        </Secao>
      )}

      <Secao titulo="Base do escritório: vara × classe (até a primeira sentença)" contagem={dados.escritorio.porVaraClasse.length}>
        {dados.escritorio.porVaraClasse.length === 0 ? <Vazio texto="Nenhum processo encontrado com esses filtros." /> : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-texto-suave">
                <th className="px-4 py-2 font-normal">Vara × Classe</th>
                <th className="px-2 py-2 text-right font-normal">Com sentença</th>
                <th className="px-2 py-2 text-right font-normal">Mediana</th>
                <th className="px-2 py-2 text-right font-normal">Faixa (P25–P75)</th>
                <th className="px-4 py-2 text-right font-normal">Base</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borda">
              {dados.escritorio.porVaraClasse.map((r) => (
                <tr key={`${r.vara}-${r.classe}-${r.tribunal}`}>
                  <td className="px-4 py-1.5">{r.vara} · <span className="text-texto-suave">{r.classe}</span>{r.tribunal ? ` (${r.tribunal})` : ""}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{r.n} de {r.processos}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{r.medianaDias === null ? "—" : `${r.medianaDias} d`}</td>
                  <td className="px-2 py-1.5 text-right font-mono text-xs">{r.p25Dias === null ? "—" : `${r.p25Dias} a ${r.p75Dias} d`}</td>
                  <td className="px-4 py-1.5 text-right text-xs">{r.temBase ? <span className="text-ok">Suficiente</span> : <span className="text-atencao">Amostra pequena</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="border-t border-borda px-4 py-2 text-xs text-texto-suave">{dados.observacao}</p>
      </Secao>
    </>
  );
}

async function AbaJuizo({ sp }: { sp: Sp }) {
  const vara = um(sp, "vara");
  const juiz = um(sp, "juiz");
  let dados: Awaited<ReturnType<typeof api.jurimetriaJuizo>> | null = null;
  let erroMsg = "";
  try {
    dados = await api.jurimetriaJuizo({ vara, juiz });
  } catch (erro) {
    if (erro instanceof ErroApi) erroMsg = erro.message;
    else throw erro;
  }
  if (!dados) return <ErroCarga mensagem={erroMsg} />;

  return (
    <>
      <form className="grid gap-3 rounded-lg border border-borda bg-superficie p-4 sm:grid-cols-3">
        <input type="hidden" name="aba" value="juizo" />
        <div>
          <label className={rotuloCampo} htmlFor="jj-vara">Vara / órgão</label>
          <input id="jj-vara" name="vara" defaultValue={vara ?? ""} className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="jj-juiz">Juiz</label>
          <input id="jj-juiz" name="juiz" defaultValue={juiz ?? ""} className={campo} />
        </div>
        <div className="flex items-end">
          <button className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Filtrar</button>
        </div>
      </form>

      <Secao titulo="Perfil dos juízos" contagem={dados.juizos.length}>
        {dados.juizos.length === 0 ? <Vazio texto="Nenhum juízo encontrado." /> : (
          <ul className="divide-y divide-borda">
            {dados.juizos.map((j) => (
              <li key={`${j.vara}-${j.juiz ?? ""}-${j.tribunal ?? ""}`} className="flex flex-col gap-1 px-4 py-3 text-sm">
                <p className="font-medium">
                  {j.vara}{j.juiz ? ` · Juiz(a) ${j.juiz}` : ""}{j.tribunal ? ` (${j.tribunal})` : ""}
                </p>
                <p className="text-xs text-texto-suave">
                  {j.processos} processo(s) · {j.julgados} julgado(s) ({j.favoraveis} favoráveis, {j.parciais} parciais, {j.desfavoraveis} desfavoráveis, {j.acordos} acordos)
                  {j.tempo.medianaDias !== null ? ` · Mediana até sentença: ${j.tempo.medianaDias} d${j.tempo.temBase ? "" : " (amostra pequena)"}` : ""}
                </p>
                {j.pedidosFrequentes.length > 0 && (
                  <p className="text-xs text-texto-suave">
                    Costuma pedir antes de decidir: {j.pedidosFrequentes.map((p) => `${p.pedido} (${p.processos})`).join(", ")}.
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </>
  );
}

async function AbaEstimativa({ sp }: { sp: Sp }) {
  const areaF = um(sp, "area");
  const classe = um(sp, "classe");
  const vara = um(sp, "vara");
  const proveito = um(sp, "proveito");
  const pontos = um(sp, "pontos");
  const custo = um(sp, "custo");

  let dados: Awaited<ReturnType<typeof api.jurimetriaEstimativa>> | null = null;
  let erroMsg = "";
  try {
    dados = await api.jurimetriaEstimativa({ area: areaF, classe, vara, proveito, pontos, custo });
  } catch (erro) {
    if (erro instanceof ErroApi) erroMsg = erro.message;
    else throw erro;
  }
  if (!dados) return <ErroCarga mensagem={erroMsg} />;

  return (
    <>
      <form className="grid gap-3 rounded-lg border border-borda bg-superficie p-4 sm:grid-cols-3">
        <input type="hidden" name="aba" value="estimativa" />
        <div>
          <label className={rotuloCampo} htmlFor="je-area">Área</label>
          <select id="je-area" name="area" defaultValue={areaF ?? ""} className={campo}>
            <option value="">Qualquer área</option>
            {AREAS.map((a) => <option key={a} value={a}>{area(a)}</option>)}
          </select>
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="je-classe">Classe</label>
          <input id="je-classe" name="classe" defaultValue={classe ?? ""} placeholder="Opcional" className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="je-vara">Vara</label>
          <input id="je-vara" name="vara" defaultValue={vara ?? ""} placeholder="Opcional" className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="je-proveito">Proveito provável (R$)</label>
          <input id="je-proveito" name="proveito" type="number" step="0.01" min={0} defaultValue={proveito ?? ""} placeholder="Ex.: 25000" className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="je-pontos">Pontos estimados {dados.custoPorPonto ? `(a ${dinheiro(dados.custoPorPonto)}/pt)` : ""}</label>
          <input id="je-pontos" name="pontos" type="number" min={0} defaultValue={pontos ?? ""} placeholder="Ex.: 20" className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="je-custo">Ou custo direto estimado (R$)</label>
          <input id="je-custo" name="custo" type="number" step="0.01" min={0} defaultValue={custo ?? ""} placeholder="Opcional" className={campo} />
        </div>
        <div className="sm:col-span-3">
          <button className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Calcular estimativa</button>
        </div>
      </form>

      <div className="grid gap-4 lg:grid-cols-2">
        <Secao titulo="Chance de êxito (intervalo de confiança 95%)">
          <div className="flex flex-col gap-2 px-4 py-3 text-sm">
            {dados.exito.temBase ? (
              <>
                <p className="text-2xl font-semibold">{dados.exito.estimativaPct}%</p>
                <p className="text-xs text-texto-suave">
                  Intervalo provável: <strong>{dados.exito.intervaloMinPct}% a {dados.exito.intervaloMaxPct}%</strong> ·{" "}
                  Sustentado por <strong>{dados.exito.casos} caso(s)</strong> ({dados.exito.favoraveis} favoráveis, {dados.exito.parciais} parciais, {dados.exito.desfavoraveis} desfavoráveis).
                </p>
              </>
            ) : (
              <p className="font-medium text-atencao">Sem base estatística suficiente</p>
            )}
            <p className="text-xs text-texto-suave">{dados.exito.aviso}</p>
          </div>
        </Secao>

        <Secao titulo="Valor esperado do caso">
          <div className="flex flex-col gap-2 px-4 py-3 text-sm">
            {dados.valorEsperado.temBase && dados.valorEsperado.valorEsperado !== null ? (
              <>
                <p className="text-2xl font-semibold">{dinheiro(dados.valorEsperado.valorEsperado)}</p>
                <p className="text-xs text-texto-suave">
                  Faixa esperada: <strong>{dinheiro(dados.valorEsperado.faixaMin!)} a {dinheiro(dados.valorEsperado.faixaMax!)}</strong> ·{" "}
                  Custo estimado: <strong>{dinheiro(dados.valorEsperado.custoProducao)}</strong> ·{" "}
                  Margem esperada: <strong>{dinheiro(dados.valorEsperado.margemEsperada!)}</strong>
                </p>
              </>
            ) : (
              <p className="font-medium text-atencao">Ainda não calculado</p>
            )}
            <p className="text-xs text-texto-suave">{dados.valorEsperado.aviso}</p>
          </div>
        </Secao>
      </div>
    </>
  );
}

async function AbaPerdas({ sp }: { sp: Sp }) {
  const dias = um(sp, "dias");
  let dados: Awaited<ReturnType<typeof api.jurimetriaPerdas>> | null = null;
  let erroMsg = "";
  try {
    dados = await api.jurimetriaPerdas(dias);
  } catch (erro) {
    if (erro instanceof ErroApi) erroMsg = erro.message;
    else throw erro;
  }
  if (!dados) return <ErroCarga mensagem={erroMsg} />;

  return (
    <Secao titulo="Casos onde o custo em pontos superou o honorário recebido" contagem={dados.deficitarios.length}>
      <p className="border-b border-borda px-4 py-3 text-sm text-texto-suave">{dados.aviso}</p>
      {dados.deficitarios.length === 0 ? (
        <Vazio texto={dados.temBase ? "Nenhum caso deficitário encontrado." : "Sem base de custo por ponto neste período."} />
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-texto-suave">
              <th className="px-4 py-2 font-normal">Processo</th>
              <th className="px-2 py-2 font-normal">Cliente</th>
              <th className="px-2 py-2 text-right font-normal">Pontos</th>
              <th className="px-2 py-2 text-right font-normal">Custo estimado</th>
              <th className="px-2 py-2 text-right font-normal">Recebido</th>
              <th className="px-4 py-2 text-right font-normal">Saldo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-borda">
            {dados.deficitarios.map((c) => (
              <tr key={c.processoId}>
                <td className="px-4 py-1.5 font-mono text-xs"><Link href={`/processos/${c.processoId}`} className="text-destaque hover:underline">{c.numeroCnj}</Link></td>
                <td className="px-2 py-1.5">{c.cliente ?? "—"}</td>
                <td className="px-2 py-1.5 text-right font-mono">{c.pontos}</td>
                <td className="px-2 py-1.5 text-right font-mono">{dinheiro(c.custoEstimado)}</td>
                <td className="px-2 py-1.5 text-right font-mono">{dinheiro(c.honorariosRecebidos)}</td>
                <td className="px-4 py-1.5 text-right font-mono text-critico">{dinheiro(c.saldo)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Secao>
  );
}

async function AbaAdversarios() {
  let dados: Awaited<ReturnType<typeof api.jurimetriaAdversarios>> | null = null;
  let erroMsg = "";
  try {
    dados = await api.jurimetriaAdversarios();
  } catch (erro) {
    if (erro instanceof ErroApi) erroMsg = erro.message;
    else throw erro;
  }
  if (!dados) return <ErroCarga mensagem={erroMsg} />;

  return (
    <Secao titulo="Quem o escritório mais enfrenta" contagem={dados.adversarios.length}>
      <p className="border-b border-borda px-4 py-3 text-sm text-texto-suave">
        O mesmo adversário escrito de jeitos diferentes pelas varas aparece numa linha só. A taxa de êxito só aparece com{" "}
        {dados.amostraMinima} casos encerrados ou mais; parcialmente procedente e acordo contam como meio êxito, e o que
        encerrou sem julgamento de mérito fica fora da conta.
      </p>
      {dados.adversarios.length === 0 ? (
        <Vazio texto="Nenhuma parte contrária cadastrada nos processos da carteira." />
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-texto-suave">
              <th className="px-4 py-2 font-normal">Adversário</th>
              <th className="px-2 py-2 text-right font-normal">Processos</th>
              <th className="px-2 py-2 text-right font-normal">Em andamento</th>
              <th className="px-2 py-2 text-right font-normal">Favoráveis</th>
              <th className="px-2 py-2 text-right font-normal">Desfavoráveis</th>
              <th className="px-2 py-2 text-right font-normal">Êxito</th>
              <th className="px-4 py-2 font-normal">O que funcionou</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-borda">
            {dados.adversarios.map((a) => (
              <tr key={a.nome}>
                <td className="px-4 py-1.5">
                  {a.nome}
                  {a.nomesVistos.length > 1 && (
                    <span className="block text-xs text-texto-suave">Também consta como: {a.nomesVistos.filter((n) => n !== a.nome).join(" · ")}</span>
                  )}
                </td>
                <td className="px-2 py-1.5 text-right font-mono">{a.confrontos}</td>
                <td className="px-2 py-1.5 text-right font-mono">{a.emAndamento}</td>
                <td className="px-2 py-1.5 text-right font-mono">{a.favoraveis}{a.parciais > 0 ? ` (+${a.parciais} parc.)` : ""}</td>
                <td className="px-2 py-1.5 text-right font-mono">{a.desfavoraveis}</td>
                <td className="px-2 py-1.5 text-right font-mono">
                  {a.exitoPct === null ? <span className="text-atencao">Sem base</span> : `${a.exitoPct}%`}
                </td>
                <td className="px-4 py-1.5 text-xs">
                  {a.oQueFuncionou
                    ? `${a.oQueFuncionou.valor} (${a.oQueFuncionou.recorte}): ${a.oQueFuncionou.exitoPct}% em ${a.oQueFuncionou.casos} caso(s)`
                    : <span className="text-texto-suave">{a.aviso}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Secao>
  );
}

async function AbaPrevisao({ sp }: { sp: Sp }) {
  const semanas = um(sp, "semanas");
  let dados: Awaited<ReturnType<typeof api.jurimetriaPrevisao>> | null = null;
  let erroMsg = "";
  try {
    dados = await api.jurimetriaPrevisao(semanas);
  } catch (erro) {
    if (erro instanceof ErroApi) erroMsg = erro.message;
    else throw erro;
  }
  if (!dados) return <ErroCarga mensagem={erroMsg} />;

  return (
    <>
      <form method="get" className="flex flex-wrap items-end gap-3 rounded-lg border border-borda bg-superficie p-4">
        <input type="hidden" name="aba" value="previsao" />
        <div>
          <label className={rotuloCampo} htmlFor="jp-semanas">Semanas de histórico</label>
          <input id="jp-semanas" name="semanas" type="number" min={6} max={52} defaultValue={semanas ?? "12"} className={campo} />
        </div>
        <button className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Recalcular</button>
      </form>

      <div className="grid gap-4 lg:grid-cols-2">
        {dados.previsoes.map((p) => (
          <Secao key={p.tipo} titulo={p.titulo}>
            <div className="flex flex-col gap-2 px-4 py-3 text-sm">
              {p.temBase && p.tipicaSemana !== null ? (
                <>
                  <p className="text-2xl font-semibold">{p.tipicaSemana}</p>
                  <p className="text-xs text-texto-suave">
                    Semana típica entre <strong>{p.faixaMin}</strong> e <strong>{p.faixaMax}</strong> ·{" "}
                    Menor semana observada: {p.menor} · Maior: {p.maior}
                  </p>
                </>
              ) : (
                <p className="font-medium text-atencao">Histórico curto demais para falar de semana típica</p>
              )}
              <p className="text-xs text-texto-suave">{p.aviso}</p>
            </div>
          </Secao>
        ))}
      </div>

      <Secao titulo="Para dimensionar a equipe">
        <div className="flex flex-col gap-2 px-4 py-3 text-sm">
          <p>
            Equipe ativa hoje: <strong>{dados.equipeAtiva} pessoa(s)</strong>.{" "}
            {dados.porPessoa === null
              ? "Sem semana típica calculada, não há carga por pessoa a informar."
              : <>Numa semana típica, cada pessoa recebe <strong>{dados.porPessoa}</strong> item(ns) entre intimação e prazo novo.</>}
          </p>
          <p className="text-xs text-texto-suave">{dados.aviso}</p>
        </div>
      </Secao>

      {dados.serie.length > 0 && (
        <Secao titulo="Semanas observadas" contagem={dados.serie.length}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-texto-suave">
                <th className="px-4 py-2 font-normal">Semana de</th>
                <th className="px-2 py-2 text-right font-normal">Intimações</th>
                <th className="px-4 py-2 text-right font-normal">Prazos novos</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borda">
              {dados.serie.map((s) => (
                <tr key={s.inicio}>
                  <td className="px-4 py-1.5 font-mono text-xs">{s.inicio}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{s.intimacoes}</td>
                  <td className="px-4 py-1.5 text-right font-mono">{s.prazos}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Secao>
      )}
    </>
  );
}

async function AbaSimulacao({ sp }: { sp: Sp }) {
  const crescimento = um(sp, "crescimento");
  let dados: Awaited<ReturnType<typeof api.jurimetriaSimulacao>> | null = null;
  let erroMsg = "";
  try {
    dados = await api.jurimetriaSimulacao(crescimento);
  } catch (erro) {
    if (erro instanceof ErroApi) erroMsg = erro.message;
    else throw erro;
  }
  if (!dados) return <ErroCarga mensagem={erroMsg} />;

  return (
    <>
      <form method="get" className="flex flex-wrap items-end gap-3 rounded-lg border border-borda bg-superficie p-4">
        <input type="hidden" name="aba" value="simulacao" />
        <div>
          <label className={rotuloCampo} htmlFor="js-crescimento">Crescimento da carteira (%)</label>
          <input id="js-crescimento" name="crescimento" type="number" min={-90} max={300} step={5} defaultValue={crescimento ?? "30"} className={campo} />
        </div>
        <button className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Simular</button>
      </form>

      <Secao titulo={`Carga com a carteira ${dados.crescimentoPct}% maior`}>
        {!dados.temBase ? (
          <Vazio texto={dados.aviso} />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-texto-suave">
                <th className="px-4 py-2 font-normal">O que</th>
                <th className="px-2 py-2 text-right font-normal">Hoje</th>
                <th className="px-2 py-2 text-right font-normal">Simulado</th>
                <th className="px-4 py-2 text-right font-normal">Diferença</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borda">
              {dados.carga.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-1.5">{l.titulo}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{l.unidade === "moeda" ? dinheiro(l.hoje) : l.hoje}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{l.unidade === "moeda" ? dinheiro(l.simulado) : l.simulado}</td>
                  <td className="px-4 py-1.5 text-right font-mono">{l.unidade === "moeda" ? dinheiro(l.diferenca) : l.diferenca}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Secao>

      <div className="grid gap-4 lg:grid-cols-2">
        {dados.caixa.map((c) => (
          <Secao key={c.cenario} titulo={`Caixa: ${c.cenario.toLowerCase()}`}>
            <div className="flex flex-col gap-1 px-4 py-3 text-sm">
              <p className="text-2xl font-semibold">{dinheiro(c.resultado)}</p>
              <p className="text-xs text-texto-suave">
                Recebimento de {dinheiro(c.receita)} contra despesa de {dinheiro(c.despesa)} no mês.
              </p>
              <p className="text-xs text-texto-suave">{c.explicacao}</p>
            </div>
          </Secao>
        ))}
      </div>

      <Secao titulo="Gente">
        <div className="flex flex-col gap-2 px-4 py-3 text-sm">
          <p>{dados.gargalo}</p>
        </div>
      </Secao>

      <Secao titulo="Premissas desta simulação">
        <ul className="flex flex-col gap-1 px-4 py-3 text-sm text-texto-suave">
          {dados.premissas.map((p) => <li key={p}>· {p}</li>)}
        </ul>
      </Secao>
    </>
  );
}

async function AbaAnual({ sp }: { sp: Sp }) {
  const ano = um(sp, "ano");
  let dados: Awaited<ReturnType<typeof api.jurimetriaRelatorioAnual>> | null = null;
  let erroMsg = "";
  try {
    dados = await api.jurimetriaRelatorioAnual(ano);
  } catch (erro) {
    if (erro instanceof ErroApi) erroMsg = erro.message;
    else throw erro;
  }
  if (!dados) return <ErroCarga mensagem={erroMsg} />;

  const t = dados.totais;
  return (
    <>
      <form method="get" className="flex flex-wrap items-end gap-3 rounded-lg border border-borda bg-superficie p-4">
        <input type="hidden" name="aba" value="anual" />
        <div>
          <label className={rotuloCampo} htmlFor="ja-ano">Ano</label>
          <input id="ja-ano" name="ano" type="number" min={2000} max={dados.ano} defaultValue={String(dados.ano)} className={campo} />
        </div>
        <button className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Montar relatório</button>
      </form>

      <Secao titulo={`Relatório de ${dados.ano} para a reunião de sócios`}>
        <div className="flex flex-col gap-2 px-4 py-3 text-sm">
          {dados.texto.map((linha) => <p key={linha}>{linha}</p>)}
        </div>
      </Secao>

      <Secao titulo="O ano em números">
        <div className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { rotulo: "Carteira no fim do período", valor: String(t.carteiraNoFim) },
            { rotulo: "Processos que entraram", valor: String(t.entradas) },
            { rotulo: "Processos encerrados", valor: String(t.encerrados) },
            { rotulo: "Pontos entregues", valor: String(t.pontos) },
            { rotulo: "Recebimento", valor: dinheiro(t.receita) },
            { rotulo: "Despesa paga", valor: dinheiro(t.despesa) },
            { rotulo: "Resultado", valor: dinheiro(t.resultado) },
            { rotulo: "Prazos no prazo", valor: t.prazosNoPrazoPct === null ? "Sem base" : `${t.prazosNoPrazoPct}%` },
          ].map((n) => (
            <div key={n.rotulo} className="flex flex-col gap-1 rounded-lg border border-borda bg-fundo p-4">
              <p className="text-xs font-medium text-texto-suave">{n.rotulo}</p>
              <p className="text-xl font-semibold">{n.valor}</p>
            </div>
          ))}
        </div>
      </Secao>

      <Secao titulo="Mês a mês">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-texto-suave">
              <th className="px-4 py-2 font-normal">Mês</th>
              <th className="px-2 py-2 text-right font-normal">Entraram</th>
              <th className="px-2 py-2 text-right font-normal">Encerrados</th>
              <th className="px-2 py-2 text-right font-normal">Recebido</th>
              <th className="px-2 py-2 text-right font-normal">Despesa</th>
              <th className="px-4 py-2 text-right font-normal">Resultado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-borda">
            {dados.meses.map((m) => (
              <tr key={m.mes}>
                <td className="px-4 py-1.5 capitalize">{m.nome}</td>
                <td className="px-2 py-1.5 text-right font-mono">{m.entradas}</td>
                <td className="px-2 py-1.5 text-right font-mono">{m.encerrados}</td>
                <td className="px-2 py-1.5 text-right font-mono">{dinheiro(m.receita)}</td>
                <td className="px-2 py-1.5 text-right font-mono">{dinheiro(m.despesa)}</td>
                <td className={`px-4 py-1.5 text-right font-mono ${m.resultado < 0 ? "text-critico" : ""}`}>{dinheiro(m.resultado)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Secao>

      {dados.porArea.length > 0 && (
        <Secao titulo="Carteira por área do direito">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-texto-suave">
                <th className="px-4 py-2 font-normal">Área</th>
                <th className="px-2 py-2 text-right font-normal">Processos</th>
                <th className="px-4 py-2 text-right font-normal">Participação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borda">
              {dados.porArea.map((a) => (
                <tr key={a.area}>
                  <td className="px-4 py-1.5">{AREAS.includes(a.area) ? area(a.area) : a.area}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{a.processos}</td>
                  <td className="px-4 py-1.5 text-right font-mono">{a.participacaoPct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Secao>
      )}
    </>
  );
}
