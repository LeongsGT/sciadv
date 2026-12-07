import { configurarCaixaIntimacoes, configurarWhatsapp, criarPlantao, definirExpediente, desligarWhatsapp, lerCaixaIntimacoes, removerCaixaIntimacoes, removerPlantao, testarWhatsapp } from "@/app/acoes";
import { Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal, hora } from "@/lib/formato";

const quando = (iso: string) => `${dataBr(dataLocal(iso))} ${hora(iso)}`;

/** Intimações que chegam por e-mail (backlog 146). */
export async function CaixaIntimacoes() {
  let c;
  try {
    c = await api.caixaIntimacoes();
  } catch (erro) {
    if (erro instanceof ErroApi) return null;
    throw erro;
  }
  return (
    <Secao titulo="Intimações por e-mail">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          Alguns tribunais e órgãos ainda mandam intimação por e-mail. Aponte a caixa que recebe (IMAP) e os remetentes aceitos: cada
          e-mail novo deles vira intimação na caixa de triagem, ligada ao processo pelo número CNJ. O SciAdv só lê, não apaga nada.
        </p>
        {c && (
          <p className={c.ultimo_erro ? "text-critico" : "text-ok"}>
            {c.usuario} · {c.remetentes.join(", ")} · {c.importadas} importada(s)
            {c.ultima_leitura_em ? ` · lida em ${quando(c.ultima_leitura_em)}` : ""}{c.ultimo_erro ? ` · erro: ${c.ultimo_erro}` : ""}
          </p>
        )}
        <details open={!c}>
          <summary className="cursor-pointer font-medium text-destaque">{c ? "Mudar" : "Configurar"}</summary>
          <FormAcao acao={configurarCaixaIntimacoes} rotulo="Conferir e salvar" pendente="Lendo a caixa…" className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className={rotuloCampo} htmlFor="imap-host">Servidor IMAP</label>
              <input id="imap-host" name="host" required defaultValue={c?.host ?? ""} placeholder="imap.gmail.com" className={campo} />
            </div>
            <div className="flex gap-3">
              <div className="w-24">
                <label className={rotuloCampo} htmlFor="imap-porta">Porta</label>
                <input id="imap-porta" name="porta" type="number" defaultValue={c?.porta ?? 993} className={campo} />
              </div>
              <label className="flex items-center gap-2 pt-5"><input type="checkbox" name="tls" defaultChecked={c?.tls ?? true} /> TLS</label>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="imap-usuario">Usuário (e-mail)</label>
              <input id="imap-usuario" name="usuario" required defaultValue={c?.usuario ?? ""} autoComplete="off" className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="imap-senha">Senha de aplicativo{c ? " (em branco mantém)" : ""}</label>
              <input id="imap-senha" name="senha" type="password" autoComplete="new-password" required={!c} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="imap-pasta">Pasta</label>
              <input id="imap-pasta" name="pasta" defaultValue={c?.pasta ?? "INBOX"} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="imap-rem">Remetentes aceitos (domínio ou endereço)</label>
              <input id="imap-rem" name="remetentes" required defaultValue={c?.remetentes.join(", ") ?? ""} placeholder="@tjmg.jus.br, @trt3.jus.br" className={campo} />
            </div>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" name="processosPorEmail" defaultChecked={c?.processos_por_email ?? true} />
              E-mail para o endereço do processo (caixa+p-código@…, ou com [P-código] no assunto) vai para os documentos dele{c?.emails_arquivados ? ` · ${c.emails_arquivados} arquivado(s)` : ""}
            </label>
          </FormAcao>
        </details>
        {c && (
          <div className="flex flex-wrap gap-3">
            <FormAcao acao={lerCaixaIntimacoes} rotulo="Ler agora" pendente="Lendo…" variante="secundario">{null}</FormAcao>
            <FormAcao acao={removerCaixaIntimacoes} rotulo="Desligar" variante="perigo">{null}</FormAcao>
          </div>
        )}
      </div>
    </Secao>
  );
}

