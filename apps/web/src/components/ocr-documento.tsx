import { lerDeNovoOcr, salvarVersaoEndireitada } from "@/app/acoes";
import { Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi, type OcorrenciaOcr, type ResumoOcr, type TabelaOcr } from "@/lib/api";
import { campo } from "@/lib/estilos";

const graus = (g: number) => `${g.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}°`;

/**
 * OCR melhor (backlog 426) na ficha do documento: busca dentro da foto com o termo marcado na página
 * endireitada, tabelas reconhecidas (com CSV) e a troca pela versão endireitada.
 */
export async function OcrDocumento({ id, termo, pagina }: { id: string; termo: string; pagina: number | null }) {
  let resumo: ResumoOcr;
  try {
    resumo = await api.resumoOcr(id);
  } catch (e) {
    if (e instanceof ErroApi) return null;
    throw e;
  }
  if (!resumo.lido) return null;
  if (!resumo.comPosicoes) {
    return (
      <Secao titulo="Texto reconhecido na foto (OCR)">
        <div className="flex flex-col gap-2 px-4 py-3 text-sm">
          <p className="text-texto-suave">Este documento foi lido antes de o SciAdv guardar onde cada palavra está. Leia de novo para buscar dentro da foto e achar tabelas.</p>
          <FormAcao acao={lerDeNovoOcr} rotulo="Ler de novo" pendente="Agendando…" variante="secundario" className="flex items-center gap-2">
            <input type="hidden" name="id" value={id} />
          </FormAcao>
        </div>
      </Secao>
    );
  }
  let achados: OcorrenciaOcr[] = [];
  let erro = "";
  if (termo) {
    try {
      achados = await api.buscarNaFoto(id, termo);
    } catch (e) {
      if (!(e instanceof ErroApi)) throw e;
      erro = e.message;
    }
  }
  const tabelas: TabelaOcr[] = resumo.tabelas ? await api.tabelasOcr(id).catch(() => []) : [];
  const atual = pagina && pagina <= resumo.paginas ? pagina : achados[0]?.pagina ?? null;
  const marcadas = achados.filter((a) => a.pagina === atual).flatMap((a) => a.caixas);
  const tortas = resumo.inclinacoes.map((g, i) => ({ g, n: i + 1 })).filter((x) => Math.abs(x.g) >= 0.3);

  return (
    <Secao titulo="Texto reconhecido na foto (OCR)">
      <div className="flex flex-col gap-4 px-4 py-3 text-sm">
        <form className="flex gap-2" role="search">
          <input name="naFoto" defaultValue={termo} placeholder="Achar dentro da foto…" aria-label="Achar dentro da foto" className={campo} />
          <button className="rounded-md bg-destaque px-4 py-2 text-sm font-medium text-superficie">Achar</button>
        </form>
        {erro && <p role="alert" className="text-critico">{erro}</p>}
        {termo && !erro && (
          achados.length === 0
            ? <p className="text-texto-suave">“{termo}” não aparece no texto lido da foto. O OCR pode ter lido a palavra de outro jeito: tente só o começo dela.</p>
            : (
              <ul className="divide-y divide-borda rounded-md border border-borda">
                {achados.map((a, i) => (
                  <li key={`${a.pagina}-${i}`} className="flex items-baseline gap-2 px-3 py-2">
                    <a href={`?${new URLSearchParams({ naFoto: termo, pagina: String(a.pagina) })}#pagina-ocr`}
                      className={`shrink-0 text-xs hover:underline ${a.pagina === atual ? "font-semibold text-destaque" : "text-destaque"}`}>Página {a.pagina}</a>
                    <span className="text-xs text-texto-suave">… {a.trecho} …</span>
                  </li>
                ))}
              </ul>
            )
        )}
        {atual && (
          <figure id="pagina-ocr" className="flex flex-col gap-1">
            <div className="relative w-full overflow-hidden rounded-md border border-borda bg-white">
              {/* eslint-disable-next-line @next/next/no-img-element -- página gerada na hora pela API, de tamanho variável; as marcas são posicionadas em % por cima */}
              <img src={`/documento-ocr/${id}/pagina/${atual}`} alt={`Página ${atual} endireitada`} className="block h-auto w-full" />
              {marcadas.map((c, i) => (
                <span key={i} aria-hidden className="absolute rounded-sm bg-atencao/30 ring-2 ring-atencao"
                  style={{ left: `${c.x}%`, top: `${c.y}%`, width: `${c.l}%`, height: `${c.a}%` }} />
              ))}
            </div>
            <figcaption className="text-xs text-texto-suave">
              Página {atual} de {resumo.paginas}, já endireitada{resumo.inclinacoes[atual - 1] ? ` (estava ${graus(resumo.inclinacoes[atual - 1]!)})` : ""}. Abrir a página conta como abrir o documento.
            </figcaption>
          </figure>
        )}

        {tabelas.length > 0 && (
          <div className="flex flex-col gap-3">
            <h3 className="font-medium">Tabelas reconhecidas</h3>
            {tabelas.map((t, i) => (
              <div key={i} className="flex flex-col gap-1">
                <div className="overflow-x-auto rounded-md border border-borda">
                  <table className="w-full text-xs">
                    <caption className="sr-only">Tabela {i + 1}, página {t.pagina}</caption>
                    <tbody className="divide-y divide-borda">
                      {t.linhas.map((l, j) => (
                        <tr key={j} className={j === 0 ? "bg-fundo font-medium" : ""}>
                          {l.map((c, k) => <td key={k} className="px-2 py-1">{c}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-texto-suave">
                  Tabela {i + 1} · página {t.pagina} ·{" "}
                  <a href={`/documento-ocr/${id}/tabelas/${i + 1}/csv`} className="text-destaque hover:underline">Baixar planilha (CSV)</a>
                  {" "}· montada pelas colunas da foto: confira os números antes de usar.
                </p>
              </div>
            ))}
          </div>
        )}

        {tortas.length > 0 && (
          <div className="flex flex-col gap-2 rounded-md bg-fundo px-3 py-2">
            <p>
              {tortas.length === 1 ? `A página ${tortas[0]!.n} está torta (${graus(tortas[0]!.g)}).` : `${tortas.length} páginas estão tortas (${tortas.map((x) => graus(x.g)).join(", ")}).`}{" "}
              Guarde a versão endireitada: ela vira PDF e a torta fica no histórico de versões.
            </p>
            <FormAcao acao={salvarVersaoEndireitada} rotulo="Guardar versão endireitada" pendente="Endireitando…" variante="secundario" className="flex items-center gap-2">
              <input type="hidden" name="id" value={id} />
            </FormAcao>
          </div>
        )}
        <p className="text-xs text-texto-suave">
          Leitura feita neste computador, sem enviar o arquivo para fora. O endireitamento automático vale para inclinação pequena, de até uns 3°;
          página de lado ou de cabeça para baixo precisa ser digitalizada de novo.
        </p>
      </div>
    </Secao>
  );
}
