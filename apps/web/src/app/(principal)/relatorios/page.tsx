import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { campo, rotuloCampo } from "@/lib/estilos";
import { RelatoriosSalvos } from "./salvos";
import { api, ErroApi, type ClienteResumo, type Eu, type LinhaExito, type Painel, type Exito, type Usuario } from "@/lib/api";
import { area, dataBr, dinheiro, papelCurto } from "@/lib/formato";

export const metadata: Metadata = { title: "Relatórios" };

const RISCO: Record<string, string> = { provavel: "Provável", possivel: "Possível", remoto: "Remoto", nao_avaliado: "Não avaliado" };
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

export default function Relatorios({ searchParams }: PageProps<"/relatorios">) {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <h1 className="text-2xl font-semibold tracking-tight">Relatórios</h1>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/relatorios">["searchParams"] }) {
  const q = await searchParams;
  let eu: Eu, clientes: ClienteResumo[], usuarios: Usuario[];
  try {
    [eu, clientes, usuarios] = await Promise.all([api.eu(), api.clientes(), api.usuarios()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const gestao = eu.permissoes.includes("relatorios");
  return (
    <>
      <ProcessosPorCliente clientes={clientes} usuarios={usuarios} />
      <RelatoriosSalvos clientes={clientes} usuarios={usuarios} />
      {gestao ? (
        <>
          <p className="flex flex-wrap gap-4 text-sm">
            <Link href="/relatorios/indicadores" className="text-destaque underline">Indicadores por área, tempo por fase e jurimetria</Link>
          </p>
          <PainelGestao de={um(q.de)} ate={um(q.ate)} />
          <IndicadoresExito de={um(q.exitoDe)} ate={um(q.exitoAte)} />
        </>
      ) : (
        <p className="text-sm text-texto-suave">O painel da gestão e os indicadores de êxito aparecem para quem tem a permissão de relatórios.</p>
      )}
    </>
  );
}

/** Relatório de processos por cliente (backlog 96): imprimir em PDF ou baixar em Excel. */
function ProcessosPorCliente({ clientes, usuarios }: { clientes: ClienteResumo[]; usuarios: Usuario[] }) {
  return (
    <Secao titulo="Processos por cliente">
      <div className="px-4 py-3">
        <p className="mb-3 text-sm text-texto-suave">
          Lista dos processos com parte contrária, vara, fase, último andamento e próximo prazo. Para enviar ao cliente, imprima em PDF;
          para trabalhar os números, baixe a planilha. Processos sigilosos só entram para quem tem acesso a eles.
        </p>
        <form className="grid gap-3 sm:grid-cols-4" action="/imprimir/processos" target="_blank">
          <div className="sm:col-span-2">
            <label className={rotuloCampo} htmlFor="r-cliente">Cliente</label>
            <select id="r-cliente" name="clienteId" className={campo}>
              <option value="">Todos os clientes (agrupados)</option>
              {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="r-status">Situação</label>
            <select id="r-status" name="status" defaultValue="em_andamento" className={campo}>
              <option value="em_andamento">Em andamento</option>
              <option value="arquivado">Encerrados</option>
              <option value="">Todos</option>
            </select>
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="r-resp">Responsável</label>
            <select id="r-resp" name="responsavelId" className={campo}>
              <option value="">Todos</option>
              {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
            </select>
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="r-de">Movimento de</label>
            <input id="r-de" name="de" type="date" className={campo} />
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="r-ate">até</label>
            <input id="r-ate" name="ate" type="date" className={campo} />
          </div>
          <p className="text-xs text-texto-suave sm:col-span-2 sm:self-end">O período conta processos novos e encerrados no resumo da carteira. Os processos só acompanhados não entram.</p>
          <div className="flex flex-wrap gap-2 sm:col-span-4">
            <button className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Abrir para imprimir / PDF</button>
            <button formAction="/planilhas/processos" formTarget="_self" className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">
              Baixar planilha do Excel
            </button>
          </div>
        </form>
      </div>
    </Secao>
  );
}

/** Painel do sócio (backlog 95). */
async function PainelGestao({ de, ate }: { de?: string; ate?: string }) {
  let p: Painel;
  try {
    p = await api.painel(de, ate);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const t = p.pessoas.reduce((s, x) => ({ cumpridos: s.cumpridos + x.cumpridos, noPrazo: s.noPrazo + x.no_prazo, vencidos: s.vencidos + x.vencidos, tarefas: s.tarefas + x.tarefas_concluidas }),
    { cumpridos: 0, noPrazo: 0, vencidos: 0, tarefas: 0 });
  const ativos = p.areas.reduce((s, a) => s + a.ativos, 0);
  const novos = p.areas.reduce((s, a) => s + a.novos, 0);
  const encerrados = p.areas.reduce((s, a) => s + a.encerrados, 0);
  const valorTotal = p.areas.reduce((s, a) => s + Math.round(Number(a.valor_causa) * 100), 0) / 100;
  const pessoas = p.pessoas.filter((x) => x.cumpridos || x.abertos || x.processos || x.tarefas_concluidas || x.tarefas_atrasadas);

  return (
    <>
      <form className="flex flex-wrap items-end gap-3 rounded-lg border border-borda bg-superficie p-4">
        <div>
          <label className={rotuloCampo} htmlFor="p-de">De</label>
          <input id="p-de" name="de" type="date" defaultValue={p.de} className={campo} />
        </div>
        <div>
          <label className={rotuloCampo} htmlFor="p-ate">Até</label>
          <input id="p-ate" name="ate" type="date" defaultValue={p.ate} className={campo} />
        </div>
        <button className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Atualizar painel</button>
        <Link href="/relatorios" className="px-2 py-2 text-sm text-destaque hover:underline">Este mês</Link>
      </form>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Numero titulo="Prazos cumpridos no prazo" valor={pct(t.noPrazo, t.cumpridos)} detalhe={`${t.noPrazo} de ${t.cumpridos} baixados no período`} />
        <Numero titulo="Prazos vencidos sem baixa" valor={String(t.vencidos)} detalhe="hoje, na carteira toda" alerta={t.vencidos > 0} />
        <Numero titulo="Processos em andamento" valor={String(ativos)} detalhe={`${novos} novo(s) e ${encerrados} encerrado(s) no período`} />
        <Numero titulo="Tarefas concluídas" valor={String(t.tarefas)} detalhe={`${p.intimacoes} intimação(ões) recebida(s) no período`} />
      </div>

      <Secao titulo={`Produtividade por pessoa · ${dataBr(p.de)} a ${dataBr(p.ate)}`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-borda text-left text-xs text-texto-suave">
                <th className="px-4 py-2 font-normal">Pessoa</th>
                <th className="px-2 py-2 text-right font-normal">Prazos baixados</th>
                <th className="px-2 py-2 text-right font-normal">No prazo</th>
                <th className="px-2 py-2 text-right font-normal">Em aberto</th>
                <th className="px-2 py-2 text-right font-normal">Vencidos</th>
                <th className="px-2 py-2 text-right font-normal">Tarefas feitas</th>
                <th className="px-2 py-2 text-right font-normal">Tarefas atrasadas</th>
                <th className="px-4 py-2 text-right font-normal">Processos</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borda">
              {pessoas.map((x) => (
                <tr key={x.id}>
                  <td className="px-4 py-2">{x.nome} <span className="text-xs text-texto-suave">· {papelCurto(x.papel)}</span></td>
                  <td className="px-2 py-2 text-right font-mono">{x.cumpridos}</td>
                  <td className="px-2 py-2 text-right font-mono">{pct(x.no_prazo, x.cumpridos)}</td>
                  <td className="px-2 py-2 text-right font-mono">{x.abertos}</td>
                  <td className={`px-2 py-2 text-right font-mono ${x.vencidos ? "font-semibold text-critico" : ""}`}>{x.vencidos}</td>
                  <td className="px-2 py-2 text-right font-mono">{x.tarefas_concluidas}</td>
                  <td className={`px-2 py-2 text-right font-mono ${x.tarefas_atrasadas ? "text-atencao" : ""}`}>{x.tarefas_atrasadas}</td>
                  <td className="px-4 py-2 text-right font-mono">{x.processos}</td>
                </tr>
              ))}
              {pessoas.length === 0 && <tr><td colSpan={8} className="px-4 py-4 text-texto-suave">Nada no período.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="border-t border-borda px-4 py-2 text-xs text-texto-suave">
          &quot;No prazo&quot;: baixa registrada até o dia do vencimento. Prazos e tarefas contam para o responsável de cada um.
        </p>
      </Secao>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Secao titulo="Carteira por área">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-borda text-left text-xs text-texto-suave">
                <th className="px-4 py-2 font-normal">Área</th>
                <th className="px-2 py-2 text-right font-normal">Em andamento</th>
                <th className="px-2 py-2 text-right font-normal">%</th>
                <th className="px-4 py-2 text-right font-normal">Valor das causas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borda">
              {p.areas.filter((a) => a.ativos).map((a) => (
                <tr key={a.area}>
                  <td className="px-4 py-2">{a.area === "sem_area" ? "Sem área" : area(a.area)}</td>
                  <td className="px-2 py-2 text-right font-mono">{a.ativos}</td>
                  <td className="px-2 py-2 text-right font-mono">{pct(a.ativos, ativos)}</td>
                  <td className="px-4 py-2 text-right font-mono">{dinheiro(a.valor_causa)}</td>
                </tr>
              ))}
              <tr className="font-medium">
                <td className="px-4 py-2">Total</td><td className="px-2 py-2 text-right font-mono">{ativos}</td><td />
                <td className="px-4 py-2 text-right font-mono">{dinheiro(valorTotal)}</td>
              </tr>
            </tbody>
          </table>
        </Secao>
        <Secao titulo="Risco da carteira">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-borda text-left text-xs text-texto-suave">
                <th className="px-4 py-2 font-normal">Risco de perda</th>
                <th className="px-2 py-2 text-right font-normal">Processos</th>
                <th className="px-4 py-2 text-right font-normal">Provisionado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borda">
              {p.risco.map((r) => (
                <tr key={r.risco}>
                  <td className="px-4 py-2">{RISCO[r.risco] ?? r.risco}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.processos}</td>
                  <td className="px-4 py-2 text-right font-mono">{r.risco === "nao_avaliado" ? "—" : dinheiro(r.provisionado)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Secao>
      </div>
    </>
  );
}

function Numero({ titulo, valor, detalhe, alerta }: { titulo: string; valor: string; detalhe: string; alerta?: boolean }) {
  return (
    <div className="rounded-lg border border-borda bg-superficie px-4 py-3">
      <p className="text-xs text-texto-suave">{titulo}</p>
      <p className={`mt-1 text-2xl font-semibold ${alerta ? "text-critico" : ""}`}>{valor}</p>
      <p className="mt-0.5 text-xs text-texto-suave">{detalhe}</p>
    </div>
  );
}

/** Êxito por área, vara e juiz (backlog 98). */
async function IndicadoresExito({ de, ate }: { de?: string; ate?: string }) {
  let e: Exito;
  try {
    e = await api.exito(de, ate);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const vazio = e.area.length === 0;
  return (
    <Secao titulo="Indicadores de êxito">
      <div className="px-4 py-3">
        <p className="mb-3 text-sm text-texto-suave">
          Processos encerrados com resultado, do ponto de vista do cliente: quem pediu ganha com a procedência; quem foi processado, com a improcedência.
          Taxa de êxito = (favoráveis + metade dos parciais) ÷ julgados. Acordos e extinções aparecem à parte. Informe vara e juiz na ficha do processo.
        </p>
        <form className="mb-3 flex flex-wrap items-end gap-3">
          <div>
            <label className={rotuloCampo} htmlFor="e-de">Encerrados de</label>
            <input id="e-de" name="exitoDe" type="date" defaultValue={e.de ?? ""} className={campo} />
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="e-ate">até</label>
            <input id="e-ate" name="exitoAte" type="date" defaultValue={e.ate ?? ""} className={campo} />
          </div>
          <button className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Filtrar</button>
        </form>
        {vazio ? (
          <p className="text-sm text-texto-suave">Nenhum processo encerrado com resultado no período. Ao encerrar um processo, informe o resultado.</p>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <TabelaExito titulo="Por área" linhas={e.area} nome={(n) => (n === "sem_area" ? "Sem área" : area(n))} />
            <TabelaExito titulo="Por tipo de ação" linhas={e.tipo ?? []} />
            <TabelaExito titulo="Por vara" linhas={e.vara} />
            <TabelaExito titulo="Por juiz" linhas={e.juiz} />
          </div>
        )}
      </div>
    </Secao>
  );
}

function TabelaExito({ titulo, linhas, nome = (n) => n }: { titulo: string; linhas: LinhaExito[]; nome?: (n: string) => string }) {
  return (
    <div>
      <h3 className="mb-1 text-sm font-medium">{titulo}</h3>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-borda text-left text-xs text-texto-suave">
            <th className="py-1 pr-2 font-normal">&nbsp;</th>
            <th className="px-1 py-1 text-right font-normal" title="favoráveis / parciais / desfavoráveis">F/P/D</th>
            <th className="px-1 py-1 text-right font-normal" title="acordos e outros">Ac.</th>
            <th className="py-1 pl-1 text-right font-normal">Êxito</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-borda">
          {linhas.map((l) => (
            <tr key={l.nome}>
              <td className="max-w-[12rem] truncate py-1.5 pr-2" title={nome(l.nome)}>{nome(l.nome)}</td>
              <td className="px-1 py-1.5 text-right font-mono text-xs">{l.favoravel}/{l.parcial}/{l.desfavoravel}</td>
              <td className="px-1 py-1.5 text-right font-mono text-xs">{l.acordo + l.outros}</td>
              <td className={`py-1.5 pl-1 text-right font-mono ${l.taxa === null ? "text-texto-suave" : l.taxa >= 60 ? "text-ok" : l.taxa < 40 ? "text-critico" : ""}`}>
                {l.taxa === null ? "—" : `${l.taxa}%`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
