import { hostname } from "node:os";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import { cancelarRestauracao, capturarNome, salvarConfigEmail, salvarPreferencias, testarEmail, capturarOab, convidarDeNovo, criarNomeMonitorado, criarOab, editarNomeMonitorado, excluirNomeMonitorado, pedirBackup, restaurarBackup, criarUsuario, editarEscritorio, editarOab, editarUsuario, redefinirSenha, desligar2faDe, encerrarSessoesDe, salvarPermissoes, salvarPolitica, criarSala, editarSala, removerIa, salvarIa, testarIa, salvarConfigCobranca, testarCobranca, salvarLoginExterno, salvarConfigAssinatura, testarAssinatura, ligarAgendaExterna, sincronizarAgendaExterna, desligarAgendaExterna, criarDiario, mudarDiario, lerDiario } from "@/app/acoes";
import { AssinaturaAgenda } from "@/components/assinatura-agenda";
import { Aparencia } from "@/components/aparencia";
import { Celular } from "@/components/celular";
import { FormAcao, SelectSalva } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { api, ErroApi, type Escritorio, type Eu, type Oab, type ConfigEmail, type NomeMonitorado, type PermissaoPapel, type Permissao, type PoliticaSeguranca as PoliticaSegurancaT, type SegurancaPessoa, type PessoaEquipe, type PreferenciasNotificacao, type SituacaoBackups } from "@/lib/api";
import { dataBr, dataCurta, dataLocal, hora, papel, tamanhoArquivo } from "@/lib/formato";

export const metadata: Metadata = { title: "Configurações" };

const PAPEIS = ["socio_admin", "coordenador", "associado", "estagiario"];

export default function Configuracoes() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <h1 className="text-2xl font-semibold tracking-tight">Configurações</h1>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

