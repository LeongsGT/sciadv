import { anexosAgora, configurarAnexosNuvem, configurarCopiaExterna, copiarAgora, desligarAnexosNuvem, desligarCopiaExterna, removerAnexosNuvem, trazerCopia } from "@/app/acoes";
import { Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi, type AnexosNuvem as SituacaoAnexos, type CopiaExterna as SituacaoCopia, type DestinoS3 } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { tamanhoArquivo } from "@/lib/formato";
import { ha, quando } from "./_tempo";

/** Campos de um S3 (AWS, Backblaze B2, Cloudflare R2, Wasabi, MinIO). */
function CamposS3({ id, atual, temSegredo }: { id: string; atual?: Partial<DestinoS3> | null; temSegredo: boolean }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor={`${id}-endpoint`}>Endereço do S3</label>
        <input id={`${id}-endpoint`} name="endpoint" defaultValue={atual?.endpoint ?? ""} placeholder="https://s3.sa-east-1.amazonaws.com" className={campo} required />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor={`${id}-bucket`}>Bucket</label>
        <input id={`${id}-bucket`} name="bucket" defaultValue={atual?.bucket ?? ""} className={campo} required />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor={`${id}-regiao`}>Região</label>
        <input id={`${id}-regiao`} name="regiao" defaultValue={atual?.regiao ?? ""} placeholder="sa-east-1 (R2: auto)" className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor={`${id}-prefixo`}>Pasta dentro do bucket (opcional)</label>
        <input id={`${id}-prefixo`} name="prefixo" defaultValue={atual?.prefixo ?? ""} placeholder="sciadv/" className={campo} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor={`${id}-chave`}>Chave de acesso (Access Key ID)</label>
        <input id={`${id}-chave`} name="chaveAcesso" defaultValue={atual?.chaveAcesso ?? ""} autoComplete="off" className={campo} required />
      </div>
      <div className="sm:col-span-2">
        <label className={rotuloCampo} htmlFor={`${id}-segredo`}>Segredo (Secret Access Key){temSegredo && " — em branco mantém o atual"}</label>
        <input id={`${id}-segredo`} name="segredo" type="password" autoComplete="new-password" className={campo} required={!temSegredo} />
      </div>
    </div>
  );
}

