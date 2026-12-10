import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Carregando, ErroCarga } from "@/components/estado";
import { LeitorTelaCheia } from "@/components/leitor-tela-cheia";
import { api, ErroApi, type AnotacaoLeitura } from "@/lib/api";
import { tipoDocumento } from "@/lib/formato";

export const metadata: Metadata = { title: "Leitura em tela cheia" };

/**
 * Rota fora de `(principal)` (sem menu lateral) para leitura focada de peça ou documento longo
 * com painel de anotações pessoais (backlog 456).
 */
export default function PaginaLeitura({ params }: PageProps<"/ler/[tipo]/[id]">) {
  return (
    <Suspense fallback={<div className="p-8"><Carregando texto="Abrindo leitura…" /></div>}>
      <Conteudo params={params} />
    </Suspense>
  );
}

async function Conteudo({ params }: { params: PageProps<"/ler/[tipo]/[id]">["params"] }) {
  const { tipo, id } = await params;
  if (tipo !== "documento" && tipo !== "peca") notFound();

  let anotacoes: AnotacaoLeitura[] = [];
  let titulo = "";
  let subtitulo = "";
  let voltarHref = "/";
  let texto: string | null = null;
  let arquivoUrl: string | undefined;
  let ehPdf = false;

  try {
    if (tipo === "documento") {
      const [doc, notas] = await Promise.all([api.fichaDocumento(id), api.anotacoesLeitura("documento", id)]);
      anotacoes = notas;
      titulo = doc.nome_arquivo;
      subtitulo = [tipoDocumento(doc.tipo), doc.numero_cnj ? `Processo ${doc.numero_cnj}` : null, `versão ${doc.versao}`].filter(Boolean).join(" · ");
      voltarHref = `/documento/${doc.id}`;
      arquivoUrl = `/documentos/${doc.id}`;
      ehPdf = doc.mime_type === "application/pdf";
      texto = (doc as { texto?: string | null }).texto ?? doc.descricao ?? null;
    } else {
      const [peca, notas] = await Promise.all([api.peca(id), api.anotacoesLeitura("peca", id)]);
      anotacoes = notas;
      titulo = peca.titulo;
      subtitulo = [peca.numero_cnj ? `Processo ${peca.numero_cnj}` : null, `versão ${peca.versao}`].filter(Boolean).join(" · ");
      voltarHref = `/processos/${peca.processo_id}/pecas/${peca.id}`;
      texto = peca.texto;
    }
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 404) notFound();
    if (erro instanceof ErroApi) return <div className="p-8"><ErroCarga mensagem={erro.message} /></div>;
    throw erro;
  }

  return (
    <LeitorTelaCheia
      tipo={tipo}
      alvoId={id}
      titulo={titulo}
      subtitulo={subtitulo}
      voltarHref={voltarHref}
      arquivoUrl={arquivoUrl}
      ehPdf={ehPdf}
      texto={texto}
      anotacoes={anotacoes}
    />
  );
}
