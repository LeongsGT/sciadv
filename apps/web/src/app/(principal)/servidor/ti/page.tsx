import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  autorizarSuporteAcao, marcarPassoTrocaAcao, revogarSuporteAcao, salvarCopiaSecundariaAcao, salvarJanelaAtualizacaoAcao,
} from "@/app/acoes";
import { Carregando, ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, hora } from "@/lib/formato";

export const metadata: Metadata = { title: "TI e operação do servidor" };

const DIAS_SEMANA = [
  { id: 1, nome: "Seg" },
  { id: 2, nome: "Ter" },
  { id: 3, nome: "Qua" },
  { id: 4, nome: "Qui" },
  { id: 5, nome: "Sex" },
  { id: 6, nome: "Sáb" },
  { id: 7, nome: "Dom" },
] as const;

/**
 * Painel de TI, operação corporativa e contingência (backlog 480 a 488):
 * situação das últimas 24h, diagnóstico em um clique, suporte remoto autorizado, troca de servidor
 * guiada, segunda cópia externa, janela de atualização e guia de antivírus/firewall.
 */
export default function PaginaServidorTi() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/servidor" className="text-sm text-destaque hover:underline">← Servidor e dados</Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">TI, contingência e operação</h1>
          <p className="text-sm text-texto-suave">Situação das últimas 24 horas, diagnóstico para suporte, troca de servidor e guia de rede/antivírus.</p>
        </div>
        <a
          href="/servidor/diagnostico-pacote"
          className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie"
        >
          Baixar diagnóstico em 1 clique
        </a>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

