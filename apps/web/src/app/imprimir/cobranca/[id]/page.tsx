import type { Metadata } from "next";
import QRCode from "qrcode";
import { Suspense } from "react";
import { BotaoCopiar, BotaoImprimir } from "@/components/imprimir";
import { api, ErroApi } from "@/lib/api";
import { dataBr, dinheiro, documentoBr } from "@/lib/formato";

export const metadata: Metadata = { title: "Cobrança" };

/** Cobrança para enviar ao cliente (backlog 87): boleto e PIX do Asaas, ou PIX com a chave do escritório. */
export default function PaginaCobranca({ params, searchParams }: PageProps<"/imprimir/cobranca/[id]">) {
  return (
    <div className="min-h-screen bg-white px-6 py-10 text-[#1b1b1a] print:p-0">
      <Suspense fallback={<p className="text-center text-sm">Preparando a cobrança…</p>}>
        <Cobranca params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const qr = (texto: string) => QRCode.toString(texto, { type: "svg", margin: 1, width: 208, color: { dark: "#000000", light: "#ffffff" } });

function BlocoPix({ codigo, svg }: { codigo: string; svg: string }) {
  return (
    <section className="mt-8 flex flex-col items-center gap-3 border-t border-[#d8d8d4] pt-6 sm:flex-row sm:items-start">
      <div className="shrink-0" aria-label="QR Code do PIX" dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="min-w-0">
        <p className="font-semibold">Pague com PIX</p>
        <p className="mt-1 text-sm text-[#555]">Abra o app do seu banco, escolha PIX › Ler QR Code, ou use o código &quot;copia e cola&quot;:</p>
        <p className="mt-2 break-all rounded bg-[#f4f4f2] p-2 font-mono text-xs">{codigo}</p>
        <div className="mt-2"><BotaoCopiar texto={codigo} rotulo="Copiar código PIX" /></div>
      </div>
    </section>
  );
}

async function Cobranca({ params, searchParams }: {
  params: PageProps<"/imprimir/cobranca/[id]">["params"]; searchParams: PageProps<"/imprimir/cobranca/[id]">["searchParams"];
}) {
  const { id } = await params;
  const sp = await searchParams;
  let dados;
  let pixProprio: string | null = null;
  try {
    dados = await api.paginaCobranca(id);
    if (sp.pix === "1" || !dados.cobranca) pixProprio = (await api.pix(id)).copiaECola;
  } catch (erro) {
    if (erro instanceof ErroApi) return <p className="text-center text-sm text-[#c62828]">{erro.message}</p>;
    throw erro;
  }
  const cb = sp.pix === "1" ? null : dados.cobranca;
  const codigoPix = cb?.pix_copia_cola ?? pixProprio;
  const svg = codigoPix ? await qr(codigoPix) : null;

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-6 flex justify-end"><BotaoImprimir /></div>
      <article className="rounded-lg border border-[#d8d8d4] p-10 print:border-0 print:p-0">
        <header className="flex items-start justify-between gap-6 border-b border-[#d8d8d4] pb-5">
          <div>
            <p className="text-lg font-semibold">{dados.escritorio}</p>
            {dados.escritorio_cnpj && <p className="text-sm text-[#555]">CNPJ {documentoBr(dados.escritorio_cnpj)}</p>}
          </div>
          <div className="text-right">
            <p className="text-2xl font-bold tracking-wide">COBRANÇA</p>
            <p className="font-mono text-lg">{dinheiro(cb?.valor ?? dados.valor)}</p>
            <p className="text-sm text-[#555]">vence em {dataBr(cb?.vencimento ?? dados.vencimento)}</p>
          </div>
        </header>
        <p className="mt-6 text-[15px] leading-7">
          {dados.cliente && <>Para <strong>{dados.cliente}</strong>{dados.cliente_documento && <> ({documentoBr(dados.cliente_documento)})</>}. </>}
          Referente a <strong>{dados.descricao}</strong>
          {dados.numero_cnj && <>, processo nº <span className="font-mono">{dados.numero_cnj}</span></>}.
        </p>
        {dados.pago_em && <p className="mt-4 font-semibold text-[#2e7d32]">Pago em {dataBr(dados.pago_em)}. Obrigado!</p>}

        {cb?.linha_digitavel && (
          <section className="mt-8 border-t border-[#d8d8d4] pt-6">
            <p className="font-semibold">Pague com boleto</p>
            <p className="mt-2 break-all font-mono text-sm">{cb.linha_digitavel}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <BotaoCopiar texto={cb.linha_digitavel} rotulo="Copiar linha digitável" />
              {cb.link_boleto && (
                <a href={cb.link_boleto} target="_blank" rel="noreferrer" className="rounded-md border border-[#d8d8d4] px-3 py-1.5 text-sm hover:bg-[#f4f4f2] print:hidden">
                  Abrir o boleto
                </a>
              )}
            </div>
          </section>
        )}
        {codigoPix && svg && <BlocoPix codigo={codigoPix} svg={svg} />}
        {cb?.link && (
          <p className="mt-8 border-t border-[#d8d8d4] pt-4 text-sm">
            Página de pagamento (para enviar ao cliente por e-mail ou WhatsApp):{" "}
            <a href={cb.link} target="_blank" rel="noreferrer" className="break-all text-[#2f5bd3] underline">{cb.link}</a>
          </p>
        )}
      </article>
    </div>
  );
}
