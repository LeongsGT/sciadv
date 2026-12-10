import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { assinarComCertificado, converterParaPdf, enviarNovaVersao, marcarRascunhoRevisado, organizarDocumento, resumirComIa, revisarContratoComIa } from "@/app/acoes";
import { AssinaturaSciadv } from "@/components/assinatura-sciadv";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { LinkDocumento } from "@/components/link-documento";
import { OcrDocumento } from "@/components/ocr-documento";
import { api, ErroApi, type FichaDocumento } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, tamanhoArquivo, tipoDocumento } from "@/lib/formato";

export const metadata: Metadata = { title: "Documento" };

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const SITUACAO: Record<string, { rotulo: string; classe: string }> = {
  ok: { rotulo: "Adequado", classe: "text-ok" },
  atencao: { rotulo: "Atenção", classe: "text-atencao" },
  ausente: { rotulo: "Falta", classe: "text-critico" },
};

export default function PaginaDocumento({ params, searchParams }: PageProps<"/documento/[id]">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conteudo({ params, searchParams }: { params: PageProps<"/documento/[id]">["params"]; searchParams: PageProps<"/documento/[id]">["searchParams"] }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  let d: FichaDocumento;
  let pastas: string[];
  try {
    const [ficha, org] = await Promise.all([api.fichaDocumento(id), api.organizacaoAcervo()]);
    d = ficha;
    pastas = org.pastas.map((p) => p.pasta);
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 404) notFound();
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const ehPdf = d.mime_type === "application/pdf";
  const ehWord = d.mime_type === DOCX || /\.docx$/i.test(d.nome_arquivo);
  const umTexto = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
  const termoFoto = umTexto(sp.naFoto).slice(0, 120);
  const paginaFoto = Number(umTexto(sp.pagina)) || null;
  const [verificacaoIcp, linksDoc] = await Promise.all([
    ehPdf ? api.verificarIcp(id).catch(() => null) : Promise.resolve(null),
    api.linksDocumento(id).catch(() => []),
  ]);

  return (
    <>
      <div>
        <p className="text-sm">
          {d.processo_id
            ? <Link href={`/processos/${d.processo_id}`} className="text-destaque hover:underline">← Processo {d.numero_cnj}</Link>
            : d.pessoa_id ? <Link href={`/clientes/${d.pessoa_id}`} className="text-destaque hover:underline">← {d.pessoa}</Link>
              : <Link href="/documentos" className="text-destaque hover:underline">← Documentos</Link>}
        </p>
        <h1 className="mt-1 break-words text-2xl font-semibold tracking-tight">{d.nome_arquivo}</h1>
        <p className="text-sm text-texto-suave">
          {[tipoDocumento(d.tipo), `versão ${d.versao}`, tamanhoArquivo(d.tamanho_bytes), d.enviado_por ? `${d.enviado_por} em ${dataBr(dataLocal(d.criado_em))}` : null,
            d.pessoa && d.processo_id ? d.pessoa : null].filter(Boolean).join(" · ")}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a href={`/documentos/${d.id}`} target="_blank" rel="noreferrer" className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie">Abrir o arquivo</a>
          <Link href={`/ler/documento/${d.id}`} className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Ler em tela cheia</Link>
          <Link href={`/documento/${d.id}/assinar`} className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Cliente assina na tela</Link>
          {ehWord && (
            <FormAcao acao={converterParaPdf} rotulo="Converter para PDF" pendente="Convertendo…" variante="secundario" className="flex items-center gap-2">
              <input type="hidden" name="id" value={d.id} />
            </FormAcao>
          )}
        </div>
        {sp.convertido === "simples" && (
          <p role="status" className="mt-2 rounded-md bg-atencao-fundo px-3 py-2 text-sm text-atencao">
            PDF feito pela conversão simples do SciAdv (texto, títulos, negrito e alinhamento). Tabelas, imagens, cabeçalho e rodapé do Word
            não entram: confira antes de protocolar. Com o LibreOffice instalado no servidor, a conversão fica igual ao original.
          </p>
        )}
        {sp.digitalizado && (
          <p role="status" className="mt-2 rounded-md bg-fundo px-3 py-2 text-sm text-texto-suave">
            Fotos guardadas em PDF. O texto é reconhecido (OCR) em segundo plano e logo o documento aparece na busca.
          </p>
        )}
      </div>

      {d.rascunho_ia && (
        <div role="note" className="flex flex-col gap-2 rounded-lg border border-atencao bg-atencao-fundo px-4 py-3 text-sm text-atencao sm:flex-row sm:items-center sm:justify-between">
          <p><strong>Rascunho feito pela IA.</strong> Confira fatos, pedidos, datas, valores e citações; complete os [COMPLETAR] antes de usar.</p>
          <FormAcao acao={marcarRascunhoRevisado} rotulo="Marcar como revisado" pendente="Salvando…" variante="secundario" className="flex shrink-0 items-center gap-2">
            <input type="hidden" name="id" value={d.id} />
          </FormAcao>
        </div>
      )}
      {!d.rascunho_ia && d.revisado_em && (
        <p className="text-xs text-texto-suave">Rascunho da IA revisado por {d.revisado_por ?? "—"} em {dataBr(dataLocal(d.revisado_em))}.</p>
      )}

      {d.assinatura_icp && (
        <Secao titulo="Assinatura com certificado digital">
          <dl className="grid gap-x-4 gap-y-1 px-4 py-3 text-sm sm:grid-cols-[10rem_1fr]">
            <dt className="text-texto-suave">Assinado por</dt><dd>{d.assinatura_icp.titular}{d.assinatura_icp.documento ? ` · ${d.assinatura_icp.documento}` : ""}</dd>
            <dt className="text-texto-suave">Certificado</dt><dd>{d.assinatura_icp.icpBrasil ? "ICP-Brasil" : "fora da ICP-Brasil"} · emitido por {d.assinatura_icp.emissor} · válido até {dataBr(d.assinatura_icp.validoAte.slice(0, 10))}</dd>
            <dt className="text-texto-suave">Quando</dt><dd>{dataBr(dataLocal(d.assinatura_icp.assinado_em))} · {d.assinatura_icp.motivo}</dd>
          </dl>
        </Secao>
      )}

      {d.texto_status === "ocr" && <OcrDocumento id={d.id} termo={termoFoto} pagina={paginaFoto} />}

      <Secao titulo="Link compartilhável com prazo e senha">
        <LinkDocumento documentoId={d.id} links={linksDoc} />
      </Secao>

      <Secao titulo="Pasta e etiquetas">
        <FormAcao acao={organizarDocumento} rotulo="Salvar" className="grid gap-3 px-4 py-3 sm:grid-cols-2">
          <input type="hidden" name="id" value={d.id} />
          <div>
            <label className={rotuloCampo} htmlFor="doc-pasta">Pasta</label>
            <input id="doc-pasta" name="pasta" list="doc-pastas" maxLength={80} defaultValue={d.pasta ?? ""} placeholder="Ex.: Contratos 2026" className={campo} />
            <datalist id="doc-pastas">{pastas.map((p) => <option key={p} value={p} />)}</datalist>
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="doc-etiquetas">Etiquetas (separadas por vírgula)</label>
            <input id="doc-etiquetas" name="etiquetas" defaultValue={d.etiquetas.join(", ")} placeholder="Ex.: urgente, original físico" className={campo} />
          </div>
          <div className="sm:col-span-2">
            <label className={rotuloCampo} htmlFor="doc-desc">Descrição</label>
            <input id="doc-desc" name="descricao" maxLength={500} defaultValue={d.descricao ?? ""} className={campo} />
          </div>
        </FormAcao>
      </Secao>

      <Secao titulo="Versões" contagem={d.versoes.length + 1}>
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          <p>Atual: <strong>versão {d.versao}</strong>{d.versoes.length ? <> · <Link href={`/documento/${d.id}/comparar`} className="text-destaque hover:underline">comparar com a anterior</Link></> : null}</p>
          {d.versoes.length > 0 && (
            <ul className="divide-y divide-borda rounded-md border border-borda">
              {d.versoes.map((v) => (
                <li key={v.versao} className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="truncate"><span className="font-medium">Versão {v.versao}</span> · {v.nome_arquivo}</p>
                    <p className="text-xs text-texto-suave">
                      {[v.enviado_por ? `enviada por ${v.enviado_por} em ${dataBr(dataLocal(v.enviado_em))}` : null,
                        `substituída${v.substituida_por ? ` por ${v.substituida_por}` : ""} em ${dataBr(dataLocal(v.substituida_em))}`, v.nota].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-3 text-xs">
                    <a href={`/documento-versao/${d.id}/${v.versao}`} className="text-destaque hover:underline">Baixar</a>
                    <Link href={`/documento/${d.id}/comparar?de=${v.versao}`} className="text-destaque hover:underline">Comparar com a atual</Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {d.tipo !== "comprovante_protocolo" && (
            <FormAcao acao={enviarNovaVersao} rotulo="Enviar nova versão" pendente="Enviando…" variante="secundario" className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <input type="hidden" name="id" value={d.id} />
              <div>
                <label className={rotuloCampo} htmlFor="ver-arq">Arquivo da nova versão</label>
                <input id="ver-arq" name="arquivo" type="file" required className="w-full text-sm" />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="ver-nota">O que mudou (opcional)</label>
                <input id="ver-nota" name="nota" maxLength={500} className={campo} />
              </div>
            </FormAcao>
          )}
        </div>
      </Secao>

      {verificacaoIcp?.assinado && (
        <Secao titulo="Verificação da assinatura digital (PDF)">
          <div className="flex flex-col gap-2 px-4 py-3 text-sm">
            <p className={verificacaoIcp.integra ? "font-medium text-ok" : "font-medium text-critico"}>
              {verificacaoIcp.integra
                ? "Assinatura criptográfica íntegra: o PDF não foi alterado após a assinatura."
                : "Atenção: foram encontrados problemas na assinatura ou na integridade deste PDF."}
            </p>
            <ul className="divide-y divide-borda rounded-md border border-borda">
              {verificacaoIcp.assinaturas.map((a, idx) => (
                <li key={`${a.titular}-${idx}`} className="flex flex-col gap-1 px-3 py-2 text-xs">
                  <p className="text-sm font-medium">
                    {a.titular}{a.documento ? ` · ${a.documento}` : ""}{" "}
                    <span className="font-normal text-texto-suave">({a.icpBrasil ? "ICP-Brasil" : "fora da ICP-Brasil"})</span>
                  </p>
                  <p className="text-texto-suave">
                    Emissor: {a.emissor}
                    {a.assinadoEm ? ` · assinado em ${dataBr(dataLocal(a.assinadoEm))}` : ""}
                    {a.possuiCarimboTempo ? " · com carimbo do tempo" : ""}
                  </p>
                  {a.problemas.length > 0 && (
                    <p className="text-critico">{a.problemas.join(" ")}</p>
                  )}
                </li>
              ))}
            </ul>
            <p className="text-xs text-texto-suave">{verificacaoIcp.observacao}</p>
          </div>
        </Secao>
      )}

      {ehPdf && (
        <Secao titulo="Assinatura por link do SciAdv">
          <AssinaturaSciadv documentoId={d.id} nomeSugerido={d.pessoa ?? ""} />
        </Secao>
      )}

      {ehPdf && !d.assinatura_icp && (
        <Secao titulo="Assinar com certificado digital (A1)">
          <div className="px-4 py-3 text-sm">
            <p className="mb-3 text-xs text-texto-suave">
              Use o arquivo do certificado A1 (.pfx ou .p12) e a senha dele. Nada fica guardado: o certificado e a senha só são usados nesta assinatura.
              O PDF assinado entra como um documento novo, ao lado do original. Certificado A3 (cartão ou token) ainda não é aceito aqui.
            </p>
            <FormAcao acao={assinarComCertificado} rotulo="Assinar" pendente="Assinando…" className="grid gap-2 sm:grid-cols-2">
              <input type="hidden" name="id" value={d.id} />
              <div>
                <label className={rotuloCampo} htmlFor="icp-arq">Certificado A1</label>
                <input id="icp-arq" name="certificado" type="file" accept=".pfx,.p12,application/x-pkcs12" required className="w-full text-sm" />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="icp-senha">Senha do certificado</label>
                <input id="icp-senha" name="senha" type="password" autoComplete="off" required className={campo} />
              </div>
              <div className="sm:col-span-2">
                <label className={rotuloCampo} htmlFor="icp-motivo">Motivo (aparece na assinatura)</label>
                <input id="icp-motivo" name="motivo" maxLength={200} placeholder="Assinado digitalmente" className={campo} />
              </div>
            </FormAcao>
          </div>
        </Secao>
      )}

      <Secao titulo="Assistente de IA">
        <div className="flex flex-col gap-4 px-4 py-3 text-sm">
          {!d.iaDocumentos ? (
            <p className="text-texto-suave">
              Resumo e revisão de contrato pela IA dependem de o sócio liberar o envio de documentos em Configurações → Assistente de IA.
            </p>
          ) : (
            <>
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-medium">Resumo</h3>
                  <FormAcao acao={resumirComIa} rotulo={d.resumo_ia ? "Resumir de novo" : "Resumir com a IA"} pendente="Lendo o documento…" variante="secundario" className="flex items-center gap-2">
                    <input type="hidden" name="id" value={d.id} />
                  </FormAcao>
                </div>
                {d.resumo_ia
                  ? <><p className="mt-2 whitespace-pre-wrap">{d.resumo_ia}</p><p className="mt-1 text-xs text-texto-suave">Feito pela IA em {dataBr(dataLocal(d.resumo_ia_em!))}. Confira no documento antes de usar.</p></>
                  : <p className="mt-1 text-xs text-texto-suave">Um resumo com partes, pedidos ou obrigações, valores, datas e conclusão.</p>}
              </div>
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-medium">Revisão de contrato</h3>
                  <FormAcao acao={revisarContratoComIa} rotulo={d.revisao_ia ? "Revisar de novo" : "Revisar com a lista do escritório"} pendente="Revisando…" variante="secundario" className="flex items-center gap-2">
                    <input type="hidden" name="id" value={d.id} />
                  </FormAcao>
                </div>
                {d.revisao_ia ? (
                  <>
                    {d.revisao_ia.resumo && <p className="mt-2">{d.revisao_ia.resumo}</p>}
                    <ul className="mt-2 divide-y divide-borda rounded-md border border-borda">
                      {d.revisao_ia.pontos.map((p) => (
                        <li key={p.ponto} className="px-3 py-2">
                          <p><span className={`font-medium ${SITUACAO[p.situacao]?.classe ?? ""}`}>{SITUACAO[p.situacao]?.rotulo ?? p.situacao}</span> · {p.ponto}</p>
                          {p.comentario && <p className="text-xs">{p.comentario}</p>}
                          {p.trecho && <p className="mt-0.5 text-xs text-texto-suave">“{p.trecho}”</p>}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-xs text-texto-suave">Feita pela IA em {dataBr(dataLocal(d.revisao_ia_em!))}. É apoio à revisão: a decisão é do advogado.</p>
                  </>
                ) : <p className="mt-1 text-xs text-texto-suave">Confere cada ponto de atenção da lista do escritório (editável pelo sócio em Configurações).</p>}
              </div>
            </>
          )}
        </div>
      </Secao>
    </>
  );
}
