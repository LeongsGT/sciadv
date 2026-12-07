import type { Metadata } from "next";
import QRCode from "qrcode";
import { Suspense } from "react";
import { BotaoImprimir } from "@/components/imprimir";
import { ErroApi } from "@/lib/api";
import { api, type EtiquetaPasta } from "@/lib/api";

export const metadata: Metadata = { title: "Etiqueta da pasta" };

/**
 * Etiqueta da pasta física (backlog 422), para colar na lombada. Fica fora do menu, como as telas
 * de impressão: quem abre esta página vai imprimir, não navegar.
 *
 * Saem três etiquetas iguais na folha: a lombada, a capa e a caixa do arquivo morto recebem a
 * mesma pasta, e recortar três de uma vez é o que se faz na prática.
 */
export default function PaginaEtiqueta({ params }: PageProps<"/etiqueta/[id]">) {
  return (
    <div className="min-h-screen bg-white px-6 py-10 text-[#1b1b1a] print:p-0">
      <Suspense fallback={<p className="text-center text-sm">Preparando a etiqueta…</p>}>
        <Etiqueta params={params} />
      </Suspense>
    </div>
  );
}

/**
 * O QR Code carrega **só o código da pasta** ("PF-K7M2Q"), não um endereço com token de acesso.
 * A etiqueta fica colada numa lombada à vista de qualquer pessoa que entre na sala — cliente,
 * visita, prestador —, e um link com token na etiqueta seria uma chave do sistema pendurada na
 * estante, que não se pode trocar sem reimprimir o arquivo todo. Com o código, quem bipa procura a
 * pasta na busca do SciAdv, entrando com a própria senha; e quem não é do escritório lê um código
 * que, sozinho, não abre nada.
 */
const qr = (codigo: string) =>
  QRCode.toString(codigo, { type: "svg", margin: 0, width: 150, color: { dark: "#000000", light: "#ffffff" } });

async function Etiqueta({ params }: { params: PageProps<"/etiqueta/[id]">["params"] }) {
  const { id } = await params;
  let dados: EtiquetaPasta;
  try {
    dados = await api.etiquetaPasta(id);
  } catch (erro) {
    if (erro instanceof ErroApi) return <p className="text-center text-sm text-[#c62828]">{erro.message}</p>;
    throw erro;
  }
  const svg = await qr(dados.codigo);

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 flex items-center justify-between gap-4 print:hidden">
        <p className="text-sm text-[#555]">
          Três etiquetas iguais: lombada, capa e caixa. O QR Code leva o código da pasta — quem bipa procura a
          pasta no SciAdv com a própria senha.
        </p>
        <BotaoImprimir />
      </div>
      <div className="flex flex-col gap-4 print:gap-2">
        {[0, 1, 2].map((n) => <UmaEtiqueta key={n} dados={dados} svg={svg} />)}
      </div>
    </div>
  );
}

function UmaEtiqueta({ dados, svg }: { dados: EtiquetaPasta; svg: string }) {
  return (
    <article className="flex break-inside-avoid items-center gap-5 rounded-lg border-2 border-[#1b1b1a] p-5 print:rounded-none">
      <div className="shrink-0" role="img" aria-label={`QR Code da pasta ${dados.codigo}`} dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="min-w-0 flex-1">
        {/* O código vem grande: é ele que se lê de longe, na estante, sem tirar a pasta do lugar. */}
        <p className="font-mono text-5xl font-bold leading-none tracking-wider">{dados.codigo}</p>
        <p className="mt-2 truncate text-2xl font-semibold">{dados.titulo}</p>
        {dados.detalhe && <p className="truncate text-lg">{dados.detalhe}</p>}
        <p className="mt-2 text-lg">
          {dados.ondeFica ?? "sem lugar definido"}
          {dados.volumes > 1 && <> · <strong>{dados.volumes} volumes</strong></>}
        </p>
        <p className="mt-1 text-sm text-[#555]">{dados.escritorio}</p>
      </div>
    </article>
  );
}