/** Lembretes críticos por WhatsApp (backlog 148): conta oficial do WhatsApp Business da Meta. */
export async function WhatsappEscritorio() {
  let w;
  try {
    w = await api.whatsappConfig();
  } catch (erro) {
    if (erro instanceof ErroApi) return null;
    throw erro;
  }
  const c = w.config;
  return (
    <Secao titulo="Lembretes por WhatsApp">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          Os alertas críticos (prazo fatal, escalonamento, plantão) vão também por WhatsApp para quem cadastrou o número em Minha segurança.
          Usa a API oficial do WhatsApp Business (Meta): crie um modelo de mensagem com dois campos, título e texto, e aprove na Meta.
        </p>
        {c && <p className="text-ok">Ligado · modelo {c.modelo} · {w.comNumero} pessoa(s) com WhatsApp cadastrado</p>}
        <details open={!c}>
          <summary className="cursor-pointer font-medium text-destaque">{c ? "Mudar" : "Configurar"}</summary>
          <FormAcao acao={configurarWhatsapp} rotulo="Salvar" className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className={rotuloCampo} htmlFor="wa-tel">ID do número (Phone number ID)</label>
              <input id="wa-tel" name="telefoneId" required defaultValue={c?.telefone_id ?? ""} inputMode="numeric" className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="wa-modelo">Nome do modelo aprovado</label>
              <input id="wa-modelo" name="modelo" required defaultValue={c?.modelo ?? ""} placeholder="aviso_prazo" className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="wa-token">Token de acesso{c ? " (em branco mantém)" : ""}</label>
              <input id="wa-token" name="token" type="password" autoComplete="off" required={!c} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="wa-idioma">Idioma do modelo</label>
              <input id="wa-idioma" name="idioma" defaultValue={c?.idioma ?? "pt_BR"} className={campo} />
            </div>
          </FormAcao>
        </details>
        {c && (
          <div className="flex flex-wrap gap-3">
            <FormAcao acao={testarWhatsapp} rotulo="Enviar teste para mim" pendente="Enviando…" variante="secundario">{null}</FormAcao>
            <FormAcao acao={desligarWhatsapp} rotulo="Desligar" variante="perigo">{null}</FormAcao>
          </div>
        )}
      </div>
    </Secao>
  );
}

/** Plantão (backlog 149): fora do expediente, os alertas críticos vão também para quem está de plantão. */
export async function Plantoes({ gestor }: { gestor: boolean }) {
  const [p, usuarios] = await Promise.all([api.plantoes(), api.usuarios()]);
  return (
    <Secao titulo="Plantão" contagem={p.plantoes.length}>
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          Fora do expediente ({p.expediente.inicio} às {p.expediente.fim}, de segunda a sexta), cada alerta crítico também vai para quem
          está de plantão naquela hora, inclusive pelo celular e pelo WhatsApp.
        </p>
        {p.prisoes.length > 0 && (
          <div className="rounded-md border border-critico/50 bg-critico-fundo p-3">
            <div className="font-medium">O que corre em horas agora ({p.prisoes.length})</div>
            <p className="text-xs text-texto-suave">
              Prisões abertas: estes prazos não esperam o expediente. A lista inteira fica em Áreas do direito › Prisões e custódia.
            </p>
            <ul className="mt-2 flex flex-col gap-1">
              {p.prisoes.map((r) => (
                <li key={r.id}>
                  <span className="font-medium">{r.nome}</span> <span className="text-xs text-texto-suave">({r.tipo})</span>
                  <ul className="ml-4 flex flex-col gap-0.5 text-xs">
                    {r.prazos.map((z) => (
                      <li key={z.o_que} className={z.vencido ? "text-critico" : ""}>
                        {z.o_que}: {z.vencido
                          ? `vencido há ${Math.abs(z.horasRestantes ?? 0).toFixed(1).replace(".", ",")} hora(s)`
                          : `faltam ${(z.horasRestantes ?? 0).toFixed(1).replace(".", ",")} hora(s)`}
                        {" — "}{z.fundamento}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
        )}
        {p.plantoes.length > 0 && (
          <ul className="divide-y divide-borda rounded-md border border-borda">
            {p.plantoes.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span>{x.nome} · {quando(x.inicio)} até {quando(x.fim)}{x.agora && <strong className="ml-2 text-ok">de plantão agora</strong>}</span>
                {gestor && (
                  <FormAcao acao={removerPlantao} rotulo="Remover" variante="secundario" className="flex items-center gap-2">
                    <input type="hidden" name="id" value={x.id} />
                  </FormAcao>
                )}
              </li>
            ))}
          </ul>
        )}
        {gestor && (
          <>
            <FormAcao acao={criarPlantao} rotulo="Marcar plantão" limparAoSalvar className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className={rotuloCampo} htmlFor="pl-quem">Quem</label>
                <select id="pl-quem" name="usuarioId" className={campo}>{usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}</select>
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="pl-ini">Início</label>
                <input id="pl-ini" name="inicio" type="datetime-local" required className={campo} />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="pl-fim">Fim</label>
                <input id="pl-fim" name="fim" type="datetime-local" required className={campo} />
              </div>
            </FormAcao>
            <FormAcao acao={definirExpediente} rotulo="Salvar expediente" variante="secundario" className="flex flex-wrap items-end gap-3">
              <div>
                <label className={rotuloCampo} htmlFor="exp-ini">Expediente das</label>
                <input id="exp-ini" name="inicio" type="time" defaultValue={p.expediente.inicio} className={campo} />
              </div>
              <div>
                <label className={rotuloCampo} htmlFor="exp-fim">às</label>
                <input id="exp-fim" name="fim" type="time" defaultValue={p.expediente.fim} className={campo} />
              </div>
            </FormAcao>
          </>
        )}
      </div>
    </Secao>
  );
}