async function Conteudo() {
  let eu: Eu, equipe: PessoaEquipe[], escritorio: Escritorio, oabs: Oab[];
  let seg: SegurancaPessoa[] = [];
  try {
    [eu, equipe, escritorio, oabs] = await Promise.all([api.eu(), api.equipe(), api.escritorio(), api.oabs()]);
    if (eu.papel === "socio_admin") seg = await api.segurancaEquipe();
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const socio = eu.papel === "socio_admin";
  const gestor = socio || eu.papel === "coordenador";
  const marco = (tipo: string) => escritorio.marcos_padrao.find((m) => m.tipo === tipo);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-borda bg-superficie px-4 py-3">
        <p className="text-sm">{eu.nome} · {eu.email} · {papel(eu.papel)}{eu.totpAtivo ? " · verificação em duas etapas ligada" : ""}</p>
        <Link href="/seguranca" className="rounded-md border border-borda px-3 py-1.5 text-sm hover:bg-fundo">Senha, duas etapas e sessões</Link>
      </div>

      <Secao titulo="Aparência">
        <Aparencia />
      </Secao>

      <Secao titulo="OABs monitoradas no DJEN" contagem={oabs.length}>
        <p className="px-4 pt-3 text-sm text-texto-suave">
          As publicações do Diário de Justiça Eletrônico Nacional para estas OABs chegam sozinhas à Central de Intimações:
          a busca automática roda a cada 6 horas para as OABs com monitoramento ligado e traz os últimos 7 dias.
        </p>
        {oabs.length === 0 ? <p className="px-4 py-3 text-sm text-texto-suave">Nenhuma OAB cadastrada.</p> : (
          <ul className="divide-y divide-borda">
            {oabs.map((o) => (
              <li key={o.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-medium"><span className="font-mono">{o.numero}/{o.uf}</span> · {o.nome_advogado}</p>
                  <p className="text-xs text-texto-suave">
                    {o.usuario ? `de ${o.usuario} · ` : ""}
                    {o.ultima_captura_em ? `última busca ${dataCurta(o.ultima_captura_em)} ${hora(o.ultima_captura_em)}` : "nunca buscada"}
                  </p>
                  {o.ultima_captura_resultado && <p className="text-xs text-texto-suave">{o.ultima_captura_resultado}</p>}
                </div>
                <div className="flex shrink-0 flex-wrap items-start gap-2">
                  {gestor ? (
                    <SelectSalva acao={editarOab} id={o.id} nome="monitorar" rotulo="Monitoramento" valor={String(o.monitorar)}
                                 opcoes={[{ valor: "true", rotulo: "Monitoramento ligado" }, { valor: "false", rotulo: "Desligado" }]} />
                  ) : (
                    <span className="text-xs text-texto-suave">{o.monitorar ? "monitoramento ligado" : "desligado"}</span>
                  )}
                  <FormAcao acao={capturarOab} rotulo="Buscar agora" pendente="Buscando no DJEN…" variante="secundario" className="flex max-w-xs flex-col items-end gap-1">
                    <input type="hidden" name="id" value={o.id} />
                  </FormAcao>
                  {gestor && <Link href={`/processos/importar?oab=${o.id}`} className="rounded-md border border-borda px-3 py-2 text-sm hover:bg-fundo">Importar processos</Link>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {gestor && (
          <details className="border-t border-borda px-4 py-3">
            <summary className="cursor-pointer text-sm font-medium text-destaque">+ Cadastrar OAB</summary>
            <div className="mt-3">
              <FormAcao acao={criarOab} rotulo="Cadastrar" limparAoSalvar className="grid gap-3 sm:grid-cols-4">
                <div>
                  <label className={rotuloCampo} htmlFor="o-numero">Número *</label>
                  <input id="o-numero" name="numero" required inputMode="numeric" placeholder="123456" className={campo} />
                </div>
                <div>
                  <label className={rotuloCampo} htmlFor="o-uf">UF *</label>
                  <input id="o-uf" name="uf" required maxLength={2} placeholder="MG" className={`${campo} uppercase`} />
                </div>
                <div className="sm:col-span-2">
                  <label className={rotuloCampo} htmlFor="o-nome">Nome do advogado *</label>
                  <input id="o-nome" name="nomeAdvogado" required className={campo} />
                </div>
                <div className="sm:col-span-2">
                  <label className={rotuloCampo} htmlFor="o-usuario">Pessoa da equipe (recebe os alertas)</label>
                  <select id="o-usuario" name="usuarioId" defaultValue="" className={campo}>
                    <option value="">Ninguém (avisa sócios e coordenação)</option>
                    {equipe.filter((p) => p.ativo).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                  </select>
                </div>
              </FormAcao>
            </div>
          </details>
        )}
      </Secao>

      <Suspense fallback={null}>
        <NomesMonitorados gestor={gestor} />
      </Suspense>
      <Suspense fallback={null}>
        <DiariosComplementares gestor={gestor} />
      </Suspense>

      <Secao titulo="Escritório">
        <div className="px-4 py-3">
          {socio ? (
            <FormAcao acao={editarEscritorio} rotulo="Salvar" className="grid gap-3 sm:grid-cols-4">
              <div className="sm:col-span-2">
                <label className={rotuloCampo} htmlFor="nome">Nome do escritório</label>
                <input id="nome" name="nome" defaultValue={escritorio.nome} className={campo} />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="cidade">Cidade (para os documentos)</label>
                <input id="cidade" name="cidade" defaultValue={escritorio.cidade ?? ""} placeholder="Belo Horizonte" className={campo} />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="uf">UF</label>
                <input id="uf" name="uf" maxLength={2} defaultValue={escritorio.uf ?? ""} placeholder="MG" className={`${campo} uppercase`} />
              </div>
              <p className="text-sm text-texto-suave sm:col-span-4">
                Marcos internos criados para todo prazo fatal, em dias úteis antes do vencimento:
              </p>
              <div>
                <label className={rotuloCampo} htmlFor="minuta">Minuta (D-)</label>
                <input id="minuta" name="minuta" type="number" min={0} max={30} defaultValue={marco("minuta")?.dias_antes ?? 4} className={campo} />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="revisao">Revisão (D-)</label>
                <input id="revisao" name="revisao" type="number" min={0} max={30} defaultValue={marco("revisao")?.dias_antes ?? 2} className={campo} />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="protocolo">Protocolo (D-)</label>
                <input id="protocolo" name="protocolo" type="number" min={0} max={30} defaultValue={marco("protocolo")?.dias_antes ?? 1} className={campo} />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="horaProtocolo">Protocolo até</label>
                <input id="horaProtocolo" name="horaProtocolo" type="time" defaultValue={marco("protocolo")?.hora_limite ?? "16:00"} className={campo} />
              </div>
              <div className="sm:col-span-4">
                <label className={rotuloCampo} htmlFor="escalonarMinutos">Alerta crítico sem ciência sobe para coordenação e sócios depois de (minutos)</label>
                <input id="escalonarMinutos" name="escalonarMinutos" type="number" min={1} max={4320} defaultValue={escritorio.escalonar_minutos} className={`${campo} sm:w-40`} />
              </div>
            </FormAcao>
          ) : (
            <div className="text-sm">
              <p>{escritorio.nome}</p>
              <p className="mt-1 text-texto-suave">
                Marcos internos: minuta D-{marco("minuta")?.dias_antes}, revisão D-{marco("revisao")?.dias_antes},
                protocolo D-{marco("protocolo")?.dias_antes} até {marco("protocolo")?.hora_limite}. Só sócio administrador altera.
              </p>
            </div>
          )}
        </div>
      </Secao>

      <Secao titulo="Equipe" contagem={equipe.filter((p) => p.ativo).length}>
        <ul className="divide-y divide-borda">
          {equipe.map((p) => (
            <li key={p.id} className={`flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between ${p.ativo ? "" : "opacity-60"}`}>
              <div className="min-w-0">
                <p className="text-sm font-medium">{p.nome}{p.eu ? " (você)" : ""}{!p.ativo && " · desativado"}</p>
                <p className="text-xs text-texto-suave">
                  {p.email} · último acesso {p.ultimo_acesso_em ? dataBr(p.ultimo_acesso_em) : "nunca"}
                  {seg.find((x) => x.usuario_id === p.id)?.totp_ativo && <span className="ml-1 text-ok">· duas etapas ligada</span>}
                </p>
                {p.ativo && !p.tem_senha && (
                  <p className="mt-0.5 text-xs text-atencao">
                    {p.convite_expira_em ? `Convite pendente, vale até ${dataBr(dataLocal(p.convite_expira_em))}` : "Ainda sem senha: gere um convite"}
                  </p>
                )}
              </div>
              {socio && !p.eu ? (
                <div className="flex flex-wrap items-start gap-2">
                  <SelectSalva acao={editarUsuario} id={p.id} nome="papel" rotulo="Papel" valor={p.papel}
                               opcoes={PAPEIS.map((x) => ({ valor: x, rotulo: papel(x) }))} />
                  <SelectSalva acao={editarUsuario} id={p.id} nome="ativo" rotulo="Situação" valor={String(p.ativo)}
                               opcoes={[{ valor: "true", rotulo: "Ativo" }, { valor: "false", rotulo: "Desativado" }]} />
                  <details>
                    <summary className="cursor-pointer text-xs text-destaque">{p.tem_senha ? "Novo convite" : "Gerar convite"}</summary>
                    <div className="mt-2 w-72">
                      <FormAcao acao={convidarDeNovo} rotulo="Gerar código" pendente="Gerando…" variante="secundario">
                        <input type="hidden" name="id" value={p.id} />
                        <p className="text-xs text-texto-suave">A pessoa entra com o e-mail e o código (tela de entrada → &quot;Recebi um convite&quot;) e cria a própria senha. Serve também para quem esqueceu a senha.</p>
                      </FormAcao>
                    </div>
                  </details>
                  <details>
                    <summary className="cursor-pointer text-xs text-destaque">Acesso</summary>
                    <div className="mt-2 flex w-72 flex-col gap-2">
                      <FormAcao acao={encerrarSessoesDe} rotulo="Encerrar sessões abertas" pendente="Encerrando…" variante="secundario">
                        <input type="hidden" name="id" value={p.id} />
                      </FormAcao>
                      {seg.find((x) => x.usuario_id === p.id)?.totp_ativo && (
                        <FormAcao acao={desligar2faDe} rotulo="Desligar duas etapas (perdeu o celular)" pendente="Desligando…" variante="perigo">
                          <input type="hidden" name="id" value={p.id} />
                        </FormAcao>
                      )}
                    </div>
                  </details>
                  <details>
                    <summary className="cursor-pointer text-xs text-destaque">Nova senha</summary>
                    <div className="mt-2 w-64">
                      <FormAcao acao={redefinirSenha} rotulo="Definir" limparAoSalvar>
                        <input type="hidden" name="id" value={p.id} />
                        <input name="senha" type="text" minLength={8} required placeholder="Nova senha" className={campo} aria-label={`Nova senha para ${p.nome}`} />
                      </FormAcao>
                    </div>
                  </details>
                </div>
              ) : (
                <span className="text-xs text-texto-suave">{papel(p.papel)}</span>
              )}
            </li>
          ))}
        </ul>
        {socio && (
          <details className="border-t border-borda px-4 py-3">
            <summary className="cursor-pointer text-sm font-medium text-destaque">+ Cadastrar pessoa</summary>
            <div className="mt-3">
              <FormAcao acao={criarUsuario} rotulo="Cadastrar" limparAoSalvar className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={rotuloCampo} htmlFor="n-nome">Nome *</label>
                  <input id="n-nome" name="nome" required className={campo} />
                </div>
                <div>
                  <label className={rotuloCampo} htmlFor="n-email">E-mail (login) *</label>
                  <input id="n-email" name="email" type="email" required className={campo} />
                </div>
                <div>
                  <label className={rotuloCampo} htmlFor="n-papel">Papel</label>
                  <select id="n-papel" name="papel" defaultValue="associado" className={campo}>
                    {PAPEIS.map((x) => <option key={x} value={x}>{papel(x)}</option>)}
                  </select>
                </div>
                <div>
                  <label className={rotuloCampo} htmlFor="n-senha">Senha inicial (opcional)</label>
                  <input id="n-senha" name="senha" type="text" minLength={8} placeholder="Em branco: gera um código de convite" className={campo} />
                </div>
              </FormAcao>
            </div>
          </details>
        )}
        {!socio && <p className="border-t border-borda px-4 py-3 text-xs text-texto-suave">Só sócio administrador cadastra pessoas e muda papéis.</p>}
      </Secao>
      {socio && (
        <Suspense fallback={null}>
          <PoliticaSeguranca />
          <LoginExterno socio={socio} />
          <Permissoes />
        </Suspense>
      )}
      <Suspense fallback={null}>
        <Notificacoes />
      </Suspense>
      <Suspense fallback={null}>
        <AgendaExterna />
      </Suspense>
      <Suspense fallback={null}>
        <CelularSecao />
      </Suspense>
      {gestor && (
        <Suspense fallback={null}>
          <AssistenteIa socio={socio} />
        </Suspense>
      )}
      {gestor && (
        <Suspense fallback={null}>
          <Cobranca socio={socio} />
        </Suspense>
      )}
      {gestor && (
        <Suspense fallback={null}>
          <AssinaturaEletronica socio={socio} />
        </Suspense>
      )}
      <Suspense fallback={null}>
        <Salas gestor={gestor} />
      </Suspense>
      {gestor && (
        <Suspense fallback={null}>
          <EmailEscritorio />
        </Suspense>
      )}
      <RedeDoEscritorio />
      {gestor && <Backups socio={socio} />}
    </>
  );
}

/** Modo do app de desktop e endereço que os outros computadores usam (vem do processo principal). */
function RedeDoEscritorio() {
  const modo = process.env.SCIADV_MODO;
  if (!modo) return null; // modo de desenvolvimento ou navegador
  const enderecos = (process.env.SCIADV_ENDERECOS_REDE ?? "").split(",").filter(Boolean);
  return (
    <Secao titulo="Rede do escritório">
      <div className="flex flex-col gap-2 px-4 py-3 text-sm">
        {modo === "servidor" ? (
          <>
            <p>Os dados do escritório ficam no computador <strong>{hostname()}</strong>, o servidor do escritório. Para conectar outro
              computador, abra o SciAdv nele, escolha &quot;Conectar ao servidor do escritório&quot; e use <em>Procurar na rede</em> ou digite:</p>
            <ul className="flex flex-col gap-1">
              {enderecos.map((e) => <li key={e} className="font-mono text-base">{e.replace("http://", "")}</li>)}
            </ul>
            <p className="text-xs text-texto-suave">O servidor precisa ficar ligado com o SciAdv aberto (ao fechar a janela, ele continua perto do relógio).</p>
          </>
        ) : modo === "local" ? (
          <p>Este computador usa o SciAdv <strong>sozinho</strong>. Para a equipe compartilhar os dados, escolha um computador para ser o
            servidor: no ícone do SciAdv perto do relógio, use &quot;Mudar o modo de conexão&quot;.</p>
        ) : null}
        <p className="text-xs text-texto-suave">Versão {process.env.SCIADV_VERSAO ?? "—"}</p>
      </div>
    </Secao>
  );
}

async function Backups({ socio }: { socio: boolean }) {
  let b: SituacaoBackups;
  try {
    b = await api.backups();
  } catch (erro) {
    if (erro instanceof ErroApi) return null;
    throw erro;
  }
  if (!b.disponivel) return null;
  const quando = (iso: string) => `${dataBr(dataLocal(iso))} às ${hora(iso)}`;
  return (
    <Secao titulo="Backup" contagem={b.backups.length}>
      <div className="flex flex-col gap-2 border-b border-borda px-4 py-3 text-sm">
        <p>
          Cópia automática diária do banco e dos documentos; ficam as 14 mais recentes, além das feitas à mão.
          {b.situacao && (b.situacao.erro
            ? <span className="text-critico"> Última tentativa falhou em {quando(b.situacao.em)}: {b.situacao.erro}</span>
            : <> Último backup: <strong>{quando(b.situacao.em)}</strong>.</>)}
        </p>
        <p className="text-xs text-texto-suave">Pasta: <span className="font-mono">{b.pasta}</span>. Para proteger contra perda do computador, copie essa pasta para um HD externo ou para a nuvem (OneDrive, Google Drive).</p>
        {b.restauracaoPendente && (
          <div className="rounded-md bg-atencao-fundo px-3 py-2 text-atencao">
            Restauração do backup de {b.restauracaoPendente.arquivo} agendada: feche o SciAdv (ícone perto do relógio → Sair) e abra de novo.
            {socio && <FormAcao acao={cancelarRestauracao} rotulo="Cancelar restauração" variante="secundario" className="mt-2">{null}</FormAcao>}
          </div>
        )}
        {b.ultimaRestauracao && <p className="text-xs text-texto-suave">Última restauração: {b.ultimaRestauracao.arquivo} em {quando(b.ultimaRestauracao.em)}.</p>}
        <FormAcao acao={pedirBackup} rotulo={b.pedidoPendente ? "Backup em andamento…" : "Fazer backup agora"} pendente="Pedindo…" variante="secundario">{null}</FormAcao>
      </div>
      {b.backups.length === 0 ? <p className="px-4 py-3 text-sm text-texto-suave">O primeiro backup automático sai em alguns minutos.</p> : (
        <ul className="divide-y divide-borda">
          {b.backups.map((x) => (
            <li key={x.nome} className="flex flex-col gap-1 px-4 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between">
              <span>{quando(x.em)} · {tamanhoArquivo(x.tamanho)}{x.manual && <span className="ml-2 rounded bg-fundo px-1.5 py-0.5 text-[11px] text-texto-suave">feito à mão</span>}</span>
              {socio && (
                <details className="text-xs">
                  <summary className="cursor-pointer text-texto-suave hover:text-critico">Restaurar este</summary>
                  <div className="mt-2 max-w-sm">
                    <FormAcao acao={restaurarBackup} rotulo="Agendar restauração" variante="perigo" pendente="Agendando…">
                      <input type="hidden" name="nome" value={x.nome} />
                      <p className="text-texto-suave">Tudo o que foi feito depois deste backup será desfeito. A situação atual fica guardada numa pasta separada, por segurança.</p>
                      <label className={rotuloCampo} htmlFor={`conf-${x.nome}`}>Digite RESTAURAR para confirmar</label>
                      <input id={`conf-${x.nome}`} name="confirmacao" autoComplete="off" className={campo} />
                    </FormAcao>
                  </div>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </Secao>
  );
}

/** Nomes monitorados no DJEN (backlog 44): advogado sem OAB, sociedade e clientes como parte. */
async function NomesMonitorados({ gestor }: { gestor: boolean }) {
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

/** Preferências de aviso de cada pessoa (backlog 93) e o resumo diário por e-mail (91). */
async function Notificacoes() {
  let p: PreferenciasNotificacao;
  try {
    p = await api.preferencias();
  } catch {
    return null;
  }
  return (
    <Secao titulo="Notificações">
      <div className="px-4 py-3">
        <FormAcao acao={salvarPreferencias} rotulo="Salvar preferências" className="grid gap-3 sm:grid-cols-4">
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="notificarWindows" defaultChecked={p.notificar_windows} /> Aviso do Windows (canto da tela), mesmo minimizado</label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="som" defaultChecked={p.som} /> Tocar um bipe</label>
          <div className="sm:col-span-2">
            <label className={rotuloCampo} htmlFor="nt-nivel">Avisar a partir de</label>
            <select id="nt-nivel" name="nivelMinimo" defaultValue={p.nivel_minimo} className={campo}>
              <option value="critico">Só crítico (prazo hoje, vencido)</option>
              <option value="alto">Alto (prazos, revisões, intimações novas)</option>
              <option value="medio">Médio (tarefas, lembretes)</option>
              <option value="informativo">Tudo, inclusive comentários</option>
            </select>
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="nt-si">Silêncio das</label>
            <input id="nt-si" name="silencioInicio" type="time" defaultValue={p.silencio_inicio ?? ""} className={campo} />
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="nt-sf">até</label>
            <input id="nt-sf" name="silencioFim" type="time" defaultValue={p.silencio_fim ?? ""} className={campo} />
          </div>
          <p className="text-xs text-texto-suave sm:col-span-4">Alerta crítico (prazo fatal hoje ou vencido) avisa sempre, inclusive no horário de silêncio.</p>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="emailDiario" defaultChecked={p.email_diario} disabled={!p.emailConfigurado} /> Resumo do dia por e-mail ({p.email})
          </label>
          <div>
            <label className={rotuloCampo} htmlFor="nt-eh">Às</label>
            <input id="nt-eh" name="emailHora" type="time" defaultValue={p.email_hora} className={campo} />
          </div>
          <p className="text-xs text-texto-suave sm:col-span-4">
            {p.emailConfigurado
              ? <>Prazos vencidos, de hoje e dos próximos 3 dias, sua agenda e tarefas, de segunda a sexta.{p.email_enviado_em ? ` Último envio: ${dataBr(p.email_enviado_em)}.` : ""}</>
              : "O e-mail do escritório ainda não foi configurado por um sócio ou pela coordenação."}
          </p>
        </FormAcao>
        {p.emailConfigurado && (
          <div className="mt-3">
            <FormAcao acao={testarEmail} rotulo="Enviar prévia do meu resumo" pendente="Enviando…" variante="secundario" className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="resumo" value="sim" />
            </FormAcao>
          </div>
        )}
      </div>
    </Secao>
  );
}

/** Servidor de e-mail do escritório (só gestão). A senha nunca volta para a tela. */
async function EmailEscritorio() {
  let cfg: ConfigEmail | null;
  try {
    cfg = await api.configEmail();
  } catch {
    return null;
  }
  return (
    <Secao titulo="E-mail do escritório">
      <div className="px-4 py-3">
        <p className="mb-3 text-sm text-texto-suave">
          Conta usada para enviar os resumos diários. Gmail e Microsoft 365 pedem uma &quot;senha de app&quot; (gerada na conta), não a senha normal.
          Exemplos: Gmail smtp.gmail.com porta 587; Outlook/365 smtp.office365.com porta 587; com &quot;conexão segura direta&quot;, porta 465.
        </p>
        <FormAcao acao={salvarConfigEmail} rotulo="Salvar" className="grid gap-3 sm:grid-cols-6">
          <div className="sm:col-span-3">
            <label className={rotuloCampo} htmlFor="em-host">Servidor SMTP *</label>
            <input id="em-host" name="host" required defaultValue={cfg?.host ?? ""} placeholder="smtp.gmail.com" className={campo} />
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="em-porta">Porta *</label>
            <input id="em-porta" name="porta" required inputMode="numeric" defaultValue={cfg?.porta ?? 587} className={campo} />
          </div>
          <label className="flex items-end gap-2 pb-2 text-sm sm:col-span-2"><input type="checkbox" name="seguro" defaultChecked={cfg?.seguro ?? false} /> Conexão segura direta (465)</label>
          <div className="sm:col-span-3">
            <label className={rotuloCampo} htmlFor="em-user">Usuário</label>
            <input id="em-user" name="usuario" defaultValue={cfg?.usuario ?? ""} autoComplete="off" className={campo} />
          </div>
          <div className="sm:col-span-3">
            <label className={rotuloCampo} htmlFor="em-senha">Senha {cfg?.tem_senha ? "(guardada; deixe em branco para manter)" : ""}</label>
            <input id="em-senha" name="senha" type="password" autoComplete="new-password" className={campo} />
          </div>
          <div className="sm:col-span-4">
            <label className={rotuloCampo} htmlFor="em-rem">Remetente *</label>
            <input id="em-rem" name="remetente" required defaultValue={cfg?.remetente ?? ""} placeholder="SciAdv <prazos@seuescritorio.com.br>" className={campo} />
          </div>
          <label className="flex items-end gap-2 pb-2 text-sm sm:col-span-2"><input type="checkbox" name="ativo" defaultChecked={cfg?.ativo ?? true} /> Envio ligado</label>
        </FormAcao>
        {cfg && (
          <div className="mt-3 flex flex-col gap-1">
            <FormAcao acao={testarEmail} rotulo="Enviar e-mail de teste" pendente="Enviando…" variante="secundario" className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="resumo" value="nao" />
            </FormAcao>
            {cfg.ultimo_teste_em && <p className="text-xs text-texto-suave">Último teste em {dataBr(dataLocal(cfg.ultimo_teste_em))}: {cfg.ultimo_teste_resultado}</p>}
          </div>
        )}
      </div>
    </Secao>
  );
}

const NOMES_PERMISSAO: Record<Permissao, [string, string]> = {
  financeiro: ["Financeiro", "ver e lançar honorários, contratos e despesas"],
  dar_baixa: ["Dar baixa em prazo", "com comprovante de protocolo (sem comprovante é sempre só sócio ou coordenação)"],
  triar_intimacoes: ["Triar intimações", "dar ciência, vincular e agendar audiência pela intimação"],
  excluir: ["Excluir", "documentos, partes e vínculos entre processos"],
  sigilo: ["Sigilo de processo", "definir quem enxerga um processo sigiloso"],
  auditoria: ["Ver a auditoria", "quem fez o quê e quando"],
  relatorios: ["Painel da gestão", "produtividade da equipe, carteira por área e indicadores de êxito"],
};
const PAPEIS_CONFIG = ["coordenador", "associado", "estagiario"] as const;

/** Perfis de permissão por papel (backlog 16). Sócio administrador sempre pode tudo. */
async function Permissoes() {
  let linhas: PermissaoPapel[];
  try {
    linhas = await api.permissoes();
  } catch {
    return null;
  }
  const pode = (pa: string, pe: string) => linhas.some((l) => l.papel === pa && l.permissao === pe && l.permitido);
  return (
    <Secao titulo="Perfis de permissão">
      <div className="px-4 py-3">
        <p className="mb-3 text-sm text-texto-suave">O que cada papel pode fazer. Sócio administrador pode tudo e não é afetado.</p>
        <FormAcao acao={salvarPermissoes} rotulo="Salvar permissões" className="flex flex-col gap-3">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-texto-suave">
                  <th className="py-1 pr-3 font-normal">Permissão</th>
                  {PAPEIS_CONFIG.map((pa) => <th key={pa} className="px-2 py-1 text-center font-normal">{papel(pa)}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-borda">
                {(Object.keys(NOMES_PERMISSAO) as Permissao[]).map((pe) => (
                  <tr key={pe}>
                    <td className="py-2 pr-3">
                      <p>{NOMES_PERMISSAO[pe][0]}</p>
                      <p className="text-xs text-texto-suave">{NOMES_PERMISSAO[pe][1]}</p>
                    </td>
                    {PAPEIS_CONFIG.map((pa) => (
                      <td key={pa} className="px-2 py-2 text-center">
                        <input type="checkbox" name="permitida" value={`${pa}:${pe}`} defaultChecked={pode(pa, pe)}
                               aria-label={`${NOMES_PERMISSAO[pe][0]}: ${papel(pa)}`} className="h-4 w-4" />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </FormAcao>
      </div>
    </Secao>
  );
}

/** Política de senha, 2FA e inatividade do escritório (backlog 18 e 22). */
async function PoliticaSeguranca() {
  let p: PoliticaSegurancaT;
  try {
    p = await api.politica();
  } catch {
    return null;
  }
  return (
    <Secao titulo="Política de segurança">
      <div className="px-4 py-3">
        <FormAcao acao={salvarPolitica} rotulo="Salvar política" className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className={rotuloCampo} htmlFor="ps-min">Senha com no mínimo (caracteres)</label>
            <input id="ps-min" name="senhaMinima" type="number" min={8} max={64} defaultValue={p.senha_minima} className={campo} />
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="ps-val">Trocar a senha a cada (dias)</label>
            <input id="ps-val" name="senhaValidadeDias" type="number" min={30} max={365} defaultValue={p.senha_validade_dias ?? ""} placeholder="Nunca" className={campo} />
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="ps-ina">Encerrar sessão parada há (minutos)</label>
            <input id="ps-ina" name="inatividadeMinutos" type="number" min={5} max={480} defaultValue={p.inatividade_minutos ?? ""} placeholder="Não encerrar" className={campo} />
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" name="senhaVariada" defaultChecked={p.senha_variada} /> Senha precisa ter letras e números</label>
          <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" name="exigir2fa" defaultChecked={p.exigir_2fa} /> Verificação em duas etapas obrigatória para todos (quem não tiver é levado a ligar no próximo acesso)</label>
          <p className="text-xs text-texto-suave sm:col-span-3">A regra de senha vale para as próximas trocas. Senha vencida leva a pessoa à tela &quot;Minha segurança&quot; até trocar.</p>
          <div className="sm:col-span-3">
            <label className={rotuloCampo} htmlFor="ps-fora">Acesso de fora do escritório (celular, casa, fórum)</label>
            <select id="ps-fora" name="acessoExterno" defaultValue={p.acesso_externo} className={`${campo} max-w-md`}>
              <option value="bloqueado">Desligado: só na rede do escritório</option>
              <option value="com_2fa">Só para quem tem verificação em duas etapas (recomendado)</option>
              <option value="liberado">Liberado para todos</option>
            </select>
          </div>
        </FormAcao>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-medium text-destaque">Como acessar de fora do escritório</summary>
          <div className="mt-2 flex flex-col gap-2 text-texto-suave">
            <p>O SciAdv continua no computador servidor; um túnel seguro leva até ele, sem abrir portas no roteador. O servidor tem uma
              porta própria para isso, <span className="font-mono">47801</span>, que marca todo acesso como &quot;de fora&quot;.</p>
            <p><strong className="text-texto">Tailscale (recomendado)</strong>: instale o Tailscale (tailscale.com) no servidor e no celular ou notebook de cada
              pessoa, todos na mesma conta do escritório. No servidor, abra o Prompt de Comando e rode <span className="font-mono">tailscale serve --bg 47801</span>.
              O endereço fica como <span className="font-mono">https://nome-do-servidor.sua-rede.ts.net</span>. Só quem está na rede do Tailscale do escritório alcança.</p>
            <p><strong className="text-texto">Cloudflare Tunnel</strong>: para um endereço próprio (ex.: sciadv.seuescritorio.com.br), crie um túnel no painel da
              Cloudflare apontando para <span className="font-mono">http://localhost:47801</span> e instale o conector no servidor. Fica aberto na internet:
              use com a opção &quot;só com verificação em duas etapas&quot;.</p>
          </div>
        </details>
      </div>
    </Secao>
  );
}

/** Login com Google ou Microsoft (backlog 21): o escritório registra o app e cola aqui os dados. */
async function LoginExterno({ socio }: { socio: boolean }) {
  const cfg = await api.configLoginExterno().catch(() => null);
  if (!cfg) return null;
  const h = await headers();
  const retorno = `${h.get("x-forwarded-proto")?.split(",")[0] || "http"}://${h.get("x-forwarded-host") ?? h.get("host")}/entrar/externo/retorno`;
  return (
    <Secao titulo="Login com Google ou Microsoft">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          A equipe entra com a conta Google (Workspace) ou Microsoft 365 do escritório, sem outra senha. Só entra quem tem o mesmo e-mail
          de uma pessoa ativa da equipe; quem tem verificação em duas etapas no SciAdv digita o código depois.
        </p>
        <p>Situação: Google {cfg.google ? <strong>ligado</strong> : "desligado"} · Microsoft {cfg.microsoft ? <strong>ligado</strong> : "desligado"}</p>
        <div className="rounded-md bg-fundo px-3 py-2 text-xs">
          <p>Endereço de retorno para cadastrar no Google Cloud (credencial &quot;Aplicativo da Web&quot;) e no Microsoft Entra (plataforma &quot;Web&quot;):</p>
          <p className="mt-1 break-all font-mono">{retorno}</p>
          <p className="mt-1 text-texto-suave">O Google e a Microsoft só aceitam endereço com https (pelo túnel de acesso externo) ou http://localhost.
            Cadastre o endereço de cada forma de acesso que a equipe usa.</p>
        </div>
        {socio ? (
          <FormAcao acao={salvarLoginExterno} rotulo="Salvar">
            <div className="grid gap-3 sm:grid-cols-6">
              <div className="sm:col-span-3">
                <label className={rotuloCampo} htmlFor="lx-gid">Google: ID do cliente</label>
                <input id="lx-gid" name="googleClientId" defaultValue={cfg.googleClientId ?? ""} placeholder="....apps.googleusercontent.com" className={`${campo} font-mono`} />
              </div>
              <div className="sm:col-span-3">
                <label className={rotuloCampo} htmlFor="lx-gs">Google: chave secreta {cfg.google ? "(em branco: mantém)" : ""}</label>
                <input id="lx-gs" name="googleSegredo" type="password" autoComplete="off" className={`${campo} font-mono`} />
              </div>
              <div className="sm:col-span-2">
                <label className={rotuloCampo} htmlFor="lx-mid">Microsoft: ID do aplicativo</label>
                <input id="lx-mid" name="microsoftClientId" defaultValue={cfg.microsoftClientId ?? ""} placeholder="00000000-0000-..." className={`${campo} font-mono`} />
              </div>
              <div className="sm:col-span-2">
                <label className={rotuloCampo} htmlFor="lx-ms">Microsoft: segredo do cliente {cfg.microsoft ? "(em branco: mantém)" : ""}</label>
                <input id="lx-ms" name="microsoftSegredo" type="password" autoComplete="off" className={`${campo} font-mono`} />
              </div>
              <div className="sm:col-span-2">
                <label className={rotuloCampo} htmlFor="lx-mt">Microsoft: ID do locatário</label>
                <input id="lx-mt" name="microsoftTenant" defaultValue={cfg.microsoftTenant} className={`${campo} font-mono`} />
              </div>
            </div>
            <p className="text-xs text-texto-suave">Para desligar, apague o ID e salve. Na Microsoft, use o ID do locatário do escritório (mais seguro que &quot;organizations&quot;).</p>
          </FormAcao>
        ) : (
          <p className="text-xs text-texto-suave">Só o sócio administrador configura.</p>
        )}
      </div>
    </Secao>
  );
}

/** Link da agenda para o Outlook (backlog 71). */
async function AgendaExterna() {
  const [a, ligadas] = await Promise.all([api.assinatura().catch(() => null), api.agendasExternas().catch(() => [])]);
  if (!a) return null;
  return (
    <Secao titulo="Minha agenda no Google e no Outlook">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="font-medium">Do Google ou do Outlook para o SciAdv</p>
        <p className="text-texto-suave">
          Seus compromissos de lá aparecem na Agenda do SciAdv (em verde-azulado, só para você) e contam como horário ocupado
          quando alguém procura um horário livre para a equipe. O SciAdv lê a agenda a cada 30 minutos.
        </p>
        <ul className="list-disc pl-5 text-xs text-texto-suave">
          <li><strong>Google Agenda</strong>: no computador, Configurações › clique na sua agenda › Integrar agenda › copie o &quot;Endereço secreto no formato iCal&quot;.</li>
          <li><strong>Outlook / Microsoft 365</strong>: no Outlook na web, Configurações › Calendário › Calendários compartilhados › Publicar um calendário (&quot;Pode ver todos os detalhes&quot;) › copie o link ICS.</li>
        </ul>
        {ligadas.length > 0 && (
          <ul className="divide-y divide-borda rounded-md border border-borda">
            {ligadas.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span>
                  <span className="font-medium">{g.nome}</span>
                  <span className="text-xs text-texto-suave">
                    {" · "}{g.eventos} compromisso(s){g.ultima_sync_em ? ` · lida em ${dataCurta(g.ultima_sync_em)} ${hora(g.ultima_sync_em)}` : ""}
                  </span>
                  {g.erro && <span className="block text-xs text-critico">{g.erro}</span>}
                </span>
                <span className="flex items-center gap-2 text-xs">
                  <FormAcao acao={sincronizarAgendaExterna} rotulo="Atualizar agora" pendente="Lendo…" variante="secundario" className="flex items-center gap-2">
                    <input type="hidden" name="id" value={g.id} />
                  </FormAcao>
                  <FormAcao acao={desligarAgendaExterna} rotulo="Desligar" pendente="Desligando…" variante="perigo" className="flex items-center gap-2">
                    <input type="hidden" name="id" value={g.id} />
                  </FormAcao>
                </span>
              </li>
            ))}
          </ul>
        )}
        <FormAcao acao={ligarAgendaExterna} rotulo="Ligar agenda" pendente="Lendo a agenda…" limparAoSalvar>
          <div className="grid gap-3 sm:grid-cols-6">
          <div className="sm:col-span-2">
            <label className={rotuloCampo} htmlFor="ag-provedor">Agenda</label>
            <select id="ag-provedor" name="provedor" defaultValue="google" className={campo}>
              <option value="google">Google Agenda</option>
              <option value="outlook">Outlook / Microsoft 365</option>
              <option value="outro">Outra (iCal)</option>
            </select>
          </div>
          <div className="sm:col-span-4">
            <label className={rotuloCampo} htmlFor="ag-url">Endereço secreto (iCal / ICS)</label>
            <input id="ag-url" name="url" type="password" autoComplete="off" required placeholder="https://calendar.google.com/calendar/ical/.../basic.ics" className={`${campo} font-mono`} />
          </div>
          </div>
        </FormAcao>
        <p className="mt-2 font-medium">Do SciAdv para o Outlook</p>
        <AssinaturaAgenda ativa={a.ativa} />
      </div>
    </Secao>
  );
}

/** Diários fora do DJEN (backlog 45): diário oficial do estado ou do município, lido em PDF. */
async function DiariosComplementares({ gestor }: { gestor: boolean }) {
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

/** Salas do escritório para reservar nos compromissos (backlog 74). */
async function Salas({ gestor }: { gestor: boolean }) {
  const salas = await api.salas().catch(() => null);
  if (!salas) return null;
  return (
    <Secao titulo="Salas do escritório" contagem={salas.filter((x) => x.ativa).length}>
      {salas.length > 0 && (
        <ul className="divide-y divide-borda">
          {salas.map((x) => (
            <li key={x.id} className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm ${x.ativa ? "" : "opacity-60"}`}>
              <span>{x.nome}{x.capacidade ? <span className="text-xs text-texto-suave"> · {x.capacidade} lugares</span> : null}{!x.ativa && " · desativada"}</span>
              {gestor && (
                <SelectSalva acao={editarSala} id={x.id} nome="ativa" rotulo="Situação" valor={String(x.ativa)}
                             opcoes={[{ valor: "true", rotulo: "Ativa" }, { valor: "false", rotulo: "Desativada" }]} />
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="border-t border-borda px-4 py-3">
        {gestor ? (
          <FormAcao acao={criarSala} rotulo="Cadastrar sala" limparAoSalvar className="grid gap-3 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="sl-nome">Nome</label>
              <input id="sl-nome" name="nome" required maxLength={80} placeholder="Ex.: Sala de reuniões 1" className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="sl-cap">Lugares</label>
              <input id="sl-cap" name="capacidade" type="number" min={1} max={500} className={campo} />
            </div>
          </FormAcao>
        ) : (
          <p className="text-xs text-texto-suave">Reserve a sala ao criar o compromisso. Só sócio e coordenação cadastram salas.</p>
        )}
      </div>
    </Secao>
  );
}

/** Assistente de IA do escritório (backlog 42 e 51): chave da Anthropic, liga e desliga, teste. */
async function AssistenteIa({ socio }: { socio: boolean }) {
  const cfg = await api.configIa().catch(() => null);
  if (!cfg) return null;
  return (
    <Secao titulo="Assistente de IA">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          Resume os andamentos de cada processo e classifica as intimações que as regras automáticas não reconhecem. Usa o modelo Claude
          com a chave da API da Anthropic do escritório (criada em console.anthropic.com); o custo é cobrado pela Anthropic, por uso.
          Só saem do escritório os andamentos e as intimações do Diário, que já são públicos; notas internas, clientes e documentos não são enviados.
        </p>
        <p>
          {cfg.configurada
            ? <>Situação: <strong>{cfg.ativo ? "ligado" : "desligado"}</strong>{cfg.chaveFinal ? ` · chave terminada em …${cfg.chaveFinal}` : ""}{cfg.classificarComIa ? " · classificando intimações" : ""}</>
            : "Ainda não configurado."}
        </p>
        {socio ? (
          <FormAcao acao={salvarIa} rotulo="Salvar" className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="ia-chave">Chave da API da Anthropic {cfg.configurada ? "(em branco: mantém a atual)" : "*"}</label>
              <input id="ia-chave" name="chave" type="password" autoComplete="off" placeholder="sk-ant-..." required={!cfg.configurada} className={`${campo} font-mono`} />
            </div>
            <label className="flex items-center gap-2"><input type="checkbox" name="ativo" defaultChecked={cfg.configurada ? cfg.ativo : true} /> Assistente ligado</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="classificarComIa" defaultChecked={cfg.classificarComIa} /> Classificar intimações que as regras não reconhecem</label>
          </FormAcao>
        ) : (
          <p className="text-xs text-texto-suave">Só o sócio administrador cadastra a chave.</p>
        )}
        {cfg.configurada && (
          <div className="flex flex-wrap gap-2">
            <FormAcao acao={testarIa} rotulo="Testar conexão" pendente="Testando…" variante="secundario" className="flex flex-wrap items-center gap-2">{null}</FormAcao>
            {socio && <FormAcao acao={removerIa} rotulo="Remover chave" pendente="Removendo…" variante="perigo" className="flex flex-wrap items-center gap-2">{null}</FormAcao>}
          </div>
        )}
      </div>
    </Secao>
  );
}

/** Boleto, PIX e nota fiscal de serviço (backlog 87 e 89). */
async function Cobranca({ socio }: { socio: boolean }) {
  const cfg = await api.configCobranca().catch(() => null);
  if (!cfg) return null;
  return (
    <Secao titulo="Cobrança e nota fiscal">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          <strong className="font-medium text-texto">PIX copia e cola</strong>: com a chave PIX do escritório, cada receita em aberto ganha um
          código PIX com o valor certo, para enviar ao cliente. Não precisa de contrato com banco; a baixa é feita por você ao ver o crédito.
        </p>
        <p className="text-texto-suave">
          <strong className="font-medium text-texto">Asaas</strong> (asaas.com): emite boleto e PIX, dá baixa sozinho quando o cliente paga
          (o SciAdv consulta a cada 30 minutos) e emite a nota fiscal de serviço na prefeitura. As tarifas são cobradas pelo Asaas.
          Crie a conta, cadastre lá os dados da prefeitura para notas fiscais e copie a chave da API em Integrações.
        </p>
        <p>
          Asaas: {cfg.asaas ? <strong>conectado ({cfg.ambiente === "sandbox" ? "sandbox de testes" : "produção"}) · chave terminada em …{cfg.asaasFinal}</strong> : "não configurado"}
          {" · "}PIX copia e cola: {cfg.pixChave ? <strong>chave {cfg.pixChave}</strong> : "não configurado"}
        </p>
        {socio ? (
          <FormAcao acao={salvarConfigCobranca} rotulo="Salvar" className="grid gap-3 sm:grid-cols-6">
            <p className="text-xs font-medium sm:col-span-6">PIX do escritório</p>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="cb-pix">Chave PIX</label>
              <input id="cb-pix" name="pixChave" defaultValue={cfg.pixChave ?? ""} placeholder="CNPJ, e-mail, celular ou aleatória" className={campo} />
            </div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="cb-nome">Nome de quem recebe (até 25 letras)</label>
              <input id="cb-nome" name="pixNome" maxLength={25} defaultValue={cfg.pixNome ?? ""} className={campo} />
            </div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="cb-cidade">Cidade (até 15 letras)</label>
              <input id="cb-cidade" name="pixCidade" maxLength={15} defaultValue={cfg.pixCidade ?? ""} className={campo} />
            </div>

            <p className="mt-2 text-xs font-medium sm:col-span-6">Asaas</p>
            <div className="sm:col-span-4">
              <label className={rotuloCampo} htmlFor="cb-chave">Chave da API do Asaas {cfg.asaas ? "(em branco: mantém a atual)" : ""}</label>
              <input id="cb-chave" name="asaasChave" type="password" autoComplete="off" placeholder="$aact_..." className={`${campo} font-mono`} />
            </div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="cb-amb">Ambiente</label>
              <select id="cb-amb" name="ambiente" defaultValue={cfg.ambiente} className={campo}>
                <option value="producao">Produção (cobranças reais)</option>
                <option value="sandbox">Sandbox (testes)</option>
              </select>
            </div>
            {cfg.asaas && <label className="flex items-center gap-2 text-xs sm:col-span-6"><input type="checkbox" name="removerAsaas" /> Desconectar o Asaas (apaga a chave)</label>}

            <p className="mt-2 text-xs font-medium sm:col-span-6">Nota fiscal de serviço (emitida pelo Asaas)</p>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="cb-cod">Código do serviço na prefeitura</label>
              <input id="cb-cod" name="nfseServicoCodigo" defaultValue={cfg.nfseServicoCodigo ?? ""} placeholder="Ex.: 17.14" className={campo} />
            </div>
            <div className="sm:col-span-3">
              <label className={rotuloCampo} htmlFor="cb-serv">Nome do serviço</label>
              <input id="cb-serv" name="nfseServicoNome" defaultValue={cfg.nfseServicoNome ?? ""} placeholder="Ex.: Advocacia" className={campo} />
            </div>
            <div className="sm:col-span-1">
              <label className={rotuloCampo} htmlFor="cb-iss">ISS (%)</label>
              <input id="cb-iss" name="nfseIss" inputMode="decimal" defaultValue={cfg.nfseIss ? String(Number(cfg.nfseIss)).replace(".", ",") : ""} className={campo} />
            </div>
            <div className="sm:col-span-6">
              <label className={rotuloCampo} htmlFor="cb-obs">Observações que vão em toda nota</label>
              <textarea id="cb-obs" name="nfseObservacoes" rows={2} defaultValue={cfg.nfseObservacoes ?? ""} className={campo} />
            </div>
          </FormAcao>
        ) : (
          <p className="text-xs text-texto-suave">Só o sócio administrador muda esta configuração.</p>
        )}
        {cfg.asaas && <FormAcao acao={testarCobranca} rotulo="Testar conexão com o Asaas" pendente="Testando…" variante="secundario" className="flex flex-wrap items-center gap-2">{null}</FormAcao>}
      </div>
    </Secao>
  );
}

/** Assinatura eletrônica dos contratos pela ZapSign (backlog 79). */
async function AssinaturaEletronica({ socio }: { socio: boolean }) {
  const cfg = await api.configAssinatura().catch(() => null);
  if (!cfg) return null;
  return (
    <Secao titulo="Assinatura eletrônica">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          Com a <strong className="text-texto">ZapSign</strong> (zapsign.com.br), o contrato em PDF vai do SciAdv para o cliente assinar pelo celular;
          a ZapSign guarda as evidências (e-mail, IP, data e hora) e o contrato assinado volta para os documentos. Crie a conta, e em
          Configurações › Integração copie o token da API. O custo é cobrado pela ZapSign.
        </p>
        <p>Situação: {cfg.zapsign ? <strong>ligada ({cfg.ambiente === "sandbox" ? "sandbox de testes" : "produção"}) · token terminado em …{cfg.final}</strong> : "desligada"}</p>
        {socio ? (
          <FormAcao acao={salvarConfigAssinatura} rotulo="Salvar">
            <div className="grid gap-3 sm:grid-cols-6">
              <div className="sm:col-span-4">
                <label className={rotuloCampo} htmlFor="zs-token">Token da API da ZapSign {cfg.zapsign ? "(em branco: mantém o atual)" : ""}</label>
                <input id="zs-token" name="token" type="password" autoComplete="off" className={`${campo} font-mono`} />
              </div>
              <div className="sm:col-span-2">
                <label className={rotuloCampo} htmlFor="zs-amb">Ambiente</label>
                <select id="zs-amb" name="ambiente" defaultValue={cfg.ambiente} className={campo}>
                  <option value="producao">Produção</option>
                  <option value="sandbox">Sandbox (testes)</option>
                </select>
              </div>
            </div>
            {cfg.zapsign && <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="remover" /> Desligar (apaga o token)</label>}
          </FormAcao>
        ) : (
          <p className="text-xs text-texto-suave">Só o sócio administrador muda esta configuração.</p>
        )}
        {cfg.zapsign && <FormAcao acao={testarAssinatura} rotulo="Testar conexão com a ZapSign" pendente="Testando…" variante="secundario" className="flex flex-wrap items-center gap-2">{null}</FormAcao>}
      </div>
    </Secao>
  );
}

/** App de celular e notificações (backlog 15). */
async function CelularSecao() {
  const aparelhos = await api.aparelhosPush().catch(() => null);
  if (!aparelhos) return null;
  return (
    <Secao titulo="SciAdv no celular">
      <Celular aparelhos={aparelhos} />
    </Secao>
  );
}
