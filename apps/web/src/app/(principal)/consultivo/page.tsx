import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { alterarDemanda, apagarDemanda, criarDemanda } from "@/app/acoes";
import { Carregando, ErroCarga, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { Bloco } from "../areas/_bloco";
import { campo, rotuloCampo } from "@/lib/estilos";

export const metadata: Metadata = { title: "Consultivo" };

// Consultivo (backlog 391): a demanda que não é processo — parecer, contrato, dúvida — com fila,
// responsável, prazo e entrega. É ela que o prazo combinado com o cliente (390) mede.

const dataBr = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "—");
const horas = (minutos: number) => `${String(Math.round((minutos / 60) * 10) / 10).replace(".", ",")}h`;

const TIPOS = [["parecer", "Parecer"], ["contrato", "Contrato"], ["duvida", "Dúvida"], ["urgente", "Urgente"], ["outro", "Outro"]] as const;
const ESTADOS = [
  ["fila", "Na fila"], ["em_andamento", "Em andamento"], ["aguardando_cliente", "Aguardando o cliente"],
  ["entregue", "Entregue"], ["cancelada", "Cancelada"],
] as const;
const ESTADO_TOM: Record<string, string> = {
  fila: "text-aviso", em_andamento: "text-texto", aguardando_cliente: "text-texto-suave",
  entregue: "text-ok", cancelada: "text-texto-suave",
};

