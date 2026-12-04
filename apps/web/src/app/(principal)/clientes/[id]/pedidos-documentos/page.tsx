import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { cancelarPedidoDocumentos, criarPedidoDocumentos, itemPedidoRecebido } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal } from "@/lib/formato";

export const metadata: Metadata = { title: "Pedir documentos ao cliente" };

const STATUS: Record<string, string> = { aberto: "aberto", concluido: "completo", cancelado: "cancelado" };

export default function PedidosPagina({ params, searchParams }: PageProps<"/clientes/[id]/pedidos-documentos">) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** Pedido de documentos ao cliente pelo portal (backlog 250): o cliente envia item por item. */
async function Conteudo({ params, searchParams }: { params: PageProps<"/clientes/[id]/pedidos-documentos">["params"]; searchParams: PageProps<"/clientes/[id]/pedidos-documentos">["searchParams"] }) {
  const { id } = await params;
  const sp = await searchParams;
  let c, pedidos, listas;
  try {
    [c, pedidos, listas] = await Promise.all([api.cliente(id), api.pedidosDocumentos(id), api.listasDePedido()]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const pronta = typeof sp.lista === "string" ? listas[sp.lista] : undefined;
  return (
    <>
      <div>
        <Link href={`/clientes/${id}`} className="text-sm text-destaque hover:underline">← {c.nome}</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Pedir documentos</h1>
        <p className="text-sm text-texto-suave">O cliente vê a lista no portal e envia cada documento no lugar certo. Quando chega o último, você recebe um alerta.</p>
      </div>
      <Secao titulo="Novo pedido">
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          <p className="flex flex-wrap gap-2 text-xs">
            Começar de uma lista pronta:
            {Object.entries(listas).map(([k, l]) => <Link key={k} href={`/clientes/${id}/pedidos-documentos?lista=${k}`} className="text-destaque underline">{l.titulo}</Link>)}
          </p>
          <FormAcao key={pronta?.titulo ?? "vazio"} acao={criarPedidoDocumentos} rotulo="Pedir ao cliente" limparAoSalvar className="grid gap-3 sm:grid-cols-3">
            <input type="hidden" name="pessoaId" value={id} />
            <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="ped-titulo">Título</label><input id="ped-titulo" name="titulo" required minLength={3} maxLength={200} defaultValue={pronta?.titulo} className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="ped-prazo">Até quando</label><input id="ped-prazo" name="prazo" type="date" className={campo} /></div>
            <div className="sm:col-span-3"><label className={rotuloCampo} htmlFor="ped-itens">Documentos (um por linha)</label><textarea id="ped-itens" name="itens" required rows={6} defaultValue={pronta?.itens.join("\n")} className={campo} /></div>
            {c.processos.length > 0 && (
              <div className="sm:col-span-3">
                <label className={rotuloCampo} htmlFor="ped-proc">Processo (opcional)</label>
                <select id="ped-proc" name="processoId" defaultValue="" className={campo}>
                  <option value="">Nenhum</option>{c.processos.map((p) => <option key={p.id} value={p.id}>{p.numero_cnj}</option>)}
                </select>
              </div>
            )}
          </FormAcao>
        </div>
      </Secao>
      <Secao titulo="Pedidos" contagem={pedidos.length}>
        {pedidos.length === 0 ? <Vazio texto="Nenhum pedido feito a este cliente." /> : (
          <ul className="divide-y divide-borda text-sm">
            {pedidos.map((p) => {
              const recebidos = p.itens.filter((i) => i.recebidoEm).length;
              return (
                <li key={p.id} className="flex flex-col gap-2 px-4 py-3">
                  <p><span className="font-medium">{p.titulo}</span> <span className="text-xs text-texto-suave">· {STATUS[p.status]} · {recebidos} de {p.itens.length} recebido(s){p.prazo ? ` · até ${dataBr(p.prazo)}` : ""} · {p.criado_por}, {dataBr(dataLocal(p.criado_em))}{p.numero_cnj ? ` · ${p.numero_cnj}` : ""}</span></p>
                  <ul className="flex flex-col gap-1 pl-2">
                    {p.itens.map((i) => (
                      <li key={i.id} className="flex flex-wrap items-center gap-2">
                        <span aria-hidden>{i.recebidoEm ? "✓" : "○"}</span> {i.descricao}
                        {i.documentoId && <Link href={`/documento/${i.documentoId}`} className="text-xs text-destaque underline">ver</Link>}
                        {!i.recebidoEm && p.status === "aberto" && (
                          <FormAcao acao={itemPedidoRecebido} rotulo="Recebi por outro meio" variante="secundario" className="flex items-center gap-2 text-xs">
                            <input type="hidden" name="itemId" value={i.id} />
                          </FormAcao>
                        )}
                      </li>
                    ))}
                  </ul>
                  {p.status === "aberto" && (
                    <FormAcao acao={cancelarPedidoDocumentos} rotulo="Cancelar pedido" variante="perigo" className="flex items-center gap-2 text-xs">
                      <input type="hidden" name="id" value={p.id} />
                    </FormAcao>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Secao>
    </>
  );
}