async function Conteudo() {
  let sit, troca, suporte, copia2, janela, guia, eu;
  try {
    [sit, troca, suporte, copia2, janela, guia, eu] = await Promise.all([
      api.situacao24h(),
      api.trocaServidor(),
      api.autorizacoesSuporte(),
      api.copiaSecundaria(),
      api.janelaAtualizacao(),
      api.guiaTi(),
      api.eu(),
    ]);
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const socio = eu.papel === "socio_admin";

  return (
    <>
      <Secao titulo="Situação interna (últimas 24 horas)">
        <div className="grid grid-cols-3 gap-3 px-4 py-3 text-center text-sm">
          <div className="rounded-md border border-borda bg-fundo p-2">
            <p className="text-lg font-semibold text-ok">{sit.resumo.funcionando}</p>
            <p className="text-xs text-texto-suave">Funcionando</p>
          </div>
          <div className="rounded-md border border-borda bg-fundo p-2">
            <p className="text-lg font-semibold text-atencao">{sit.resumo.lento}</p>
            <p className="text-xs text-texto-suave">Lento (5s+)</p>
          </div>
          <div className="rounded-md border border-borda bg-fundo p-2">
            <p className="text-lg font-semibold text-critico">{sit.resumo.falhou}</p>
            <p className="text-xs text-texto-suave">Com falha</p>
          </div>
        </div>
        {sit.itens.length === 0 ? (
          <Vazio texto="Nenhuma rotina executada ainda." />
        ) : (
          <ul className="divide-y divide-borda text-sm">
            {sit.itens.map((it) => (
              <li key={it.nome} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                <div>
                  <p className="font-medium">{it.rotulo}</p>
                  {it.ultimoErro && <p className="text-xs text-critico">{it.ultimoErro}</p>}
                </div>
                <span className={`text-xs font-medium ${it.estado === "funcionando" ? "text-ok" : it.estado === "lento" ? "text-atencao" : "text-critico"}`}>
                  {it.estado === "funcionando" ? "Funcionando" : it.estado === "lento" ? "Lento" : `Falhou (${it.falhas24h}x)`} · {it.ultimaDuracaoMs} ms
                </span>
              </li>
            ))}
          </ul>
        )}
      </Secao>

      <Secao titulo="Suporte remoto autorizado pelo sócio (tempo limitado)">
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          <p className="text-xs text-texto-suave">
            Gere um código temporário (15 a 240 minutos) quando precisar de ajuda técnica. O código aparece uma única vez e tudo fica na auditoria.
          </p>
          {socio && (
            <FormAcao acao={autorizarSuporteAcao} rotulo="Autorizar suporte temporário" className="grid gap-2 sm:grid-cols-[1fr_10rem]">
              <div>
                <label htmlFor="sup-motivo" className={rotuloCampo}>Motivo</label>
                <input id="sup-motivo" name="motivo" required minLength={5} maxLength={500} placeholder="Ex.: Conferir lentidão na captura do DJEN" className={campo} />
              </div>
              <div>
                <label htmlFor="sup-dur" className={rotuloCampo}>Validade (min)</label>
                <input id="sup-dur" name="duracaoMin" type="number" min={15} max={240} defaultValue={60} className={campo} />
              </div>
            </FormAcao>
          )}
          {suporte.length > 0 && (
            <ul className="divide-y divide-borda rounded-md border border-borda text-xs">
              {suporte.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div>
                    <p className="font-medium">{s.motivo}</p>
                    <p className="text-texto-suave">
                      Por {s.autorizado_por} · até {dataBr(dataLocal(s.expira_em))} {hora(s.expira_em)}
                      {s.revogado_em ? ` · revogada por ${s.revogado_por ?? "sócio"}` : s.ativa ? " · ativa" : " · expirada"}
                    </p>
                  </div>
                  {socio && s.ativa && (
                    <FormAcao acao={revogarSuporteAcao} rotulo="Revogar agora" variante="perigo" className="flex items-center">
                      <input type="hidden" name="id" value={s.id} />
                    </FormAcao>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Secao>

      <Secao titulo={`Troca de servidor guiada (${troca.concluidos} de ${troca.total})`}>
        <p className="px-4 pt-3 text-xs text-texto-suave">
          Referência atual para conferir no servidor novo: <strong>{troca.contagens.processos}</strong> processo(s), <strong>{troca.contagens.clientes}</strong> cliente(s) e <strong>{troca.contagens.documentos}</strong> documento(s).
        </p>
        <ul className="divide-y divide-borda text-sm">
          {troca.passos.map((p) => (
            <li key={p.passo} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  <span className={p.concluido ? "text-ok" : "text-texto-suave"}>{p.concluido ? "✓ " : "○ "}</span>
                  Passo {p.passo}: {p.titulo}
                </p>
                <p className="text-xs text-texto-suave">{p.descricao}</p>
              </div>
              <FormAcao acao={marcarPassoTrocaAcao} rotulo={p.concluido ? "Desmarcar" : "Concluir passo"} variante="secundario" className="flex shrink-0 items-center text-xs">
                <input type="hidden" name="passo" value={String(p.passo)} />
                <input type="hidden" name="concluido" value={p.concluido ? "nao" : "sim"} />
              </FormAcao>
            </li>
          ))}
        </ul>
      </Secao>

      {socio && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Secao titulo="Segunda cópia externa (outro provedor)">
            <FormAcao acao={salvarCopiaSecundariaAcao} rotulo="Salvar segunda cópia" className="flex flex-col gap-3 px-4 py-3 text-sm">
              <p className="rounded-md border border-atencao/40 bg-atencao-fundo px-3 py-2 text-xs text-atencao">
                Ainda não está funcionando: o que você preencher aqui fica guardado, mas nenhuma cópia é
                enviada a este segundo provedor. Por enquanto, quem protege o escritório é a cópia externa
                da tela Servidor — confira ali se ela está em dia.
              </p>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="ativa" value="sim" defaultChecked={copia2.ativa} />
                Ativar segunda cópia externa
              </label>
              <div>
                <label htmlFor="c2-prov" className={rotuloCampo}>Provedor</label>
                <select id="c2-prov" name="provedor" defaultValue={copia2.provedor} className={campo}>
                  <option value="s3">Amazon S3</option>
                  <option value="backblaze">Backblaze B2</option>
                  <option value="cloudflare_r2">Cloudflare R2</option>
                  <option value="pasta_rede">Pasta em outro servidor / NAS</option>
                </select>
              </div>
              <div>
                <label htmlFor="c2-dest" className={rotuloCampo}>Bucket ou caminho de rede</label>
                <input id="c2-dest" name="destino" defaultValue={copia2.destino} placeholder="Ex.: s3://backup-escritorio-2" className={campo} />
              </div>
              <div>
                <label htmlFor="c2-ret" className={rotuloCampo}>Retenção (dias)</label>
                <input id="c2-ret" name="retencaoDias" type="number" min={7} max={365} defaultValue={copia2.retencaoDias} className={campo} />
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" name="rodizioComPrimaria" value="sim" defaultChecked={copia2.rodizioComPrimaria} />
                Fazer rodízio alternado com a cópia externa principal
              </label>
            </FormAcao>
          </Secao>

          <Secao titulo="Janela de atualização do escritório">
            <FormAcao acao={salvarJanelaAtualizacaoAcao} rotulo="Salvar janela" className="flex flex-col gap-3 px-4 py-3 text-sm">
              <p className="text-xs text-texto-suave">
                O atualizador do SciAdv pergunta esta janela antes de baixar e antes de instalar: fora dela não
                faz nem uma coisa nem outra. Quando a janela abre e a atualização está pronta, a equipe recebe o
                aviso no alto da tela e o programa fecha e abre sozinho depois do tempo escolhido aqui. Baixar
                também espera a janela, porque o download usa a mesma internet do peticionamento. Em um
                computador que só usa o SciAdv (não é o servidor), não há como perguntar a janela: ali a
                atualização entra ao fechar o programa, como antes.
              </p>
              <p className="text-xs text-texto-suave">
                Situação agora: <strong>{janela.agoraDentroDaJanela ? "dentro da janela permitida" : "fora da janela (expediente protegido)"}</strong>.
              </p>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="ativa" value="sim" defaultChecked={janela.ativa} />
                Respeitar janela de atualização (nunca atualizar no meio do expediente)
              </label>
              <fieldset className="flex flex-wrap gap-2 text-xs">
                <legend className={rotuloCampo}>Dias permitidos</legend>
                {DIAS_SEMANA.map((d) => (
                  <label key={d.id} className="flex items-center gap-1 rounded border border-borda px-2 py-1">
                    <input type="checkbox" name="diasSemana" value={String(d.id)} defaultChecked={janela.diasSemana.includes(d.id)} />
                    {d.nome}
                  </label>
                ))}
              </fieldset>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="jan-ini" className={rotuloCampo}>Das</label>
                  <input id="jan-ini" name="horaInicio" defaultValue={janela.horaInicio} className={campo} />
                </div>
                <div>
                  <label htmlFor="jan-fim" className={rotuloCampo}>Até</label>
                  <input id="jan-fim" name="horaFim" defaultValue={janela.horaFim} className={campo} />
                </div>
              </div>
              <div>
                <label htmlFor="jan-aviso" className={rotuloCampo}>Avisar equipe antes (minutos)</label>
                <input id="jan-aviso" name="avisarEquipeAntesMin" type="number" min={5} max={240} defaultValue={janela.avisarEquipeAntesMin} className={campo} />
              </div>
            </FormAcao>
          </Secao>
        </div>
      )}

      <Secao titulo="Guia de TI: antivírus, firewall, terminal remoto e Mac/Linux">
        <div className="flex flex-col gap-3 px-4 py-3 text-sm">
          <div>
            <p className="font-medium">Portas de rede</p>
            <ul className="mt-1 list-disc pl-5 text-xs text-texto-suave">
              {guia.portas.map((p) => (
                <li key={p.porta}><strong>Porta {p.porta}/{p.protocolo}:</strong> {p.uso}</li>
              ))}
            </ul>
          </div>
          <div>
            <p className="font-medium">Exclusões recomendadas no antivírus</p>
            <ul className="mt-1 list-disc pl-5 text-xs text-texto-suave">
              {guia.exclusoesAntivirus.map((e) => <li key={e}>{e}</li>)}
            </ul>
          </div>
          <div>
            <p className="font-medium">Comando do Windows Firewall (PowerShell como Administrador)</p>
            <pre className="mt-1 overflow-x-auto rounded bg-fundo p-2 font-mono text-xs">{guia.comandoFirewallWindows}</pre>
          </div>
          <p className="text-xs text-texto-suave"><strong>Terminal Remoto (RDP):</strong> {guia.terminalRemoto}</p>
          <p className="text-xs text-texto-suave"><strong>macOS e Linux:</strong> {guia.macLinux}</p>
        </div>
      </Secao>
    </>
  );
}
