import { capturarNome, criarNomeMonitorado, editarNomeMonitorado, excluirNomeMonitorado, criarDiario, mudarDiario, lerDiario } from "@/app/acoes";
import { FormAcao, SelectSalva } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { Secao } from "@/components/estado";
import { api, type NomeMonitorado } from "@/lib/api";
import { dataBr, dataCurta, hora } from "@/lib/formato";

/** Nomes monitorados no DJEN (backlog 44): advogado sem OAB, sociedade e clientes como parte. */
export async function NomesMonitorados({ gestor }: { gestor: boolean }) {
  let nomes: NomeMonitorado[];
  try {
    nomes = await api.nomesMonitorados();
  } catch {
    return null;
  }
  return (
    <Secao titulo="Nomes monitorados no DJEN" contagem={nomes.length}>
      <p className="px-4 pt-3 text-sm text-texto-suave">
        Busca pelo nome do advogado ou da sociedade, ou pelo nome de um cliente como parte. Como nomes se repetem, o que chega só
        pelo nome entra em &quot;verificar: possível homônimo&quot;, a menos que o processo já seja da carteira ou cite uma OAB do escritório.
      </p>
      {nomes.length === 0 ? <p className="px-4 py-3 text-sm text-texto-suave">Nenhum nome monitorado.</p> : (
        <ul className="divide-y divide-borda">
          {nomes.map((n) => (
            <li key={n.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium">{n.nome} <span className="text-xs font-normal text-texto-suave">· {n.tipo === "advogado" ? "advogado(a) / sociedade" : "parte"}</span></p>
                <p className="text-xs text-texto-suave">
                  {n.ultima_captura_em ? `última busca ${dataCurta(n.ultima_captura_em)} ${hora(n.ultima_captura_em)}` : "nunca buscado"}
                  {` · ${n.intimacoes} intimação(ões)`}{n.falhas_seguidas ? ` · ${n.falhas_seguidas} falha(s) seguida(s)` : ""}
                </p>
                {n.ultima_captura_resultado && <p className="text-xs text-texto-suave">{n.ultima_captura_resultado}</p>}
              </div>
              <div className="flex shrink-0 flex-wrap items-start gap-2">
                {gestor && (
                  <SelectSalva acao={editarNomeMonitorado} id={n.id} nome="monitorar" rotulo="Monitoramento" valor={String(n.monitorar)}
                               opcoes={[{ valor: "true", rotulo: "Monitoramento ligado" }, { valor: "false", rotulo: "Desligado" }]} />
                )}
                <FormAcao acao={capturarNome} rotulo="Buscar agora" pendente="Buscando no DJEN…" variante="secundario" className="flex max-w-xs flex-col items-end gap-1">
                  <input type="hidden" name="id" value={n.id} />
                </FormAcao>
                {gestor && (
                  <details className="text-xs">
                    <summary className="cursor-pointer text-texto-suave hover:text-critico">Remover</summary>
                    <div className="mt-1"><FormAcao acao={excluirNomeMonitorado} rotulo="Confirmar" variante="perigo"><input type="hidden" name="id" value={n.id} /></FormAcao></div>
                  </details>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {gestor && (
        <details className="border-t border-borda px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium text-destaque">+ Monitorar um nome</summary>
          <div className="mt-3">
            <FormAcao acao={criarNomeMonitorado} rotulo="Cadastrar" limparAoSalvar className="grid gap-3 sm:grid-cols-4">
              <div>
                <label className={rotuloCampo} htmlFor="nm-tipo">Buscar como</label>
                <select id="nm-tipo" name="tipo" defaultValue="advogado" className={campo}>
                  <option value="advogado">Advogado(a) ou sociedade</option>
                  <option value="parte">Parte (cliente)</option>
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className={rotuloCampo} htmlFor="nm-nome">Nome completo *</label>
                <input id="nm-nome" name="nome" required minLength={5} placeholder="Ex.: Silva & Souza Sociedade de Advogados" className={campo} />
              </div>
            </FormAcao>
          </div>
        </details>
      )}
    </Secao>
  );
}

/** Diários fora do DJEN (backlog 45): diário oficial do estado ou do município, lido em PDF. */
export async function DiariosComplementares({ gestor }: { gestor: boolean }) {
  const diarios = await api.diarios().catch(() => null);
  if (!diarios) return null;
  const situacao = { lida: "lida", sem_edicao: "sem edição", erro: "erro" } as const;
  return (
    <Secao titulo="Diários fora do DJEN" contagem={diarios.length}>
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          Para diários que não estão no DJEN (diário oficial do estado ou do município, ou um tribunal que ainda publica à parte).
          O SciAdv lê o PDF de cada edição, procura as OABs do escritório e os nomes monitorados e manda o que achar para a Central de
          Intimações. Com o endereço do PDF, a leitura é automática, de hora em hora; sem ele, envie o PDF da edição.
        </p>
        {diarios.length > 0 && (
          <ul className="divide-y divide-borda rounded-md border border-borda">
            {diarios.map((d) => (
              <li key={d.id} className={`flex flex-col gap-2 px-3 py-2 ${d.ativo ? "" : "opacity-70"}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium">{d.nome}{d.tribunal_sigla && <span className="text-xs font-normal text-texto-suave"> · {d.tribunal_sigla}</span>}
                      {!d.ativo && <span className="text-xs font-normal text-texto-suave"> · pausado</span>}</p>
                    <p className="break-all font-mono text-xs text-texto-suave">{d.url_modelo ?? "sem endereço: envio do PDF"}</p>
                    {d.ultimo_erro && <p className="text-xs text-critico">{d.ultimo_erro}</p>}
                    {d.edicoes.length > 0 && (
                      <p className="text-xs text-texto-suave">
                        Últimas edições: {d.edicoes.slice(0, 5).map((e) => `${dataBr(e.data)} (${situacao[e.status]}${e.status === "lida" ? `, ${e.encontradas} achada(s)` : ""})`).join(" · ")}
                      </p>
                    )}
                  </div>
                  {gestor && (
                    <span className="flex items-center gap-2 text-xs">
                      {d.url_modelo && (
                        <FormAcao acao={mudarDiario} rotulo={d.ativo ? "Pausar" : "Retomar"} variante="secundario" className="flex items-center gap-2">
                          <input type="hidden" name="id" value={d.id} /><input type="hidden" name="ativo" value={d.ativo ? "nao" : "sim"} />
                        </FormAcao>
                      )}
                      <FormAcao acao={mudarDiario} rotulo="Remover" variante="perigo" className="flex items-center gap-2">
                        <input type="hidden" name="id" value={d.id} /><input type="hidden" name="apagar" value="sim" />
                      </FormAcao>
                    </span>
                  )}
                </div>
                {gestor && (
                  <details className="text-xs">
                    <summary className="cursor-pointer text-destaque">{d.url_modelo ? "Ler uma edição agora ou enviar o PDF" : "Enviar o PDF de uma edição"}</summary>
                    <FormAcao acao={lerDiario} rotulo={d.url_modelo ? "Ler" : "Enviar e ler"} pendente="Lendo o diário…" className="mt-2 flex flex-col gap-2">
                      <input type="hidden" name="id" value={d.id} />
                      <div className="grid gap-2 sm:grid-cols-6">
                      <div className="sm:col-span-2">
                        <label className={rotuloCampo} htmlFor={`ed-${d.id}`}>Data da edição</label>
                        <input id={`ed-${d.id}`} name="data" type="date" required={!d.url_modelo} className={campo} />
                      </div>
                      <div className="sm:col-span-4">
                        <label className={rotuloCampo} htmlFor={`pdf-${d.id}`}>PDF da edição {d.url_modelo ? "(opcional: sem ele, baixa do site)" : ""}</label>
                        <input id={`pdf-${d.id}`} name="arquivo" type="file" accept="application/pdf" required={!d.url_modelo} className="text-xs" />
                      </div>
                      </div>
                    </FormAcao>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
        {gestor && (
          <details>
            <summary className="cursor-pointer font-medium text-destaque">+ Cadastrar diário</summary>
            <FormAcao acao={criarDiario} rotulo="Cadastrar diário" limparAoSalvar className="mt-3 flex flex-col gap-3">
              <div className="grid gap-3 sm:grid-cols-6">
              <div className="sm:col-span-4">
                <label className={rotuloCampo} htmlFor="dc-nome">Nome *</label>
                <input id="dc-nome" name="nome" required placeholder="Ex.: Diário Oficial de Minas Gerais" className={campo} />
              </div>
              <div className="sm:col-span-2">
                <label className={rotuloCampo} htmlFor="dc-trib">Tribunal (para os feriados)</label>
                <input id="dc-trib" name="tribunalSigla" placeholder="Ex.: TJMG" className={campo} />
              </div>
              <div className="sm:col-span-6">
                <label className={rotuloCampo} htmlFor="dc-url">Endereço do PDF de cada edição (opcional)</label>
                <input id="dc-url" name="urlModelo" placeholder="https://diario.exemplo.gov.br/{AAAA}/{MM}/{DD}/edicao.pdf" className={`${campo} font-mono`} />
                <p className="mt-1 text-xs text-texto-suave">
                  Copie o link do PDF de uma edição e troque a data por {"{AAAA}"} (ano), {"{MM}"} (mês) e {"{DD}"} (dia), ou {"{DDMMAAAA}"} quando vier tudo junto.
                  Se o site não tiver um link fixo por data, deixe em branco e envie o PDF de cada edição.
                </p>
              </div>
              </div>
            </FormAcao>
          </details>
        )}
      </div>
    </Secao>
  );
}