export async function CopiaExterna({ socio }: { socio: boolean }) {
  let c: SituacaoCopia;
  try {
    c = await api.copiaExterna();
  } catch (erro) {
    if (erro instanceof ErroApi) return null;
    throw erro;
  }
  if (!c.disponivel) return null;
  const s = c.situacao;
  const d = c.destino;
  let copias: { nome: string; tamanho: number; em: string }[] | null = null;
  let erroLista: string | null = null;
  if (socio && c.configurada) {
    try {
      copias = (await api.listarCopias()).copias;
    } catch (erro) {
      if (!(erro instanceof ErroApi)) throw erro;
      erroLista = erro.message;
    }
  }
  return (
    <Secao titulo="Cópia externa do backup">
      <div className="flex flex-col gap-2 px-4 py-3 text-sm">
        <p>
          Se o servidor queimar ou for roubado, o backup que fica nele vai junto. A cópia externa manda, depois de cada backup, o banco e
          os documentos novos para fora do computador: uma pasta sincronizada com a nuvem (OneDrive, Google Drive, Dropbox), um HD externo,
          uma pasta de outro computador da rede (servidor reserva) ou um armazenamento S3. Tudo vai <strong>cifrado com a senha da cópia</strong>.
        </p>
        {!c.configurada ? <p className="text-atencao">Ainda não configurada.</p> : (
          <>
            <p>
              Destino: <span className="font-mono text-xs">{d?.tipo === "pasta" ? d.pasta : d ? `s3://${d.bucket}/${d.prefixo ?? ""}` : "—"}</span>
              {" · "}{c.ativo ? <span className="text-ok">envio automático ligado</span> : <span className="text-atencao">envio automático desligado</span>}
              {" · "}guarda as {c.manter} cópias do banco mais recentes
            </p>
            {s && (s.ok
              ? <p className="text-ok">Em dia ({ha(s.ultimoSucessoEm)}): último banco enviado {s.ultimoBanco ?? "—"}, {s.documentosEnviados ?? 0} documento(s) no destino{s.pendentes ? `, ${s.pendentes} ainda na fila` : ""}.</p>
              : <p className="text-critico">Falhou {ha(s.em)}: {s.erro}{s.ultimoSucessoEm ? ` (última cópia certa ${ha(s.ultimoSucessoEm)})` : ""}</p>)}
            {s?.verificacao && (
              <p className={`text-xs ${s.verificacao.ok ? "text-texto-suave" : "text-critico"}`}>
                Conferência mensal ({quando(s.verificacao.em)}): {s.verificacao.ok ? "a cópia no destino abre com a senha e é igual ao backup local." : s.verificacao.erro}
              </p>
            )}
            {socio && c.ativo && <FormAcao acao={copiarAgora} rotulo="Enviar agora" pendente="Enviando…" variante="secundario">{null}</FormAcao>}
          </>
        )}
      </div>

      {socio && (
        <details className="border-t border-borda px-4 py-3 text-sm" open={!c.configurada}>
          <summary className="cursor-pointer font-medium">{c.configurada ? "Mudar o destino ou a senha" : "Configurar"}</summary>
          <div className="mt-3 flex flex-col gap-4">
            <div className="grid gap-4 md:grid-cols-2">
              <FormAcao acao={configurarCopiaExterna} rotulo="Salvar pasta" pendente="Conferindo…" className="flex flex-col gap-3 rounded-md border border-borda p-3">
                <p className="font-medium">Numa pasta</p>
                <input type="hidden" name="tipo" value="pasta" />
                <div>
                  <label className={rotuloCampo} htmlFor="copia-pasta">Pasta</label>
                  <input id="copia-pasta" name="pasta" defaultValue={d?.tipo === "pasta" ? d.pasta : ""} placeholder="C:\Users\Escritorio\OneDrive\SciAdv" className={campo} required />
                  <p className="mt-1 text-xs text-texto-suave">Pasta do OneDrive/Google Drive/Dropbox, HD externo ou de outro computador (\\RESERVA\SciAdv).</p>
                </div>
                <CamposComuns c={c} id="pasta" />
              </FormAcao>
              <FormAcao acao={configurarCopiaExterna} rotulo="Salvar S3" pendente="Conferindo…" className="flex flex-col gap-3 rounded-md border border-borda p-3">
                <p className="font-medium">Num armazenamento S3</p>
                <input type="hidden" name="tipo" value="s3" />
                <CamposS3 id="copia-s3" atual={d?.tipo === "s3" ? d : null} temSegredo={d?.tipo === "s3" && Boolean(d.temSegredo)} />
                <CamposComuns c={c} id="s3" />
              </FormAcao>
            </div>
            {c.configurada && c.ativo && (
              <FormAcao acao={desligarCopiaExterna} rotulo="Desligar o envio automático" variante="perigo">{null}</FormAcao>
            )}
          </div>
        </details>
      )}

      {socio && c.configurada && (
        <details className="border-t border-borda px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium">Trazer uma cópia (computador novo ou servidor reserva)</summary>
          <div className="mt-2 flex flex-col gap-2">
            <p className="text-texto-suave">
              Num computador novo: instale o SciAdv, configure aqui o <strong>mesmo destino e a mesma senha</strong> com o envio automático
              desligado e escolha a cópia. O banco, os documentos e a chave dos anexos vêm juntos; depois, feche e abra o SciAdv.
              Tudo o que foi feito neste computador depois da cópia é desfeito.
            </p>
            {c.trazer && (
              <p className={c.trazer.ok === false ? "text-critico" : c.trazer.ok ? "text-ok" : "text-atencao"}>
                {c.trazer.arquivo}: {c.trazer.etapa}{c.trazer.erro ? ` ${c.trazer.erro}` : ""}
                {c.trazer.ok && ` ${c.trazer.documentos ?? 0} documento(s) trazido(s)${c.trazer.chaveImportada ? "; a chave dos anexos será importada ao abrir" : ""}.`}
              </p>
            )}
            {erroLista && <p className="text-critico">{erroLista}</p>}
            {copias && copias.length === 0 && <p className="text-texto-suave">Ainda não há cópias do banco no destino.</p>}
            {copias && copias.length > 0 && (
              <ul className="divide-y divide-borda rounded-md border border-borda">
                {copias.slice(0, 15).map((x) => (
                  <li key={x.nome} className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                    <span>{x.nome} · {tamanhoArquivo(x.tamanho)}</span>
                    <details className="text-xs">
                      <summary className="cursor-pointer text-texto-suave hover:text-critico">Trazer esta</summary>
                      <FormAcao acao={trazerCopia} rotulo="Trazer e agendar a restauração" variante="perigo" pendente="Começando…" className="mt-2 flex max-w-sm flex-col gap-2">
                        <input type="hidden" name="nome" value={x.nome} />
                        <label className={rotuloCampo} htmlFor={`trazer-${x.nome}`}>Digite RESTAURAR para confirmar</label>
                        <input id={`trazer-${x.nome}`} name="confirmacao" autoComplete="off" className={campo} />
                      </FormAcao>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
      )}
    </Secao>
  );
}

function CamposComuns({ c, id }: { c: SituacaoCopia; id: string }) {
  return (
    <>
      <div>
        <label className={rotuloCampo} htmlFor={`${id}-senha`}>Senha da cópia{c.configurada && " — em branco mantém a atual"}</label>
        <input id={`${id}-senha`} name="senha" type="password" minLength={12} autoComplete="new-password" className={campo} required={!c.configurada} />
      </div>
      <div>
        <label className={rotuloCampo} htmlFor={`${id}-senha2`}>Repita a senha</label>
        <input id={`${id}-senha2`} name="senhaConfirmacao" type="password" autoComplete="new-password" className={campo} />
        <p className="mt-1 text-xs text-texto-suave">Pelo menos 12 caracteres. <strong>Anote e guarde fora do computador</strong>: sem ela, ninguém (nem o suporte) abre a cópia.</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2"><input type="checkbox" name="ativo" defaultChecked={!c.configurada || c.ativo} /> Enviar automaticamente</label>
        <label className="flex items-center gap-2">Guardar
          <input name="manter" type="number" min={3} max={365} defaultValue={c.manter} aria-label="Quantas cópias do banco guardar" className={`${campo} w-20`} /> cópias
        </label>
      </div>
    </>
  );
}

export async function AnexosNaNuvem({ socio }: { socio: boolean }) {
  let a: SituacaoAnexos;
  try {
    a = await api.anexosNuvem();
  } catch (erro) {
    if (erro instanceof ErroApi) return null;
    throw erro;
  }
  if (!a.disponivel) return null;
  const s = a.situacao;
  const cfg = a.config;
  return (
    <Secao titulo="Anexos num armazenamento S3">
      <div className="flex flex-col gap-2 px-4 py-3 text-sm">
        <p>
          Para escritórios com muitos documentos: os anexos vão para um S3 (AWS, Backblaze B2, Cloudflare R2, Wasabi), já cifrados com a
          chave dos anexos. A pasta do servidor pode guardar só os recentes; os antigos são buscados no S3 quando alguém abre.
        </p>
        {!cfg ? <p className="text-texto-suave">Não configurado: os anexos ficam só na pasta do servidor.</p> : (
          <>
            <p>
              <span className="font-mono text-xs">s3://{cfg.bucket}/{cfg.prefixo}</span>{" · "}
              {cfg.ativo ? <span className="text-ok">ligado</span> : <span className="text-atencao">desligado (trazendo de volta para a pasta)</span>}
              {" · "}{cfg.manterLocalDias === null ? "a pasta local guarda todos" : `a pasta local guarda os dos últimos ${cfg.manterLocalDias} dias`}
            </p>
            {s && (s.ok
              ? <p className="text-texto-suave">{ha(s.em)}: {s.naNuvem} anexo(s) no S3, {s.soNaNuvem} só lá{s.pendentes ? `, ${s.pendentes} na fila` : ""}{s.trazidos ? `, ${s.trazidos} trazido(s) de volta` : ""}.</p>
              : <p className="text-critico">Falhou {ha(s.em)}: {s.erro}</p>)}
            {socio && (
              <div className="flex flex-wrap gap-3">
                {cfg.ativo && <FormAcao acao={anexosAgora} rotulo="Enviar agora" pendente="Enviando…" variante="secundario">{null}</FormAcao>}
                {cfg.ativo
                  ? <FormAcao acao={desligarAnexosNuvem} rotulo="Desligar (trazer tudo de volta)" variante="perigo">{null}</FormAcao>
                  : s?.soNaNuvem === 0 && <FormAcao acao={removerAnexosNuvem} rotulo="Remover a configuração" variante="secundario">{null}</FormAcao>}
              </div>
            )}
          </>
        )}
      </div>
      {socio && (
        <details className="border-t border-borda px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium">{cfg ? "Mudar a configuração" : "Configurar"}</summary>
          <FormAcao acao={configurarAnexosNuvem} rotulo="Conferir e ligar" pendente="Conferindo…" className="mt-3 flex flex-col gap-3">
            <CamposS3 id="anexos-s3" atual={cfg} temSegredo={Boolean(cfg)} />
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2"><input type="checkbox" name="liberar" defaultChecked={cfg?.manterLocalDias != null} /> Liberar espaço: apagar da pasta local os anexos com mais de</label>
              <input name="manterLocalDias" type="number" min={1} max={3650} defaultValue={cfg?.manterLocalDias ?? 30} aria-label="Dias na pasta local" className={`${campo} w-24`} /> dias
            </div>
            <p className="text-xs text-texto-suave">
              Recomendado: ligar o versionamento do bucket. Os anexos que ficam só no S3 não entram no backup local.
            </p>
          </FormAcao>
        </details>
      )}
    </Secao>
  );
}
