import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Apresentacao, type Slide } from "@/components/apresentacao";
import { api, type Apresentacao as Dados, ErroApi } from "@/lib/api";
import { area, dataBr, dinheiro } from "@/lib/formato";

// Modo apresentação (backlog 197): os números do escritório em tela cheia, para a reunião de sócios.
export const metadata: Metadata = { title: "Reunião de sócios" };

export default function PaginaApresentacao() {
  return (
    <Suspense fallback={<main className="flex min-h-screen items-center justify-center bg-fundo text-texto-suave">Preparando…</main>}>
      <Conteudo />
    </Suspense>
  );
}

async function Conteudo() {
  let d: Dados;
  try {
    d = await api.apresentacao();
  } catch (erro) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-fundo text-texto">
        <p>{erro instanceof ErroApi ? erro.message : "Não foi possível montar a apresentação."}</p>
        <Link href="/" className="text-destaque hover:underline">Voltar</Link>
      </main>
    );
  }
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
  const slides: Slide[] = [
    {
      titulo: "Carteira",
      itens: [
        { rotulo: "Processos ativos", valor: String(d.processos.ativos) },
        { rotulo: "Novos no mês", valor: String(d.processos.novos), tom: "ok" },
        { rotulo: "Encerrados no mês", valor: String(d.processos.encerrados) },
        { rotulo: "Leads em aberto", valor: String(d.leads.abertos), detalhe: `${d.leads.fechados_mes} fechado(s) no mês` },
      ],
      barras: d.porArea.slice(0, 6).map((a) => ({ rotulo: a.area === "sem_area" ? "Sem área" : area(a.area), valor: a.n })),
    },
    {
      titulo: "Prazos",
      itens: [
        { rotulo: "Vencem em 7 dias", valor: String(d.prazos.semana), tom: d.prazos.semana ? "atencao" : undefined },
        { rotulo: "Vencidos em aberto", valor: String(d.prazos.vencidos), tom: d.prazos.vencidos ? "critico" : "ok" },
        { rotulo: "Cumpridos no mês", valor: String(d.prazos.cumpridos_mes) },
        { rotulo: "Cumpridos no prazo", valor: pct(d.prazos.no_prazo_mes, d.prazos.cumpridos_mes), tom: "ok" },
      ],
    },
    ...(d.financeiro ? [{
      titulo: "Financeiro do mês",
      itens: [
        { rotulo: "Recebido", valor: dinheiro(d.financeiro.recebido_mes), tom: "ok" as const },
        { rotulo: "Despesas pagas", valor: dinheiro(d.financeiro.despesas_mes) },
        { rotulo: "A receber", valor: dinheiro(d.financeiro.a_receber) },
        { rotulo: "Em atraso", valor: dinheiro(d.financeiro.vencido), tom: Number(d.financeiro.vencido) ? "critico" as const : undefined },
      ],
    }] : []),
    {
      titulo: "Metas e clientes",
      itens: [
        ...(d.meta ? [{ rotulo: "Meta do ano", valor: pct(Number(d.meta.realizado), Number(d.meta.valor)), detalhe: `${dinheiro(d.meta.realizado)} de ${dinheiro(d.meta.valor)}` }] : []),
        { rotulo: "NPS (6 meses)", valor: d.nps.nps === null ? "—" : String(d.nps.nps), detalhe: `${d.nps.total} resposta(s)`, tom: d.nps.nps !== null && d.nps.nps < 0 ? "critico" : undefined },
        { rotulo: "Horas lançadas no mês", valor: `${d.horas}h` },
      ],
    },
  ];
  return <Apresentacao escritorio={d.escritorio} data={dataBr(d.hoje)} slides={slides} />;
}
