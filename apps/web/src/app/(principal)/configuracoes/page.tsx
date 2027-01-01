import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { capturarOab, convidarDeNovo, criarOab, criarUsuario, editarEscritorio, editarOab, editarUsuario, redefinirSenha, desligar2faDe, encerrarSessoesDe, definirAcessoRestrito } from "@/app/acoes";
import { Aparencia } from "@/components/aparencia";
import { FormAcao, SelectSalva } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { Carregando, ErroCarga, Secao } from "@/components/estado";
import { api, ErroApi, type Escritorio, type Eu, type Oab, type SegurancaPessoa, type PessoaEquipe } from "@/lib/api";
import { area, AREAS, dataBr, dataCurta, dataLocal, hora, papel } from "@/lib/formato";
import { RedeDoEscritorio } from "./_secoes/rede-backup";
import { NomesMonitorados, DiariosComplementares } from "./_secoes/captura";
import { Notificacoes, EmailEscritorio, AgendaExterna, CelularSecao } from "./_secoes/comunicacao";
import { Permissoes, PoliticaSeguranca, LoginExterno } from "./_secoes/seguranca";
import { Salas, AssistenteIa, Cobranca, AssinaturaEletronica } from "./_secoes/servicos";
import { AcertoDaIa, CustoDaIa, LimitesDaIa, ModelosDaIa } from "./_secoes/ia-custo";
import { PlanoLimites } from "./_secoes/plano";
import { LembreteCliente } from "@/components/prazos3";
import { PedidosAcesso } from "@/components/pedidos-acesso";
import { CaixaIntimacoes, Plantoes, WhatsappEscritorio } from "./_secoes/plantao";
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
          a busca automática roda a cada 6 horas para as OABs com monitoramento ligado e começa de onde a última busca parou (com o computador desligado por dias, ela recupera até 60 dias). Uma OAB recém-cadastrada traz os últimos 30 dias.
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
              <div className="sm:col-span-4">
                <label className={rotuloCampo} htmlFor="endereco">Endereço (para os documentos e blocos)</label>
                <input id="endereco" name="endereco" maxLength={300} defaultValue={escritorio.endereco ?? ""} placeholder="Av. Afonso Pena, 1500, sala 801 — Centro, Belo Horizonte/MG" className={campo} />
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

      {socio && <PedidosAcesso equipe={equipe} />}
      <Secao titulo="Equipe" contagem={equipe.filter((p) => p.ativo).length}>
        <ul className="divide-y divide-borda">
          {equipe.filter((p) => !(p.acesso_pedido_em && !p.ativo)).map((p) => (
            <li key={p.id} className={`flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between ${p.ativo ? "" : "opacity-60"}`}>
              <div className="min-w-0">
                <p className="text-sm font-medium">{p.nome}{p.eu ? " (você)" : ""}{!p.ativo && " · desativado"}</p>
                <p className="text-xs text-texto-suave">
                  {p.email} · último acesso {p.ultimo_acesso_em ? dataBr(p.ultimo_acesso_em) : "nunca"}
                  {p.somente_leitura && <span className="ml-2 rounded bg-fundo px-1.5 py-0.5 text-[11px]">somente leitura</span>}
                  {p.externo && <span className="ml-2 rounded bg-fundo px-1.5 py-0.5 text-[11px]">correspondente</span>}
                  {!p.externo && p.so_atribuidos && <span className="ml-2 rounded bg-fundo px-1.5 py-0.5 text-[11px]">só atribuídos</span>}
                  {p.areas && p.areas.length > 0 && <span className="ml-2 rounded bg-fundo px-1.5 py-0.5 text-[11px]">{p.areas.map((a) => area(a)).join(", ")}</span>}
                  {p.acesso_ate && <span className="ml-2 rounded bg-fundo px-1.5 py-0.5 text-[11px]">acesso até {dataBr(p.acesso_ate)}</span>}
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
                      <FormAcao acao={definirAcessoRestrito} rotulo="Salvar acesso" variante="secundario" className="flex flex-col gap-2 rounded-md border border-borda p-2">
                        <input type="hidden" name="id" value={p.id} />
                        <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="somenteLeitura" defaultChecked={p.somente_leitura} /> Somente leitura (consulta, sem mudar nada)</label>
                        <div>
                          <label className={rotuloCampo} htmlFor={`ate-${p.id}`}>Acesso até (em branco: sem data)</label>
                          <input id={`ate-${p.id}`} name="acessoAte" type="date" defaultValue={p.acesso_ate ?? ""} className={campo} />
                        </div>
                        <fieldset className="flex flex-col gap-1 text-xs">
                          <legend className={rotuloCampo}>Carteira (em branco: todas as áreas)</legend>
                          <div className="flex flex-wrap gap-x-3 gap-y-1">
                            {AREAS.map((a) => <label key={a} className="flex items-center gap-1"><input type="checkbox" name="areas" value={a} defaultChecked={p.areas?.includes(a)} /> {area(a)}</label>)}
                          </div>
                          <label className="flex items-center gap-2"><input type="checkbox" name="soAtribuidos" defaultChecked={p.so_atribuidos} /> Só os processos em que é responsável ou tem acesso</label>
                          <label className="flex items-center gap-2"><input type="checkbox" name="externo" defaultChecked={p.externo} /> Correspondente externo (só os processos dele, sem os demais clientes)</label>
                        </fieldset>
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
          <PlanoLimites />
        </Suspense>
      )}
      {gestor && (
        <Suspense fallback={null}>
          <AssistenteIa socio={socio} />
        </Suspense>
      )}
      {gestor && (
        <Suspense fallback={null}>
          <CustoDaIa />
        </Suspense>
      )}
      {gestor && (
        <Suspense fallback={null}>
          <ModelosDaIa gestao={gestor} />
        </Suspense>
      )}
      {gestor && (
        <Suspense fallback={null}>
          <AcertoDaIa />
        </Suspense>
      )}
      <Suspense fallback={null}>
        <LimitesDaIa />
      </Suspense>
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
      {gestor && (
        <Suspense fallback={null}>
          <LembreteCliente />
        </Suspense>
      )}
      {gestor && (
        <Suspense fallback={null}>
          <CaixaIntimacoes />
          <WhatsappEscritorio />
        </Suspense>
      )}
      <Suspense fallback={null}>
        <Plantoes gestor={gestor} />
      </Suspense>
      <RedeDoEscritorio />
      {gestor && (
        <Secao titulo="Servidor e dados">
          <p className="px-4 py-3 text-sm">
            Backup, cópia externa, teste de restauração, saúde do servidor e anexos no S3 ficam em{" "}
            <Link href="/servidor" className="font-medium underline">Servidor e dados</Link>.
          </p>
        </Secao>
      )}
    </>
  );
}