export default function Consultivo({ searchParams }: PageProps<"/consultivo">) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Consultivo</h1>
        <p className="text-sm text-texto-suave">
          O trabalho que não é processo também tem fila, dono e prazo. A primeira resposta é marcada sozinha, na primeira vez que alguém daqui mexe.
        </p>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ searchParams }: { searchParams: PageProps<"/consultivo">["searchParams"] }) {
  const sp = await searchParams;
  const id = typeof sp.id === "string" ? sp.id : undefined;
  if (id) return <Detalhe id={id} />;

  const estado = typeof sp.estado === "string" ? sp.estado : undefined;
  const minhas = sp.minhas === "sim";
  let lista;
  let clientes;
  try {
    [lista, clientes] = await Promise.all([
      api.demandas({ ...(estado ? { estado } : {}), ...(minhas ? { minhas: "sim" } : {}) }),
      api.clientesEmpresa(),
    ]);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Não deu para carregar o consultivo."} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <nav className="flex flex-wrap gap-2">
        <Link href="/consultivo" className={`rounded-md border px-3 py-1.5 text-sm ${!estado && !minhas ? "border-destaque bg-destaque/10 font-medium" : "border-borda bg-superficie hover:bg-fundo"}`}>
          Todas
        </Link>
        {ESTADOS.map(([v, r]) => (
          <Link key={v} href={`/consultivo?estado=${v}`} className={`rounded-md border px-3 py-1.5 text-sm ${estado === v ? "border-destaque bg-destaque/10 font-medium" : "border-borda bg-superficie hover:bg-fundo"}`}>
            {r}
          </Link>
        ))}
        <Link href="/consultivo?minhas=sim" className={`rounded-md border px-3 py-1.5 text-sm ${minhas ? "border-destaque bg-destaque/10 font-medium" : "border-borda bg-superficie hover:bg-fundo"}`}>
          Minhas
        </Link>
      </nav>

      <Bloco titulo="A fila" descricao="Ordenada pelo que está na fila primeiro, depois pelo prazo.">
        {lista.length === 0
          ? <Vazio texto="Nenhuma demanda nesta vista." />
          : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-sm">
                <thead>
                  <tr className="border-b border-borda text-left text-xs uppercase tracking-wide text-texto-suave">
                    <th className="py-2 pr-3 font-medium">Demanda</th>
                    <th className="py-2 pr-3 font-medium">Cliente</th>
                    <th className="py-2 pr-3 font-medium">Responsável</th>
                    <th className="py-2 pr-3 font-medium">Prazo</th>
                    <th className="py-2 pr-3 font-medium">Horas</th>
                    <th className="py-2 font-medium">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {lista.map((d) => (
                    <tr key={d.id} className="border-b border-borda/50">
                      <td className="py-2 pr-3">
                        <Link href={`/consultivo?id=${d.id}`} className="underline">{d.titulo}</Link>
                        <div className="text-xs text-texto-suave">
                          {d.tipo}
                          {d.solicitante ? ` · pedido por ${d.solicitante}` : ""}
                          {d.primeira_resposta_em ? "" : " · sem primeira resposta"}
                        </div>
                      </td>
                      <td className="py-2 pr-3">{d.pessoa}</td>
                      <td className="py-2 pr-3">{d.responsavel ?? <span className="text-aviso">sem dono</span>}</td>
                      <td className="py-2 pr-3">{dataBr(d.prazo)}</td>
                      <td className="py-2 pr-3">{horas(d.minutos)}</td>
                      <td className={`py-2 ${ESTADO_TOM[d.estado] ?? ""}`}>{ESTADOS.find(([v]) => v === d.estado)?.[1] ?? d.estado}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Bloco>

      <Bloco titulo="Nova demanda" descricao="Se o cliente tem prazo combinado para este tipo, o sistema já diz quando a resposta vence.">
        <FormAcao acao={criarDemanda} rotulo="Pôr na fila" limparAoSalvar>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="pessoaId" className={rotuloCampo}>Cliente *</label>
              <select id="pessoaId" name="pessoaId" className={campo} required defaultValue="">
                <option value="" disabled>escolha</option>
                {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="tipo" className={rotuloCampo}>Tipo *</label>
              <select id="tipo" name="tipo" className={campo} defaultValue="duvida">
                {TIPOS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="titulo" className={rotuloCampo}>Título *</label>
              <input id="titulo" name="titulo" className={campo} required maxLength={200} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="descricao" className={rotuloCampo}>O que o cliente pediu</label>
              <textarea id="descricao" name="descricao" rows={3} maxLength={10_000} className={campo} />
            </div>
            <div>
              <label htmlFor="solicitante" className={rotuloCampo}>Quem pediu, do lado do cliente</label>
              <input id="solicitante" name="solicitante" className={campo} maxLength={160} />
            </div>
            <div>
              <label htmlFor="prazo" className={rotuloCampo}>Prazo</label>
              <input id="prazo" name="prazo" type="date" className={campo} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="responsavelId" className={rotuloCampo}>Responsável (opcional)</label>
              <input id="responsavelId" name="responsavelId" className={campo} placeholder="identificador da pessoa" />
            </div>
          </div>
        </FormAcao>
      </Bloco>
    </div>
  );
}

async function Detalhe({ id }: { id: string }) {
  let d;
  try {
    d = await api.demanda(id);
  } catch (erro) {
    return <ErroCarga mensagem={erro instanceof ErroApi ? erro.message : "Demanda não encontrada."} />;
  }
  const dem = d.demanda as Record<string, unknown> & { titulo: string; estado: string };
  return (
    <div className="flex flex-col gap-4">
      <Link href="/consultivo" className="text-sm underline">Voltar ao consultivo</Link>

      <Bloco titulo={dem.titulo} descricao={`${String(dem.tipo)} · ${String(dem.pessoa)} · ${ESTADOS.find(([v]) => v === dem.estado)?.[1] ?? dem.estado}`}>
        {dem.descricao ? <p className="text-sm whitespace-pre-wrap">{String(dem.descricao)}</p> : null}
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-texto-suave">Primeira resposta</dt>
            <dd>{dem.primeira_resposta_em ? new Date(String(dem.primeira_resposta_em)).toLocaleString("pt-BR") : "ainda não"}</dd>
          </div>
          <div>
            <dt className="text-xs text-texto-suave">Entrega</dt>
            <dd>{dem.entregue_em ? new Date(String(dem.entregue_em)).toLocaleString("pt-BR") : "ainda não"}</dd>
          </div>
          <div>
            <dt className="text-xs text-texto-suave">Prazo</dt>
            <dd>{dataBr(dem.prazo as string | null)}</dd>
          </div>
        </dl>
        {dem.entrega ? (
          <div className="mt-3">
            <div className="text-xs font-medium uppercase tracking-wide text-texto-suave">A entrega</div>
            <p className="text-sm whitespace-pre-wrap">{String(dem.entrega)}</p>
          </div>
        ) : null}
      </Bloco>

      <Bloco titulo="Andar com a demanda" descricao="Mexer aqui já marca a primeira resposta, se ela ainda não tinha sido marcada.">
        <FormAcao acao={alterarDemanda} rotulo="Guardar">
          <input type="hidden" name="id" value={id} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="estado" className={rotuloCampo}>Estado</label>
              <select id="estado" name="estado" className={campo} defaultValue={String(dem.estado)}>
                {ESTADOS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="prazoDem" className={rotuloCampo}>Prazo</label>
              <input id="prazoDem" name="prazo" type="date" className={campo} defaultValue={String(dem.prazo ?? "").slice(0, 10)} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="entrega" className={rotuloCampo}>A entrega (o parecer, a resposta, o contrato)</label>
              <textarea id="entrega" name="entrega" rows={5} maxLength={20_000} className={campo} defaultValue={String(dem.entrega ?? "")} />
            </div>
          </div>
        </FormAcao>
      </Bloco>

      <Bloco titulo="Horas na demanda" descricao="A hora que a diretriz do cliente tirou da fatura aparece com o motivo.">
        {d.horas.length === 0
          ? <Vazio texto="Nenhuma hora apontada nesta demanda." />
          : (
            <ul className="flex flex-col gap-1 text-sm">
              {d.horas.map((h) => (
                <li key={h.id} className="border-b border-borda/50 py-1">
                  {dataBr(h.data)} · {horas(h.minutos)} · {h.quem}
                  {h.descricao ? ` — ${h.descricao}` : ""}
                  {!h.faturavel && (
                    <div className="text-xs text-aviso">
                      não faturável{h.diretriz_motivo ? `: ${h.diretriz_motivo}` : ""}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
      </Bloco>

      {d.parceiros.length > 0 && (
        <Bloco titulo="Parceiros nesta demanda">
          <ul className="flex flex-col gap-1 text-sm">
            {d.parceiros.map((p) => (
              <li key={p.id}>{p.nome} <span className="text-xs text-texto-suave">· {p.papel}{p.o_que_faz ? ` · ${p.o_que_faz}` : ""}</span></li>
            ))}
          </ul>
        </Bloco>
      )}

      {dem.estado === "fila" && (
        <Bloco titulo="Apagar" descricao="Demanda com hora apontada não é apagada: ela é cancelada, para o histórico continuar fazendo sentido.">
          <FormAcao acao={apagarDemanda} rotulo="Apagar demanda" variante="perigo" className="flex items-center gap-2">
            <input type="hidden" name="id" value={id} />
          </FormAcao>
        </Bloco>
      )}
    </div>
  );
}
