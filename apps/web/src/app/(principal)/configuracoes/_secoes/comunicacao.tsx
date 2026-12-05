import { salvarConfigEmail, salvarPreferencias, testarEmail, ligarAgendaExterna, sincronizarAgendaExterna, desligarAgendaExterna } from "@/app/acoes";
import { AssinaturaAgenda } from "@/components/assinatura-agenda";
import { Celular } from "@/components/celular";
import { FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { Secao } from "@/components/estado";
import { api, type ConfigEmail, type PreferenciasNotificacao } from "@/lib/api";
import { dataBr, dataCurta, dataLocal, hora } from "@/lib/formato";

/** Preferências de aviso de cada pessoa (backlog 93) e o resumo diário por e-mail (91). */
export async function Notificacoes() {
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
          <label className="flex items-center gap-2 text-sm sm:col-span-4">
            <input type="checkbox" name="emailSemanal" defaultChecked={p.email_semanal ?? true} disabled={!p.emailConfigurado} /> Resumo da semana às segundas-feiras: prazos da semana, o que entrou e os processos parados
          </label>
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
export async function EmailEscritorio() {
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

/** Link da agenda para o Outlook (backlog 71). */
export async function AgendaExterna() {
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

/** App de celular e notificações (backlog 15). */
export async function CelularSecao() {
  const aparelhos = await api.aparelhosPush().catch(() => null);
  if (!aparelhos) return null;
  return (
    <Secao titulo="SciAdv no celular">
      <Celular aparelhos={aparelhos} />
    </Secao>
  );
}
