import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { conferirProtocolo, definirChecklist, juntarParaProtocolo, salvarPerfisProtocolo } from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, hora, tamanhoArquivo } from "@/lib/formato";
import { TIPOS_PECA } from "../pecas/tipos";

export const metadata: Metadata = { title: "Preparar protocolo" };

export default function ProtocoloPagina({ params, searchParams }: PageProps<"/processos/[id]/protocolo">) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Suspense fallback={<Carregando />}>
        <Conteudo params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** Protocolo eletrônico assistido (backlog 160): PDFs no formato e no tamanho que o sistema aceita. */
async function Conteudo({ params, searchParams }: { params: PageProps<"/processos/[id]/protocolo">["params"]; searchParams: PageProps<"/processos/[id]/protocolo">["searchParams"] }) {
  const { id } = await params;
  const sp = await searchParams;
  const tipo = (typeof sp.tipo === "string" && sp.tipo in TIPOS_PECA ? sp.tipo : "manifestacao") as keyof typeof TIPOS_PECA;
  let p, perfis, eu, listas, conferencias;
  try {
    [p, perfis, eu, listas, conferencias] = await Promise.all([api.processo(id), api.perfisProtocolo(), api.eu(), api.checklistsProtocolo(), api.conferenciasProtocolo(id)]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  return (
    <>
      <div>
        <Link href={`/processos/${id}`} className="text-sm text-destaque hover:underline">← {p.numero_cnj}</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Preparar protocolo</h1>
        <p className="text-sm text-texto-suave">
          Marque a peça e os anexos e a ordem. O SciAdv monta um pacote com os arquivos numerados em PDF: imagens viram PDF e arquivos
          grandes são divididos em partes dentro do limite do sistema. Depois é só anexar no sistema do tribunal, na mesma ordem.
        </p>
      </div>
      <Secao titulo="Documentos do processo" contagem={p.documentos.length}>
        {p.documentos.length === 0 ? <Vazio texto="Envie a peça e os anexos nos documentos do processo primeiro." /> : (
          <form method="post" action={`/processos-pacote/${id}`} className="flex flex-col gap-3 px-4 py-3 text-sm">
            <ul className="divide-y divide-borda rounded-md border border-borda">
              {p.documentos.map((d, i) => (
                <li key={d.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                  <input type="checkbox" name="documentos" value={d.id} id={`doc-${d.id}`} />
                  <label htmlFor={`doc-${d.id}`} className="min-w-0 flex-1">{d.nome_arquivo} <span className="text-xs text-texto-suave">· {tamanhoArquivo(d.tamanho_bytes)}{/pdf/.test(d.mime_type) ? "" : /image\/(png|jpe?g)/.test(d.mime_type) ? " · vira PDF" : " · não é PDF"}</span></label>
                  <label className="flex items-center gap-1 text-xs">Ordem <input name={`ordem_${d.id}`} type="number" min={1} defaultValue={i + 1} aria-label={`Ordem de ${d.nome_arquivo}`} className={`${campo} w-16`} /></label>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className={rotuloCampo} htmlFor="sistema">Sistema</label>
                <select id="sistema" name="sistema" defaultValue="pje" className={campo}>
                  {Object.entries(perfis).map(([k, v]) => <option key={k} value={k}>{v.nome} (até {v.limiteMb} MB por arquivo)</option>)}
                </select>
              </div>
              <button className="rounded-md bg-destaque px-3 py-2 font-medium text-superficie">Baixar o pacote</button>
            </div>
          </form>
        )}
      </Secao>
      {p.documentos.length > 0 && (
        <Secao titulo="Juntar num PDF só, com índice">
          <FormAcao acao={juntarParaProtocolo} rotulo="Juntar e guardar no processo" pendente="Juntando…" className="flex flex-col gap-3 px-4 py-3 text-sm">
            <input type="hidden" name="processoId" value={id} />
            <p className="text-xs text-texto-suave">Para o tribunal que pede um arquivo único: o SciAdv põe um índice na frente, numera as páginas e, se passar do limite do sistema, guarda em partes. Word é convertido para PDF.</p>
            <ul className="divide-y divide-borda rounded-md border border-borda">
              {p.documentos.filter((d) => /pdf|image\/(png|jpe?g)|wordprocessingml/.test(d.mime_type)).map((d, i) => (
                <li key={d.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                  <input type="checkbox" name="documentos" value={d.id} id={`jun-${d.id}`} />
                  <label htmlFor={`jun-${d.id}`} className="min-w-0 flex-1">{d.nome_arquivo}</label>
                  <label className="flex items-center gap-1 text-xs">Ordem <input name={`ordem_${d.id}`} type="number" min={1} defaultValue={i + 1} aria-label={`Ordem de ${d.nome_arquivo} no PDF único`} className={`${campo} w-16`} /></label>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-56 flex-1"><label className={rotuloCampo} htmlFor="jun-titulo">Nome do arquivo</label><input id="jun-titulo" name="titulo" maxLength={150} placeholder="Petição inicial e documentos" className={campo} /></div>
              <div>
                <label className={rotuloCampo} htmlFor="jun-sistema">Sistema</label>
                <select id="jun-sistema" name="sistema" defaultValue="pje" className={campo}>
                  {Object.entries(perfis).map(([k, v]) => <option key={k} value={k}>{v.nome}</option>)}
                </select>
              </div>
              <label className="flex items-center gap-2 py-2"><input type="checkbox" name="pdfa" /> Word em PDF/A</label>
            </div>
          </FormAcao>
        </Secao>
      )}
      <Secao titulo="Conferência antes de protocolar">
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          <form className="flex flex-wrap items-end gap-2" aria-label="Tipo de peça da conferência">
            <div>
              <label className={rotuloCampo} htmlFor="conf-tipo">Tipo de peça</label>
              <select id="conf-tipo" name="tipo" defaultValue={tipo} className={campo}>
                {Object.entries(TIPOS_PECA).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <button className="rounded-md border border-borda px-3 py-2 hover:bg-fundo">Trocar a lista</button>
          </form>
          <FormAcao key={tipo} acao={conferirProtocolo} rotulo="Registrar a conferência" variante="secundario" className="flex flex-col gap-2">
            <input type="hidden" name="processoId" value={id} /><input type="hidden" name="tipoPeca" value={tipo} />
            <fieldset className="flex flex-col gap-1.5">
              <legend className="sr-only">Itens da lista de {TIPOS_PECA[tipo]}</legend>
              {listas[tipo].itens.map((item, i) => (
                <label key={item} htmlFor={`conf-${i}`} className="flex items-start gap-2"><input id={`conf-${i}`} type="checkbox" name="marcados" value={item} className="mt-1" /> {item}</label>
              ))}
            </fieldset>
          </FormAcao>
          {conferencias.length > 0 && (
            <ul className="flex flex-col gap-1 text-xs text-texto-suave" aria-label="Conferências anteriores">
              {conferencias.slice(0, 5).map((c, i) => (
                <li key={i}>{dataBr(dataLocal(c.conferido_em))} {hora(c.conferido_em)} · {c.conferido_por} · {TIPOS_PECA[c.tipo_peca as keyof typeof TIPOS_PECA] ?? c.tipo_peca} · {c.completa ? "completa" : `faltou: ${c.itens.filter((x) => !x.ok).map((x) => x.item).join("; ")}`}</li>
              ))}
            </ul>
          )}
          {(eu.papel === "socio_admin" || eu.papel === "coordenador") && (
            <details>
              <summary className="cursor-pointer text-sm font-medium text-destaque">Editar a lista de {TIPOS_PECA[tipo]} do escritório{listas[tipo].proprio ? "" : " (hoje é a padrão)"}</summary>
              <FormAcao key={`ed-${tipo}`} acao={definirChecklist} rotulo="Salvar a lista" variante="secundario" className="mt-2 flex flex-col gap-2">
                <input type="hidden" name="tipo" value={tipo} />
                <label className={rotuloCampo} htmlFor="conf-itens">Um item por linha (deixe vazio para voltar à padrão)</label>
                <textarea id="conf-itens" name="itens" rows={6} defaultValue={listas[tipo].itens.join("\n")} className={campo} />
              </FormAcao>
            </details>
          )}
        </div>
      </Secao>
      {eu.papel === "socio_admin" && (
        <Secao titulo="Limites por sistema">
          <FormAcao acao={salvarPerfisProtocolo} rotulo="Salvar limites" variante="secundario" className="grid gap-3 px-4 py-3 sm:grid-cols-4">
            {Object.entries(perfis).map(([k, v]) => (
              <div key={k}>
                <label className={rotuloCampo} htmlFor={`lim-${k}`}>{v.nome} (MB por arquivo)</label>
                <input id={`lim-${k}`} name={k} type="number" min={1} max={200} defaultValue={v.limiteMb} className={campo} />
              </div>
            ))}
            <p className="text-xs text-texto-suave sm:col-span-4">Valores de partida; confira o limite atual no sistema do seu tribunal, que pode ser diferente.</p>
          </FormAcao>
        </Secao>
      )}
    </>
  );
}
