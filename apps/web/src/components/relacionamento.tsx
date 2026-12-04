import { apagarDataCliente, enviarMensagemCliente, gerarPreCadastro, novaDataCliente, pedirAvaliacao } from "@/app/acoes";
import { Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { Gravador } from "@/components/gravador";
import { api } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, dataLocal } from "@/lib/formato";

// Comunicação na ficha do cliente (backlog 181 a 186 e 190).

const CANAL: Record<string, string> = { portal: "portal", email: "e-mail", whatsapp: "WhatsApp" };
const quando = (iso: string) => `${dataBr(dataLocal(iso))} ${new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })}`;

export async function ConversaCliente({ pessoaId, processos }: { pessoaId: string; processos: { id: string; numero: string }[] }) {
  const r = await api.mensagensCliente(pessoaId).catch(() => null);
  if (!r) return null;
  return (
    <Secao titulo="Mensagens" contagem={r.itens.length}>
      <div id="mensagens" className="flex flex-col gap-3 px-4 py-3 text-sm">
        <FormAcao acao={enviarMensagemCliente} rotulo="Enviar" pendente="Enviando…" limparAoSalvar className="flex flex-col gap-2">
          <input type="hidden" name="pessoaId" value={pessoaId} />
          <label className="sr-only" htmlFor="msg-cli">Mensagem ao cliente</label>
          <textarea id="msg-cli" name="texto" required rows={2} maxLength={4000} placeholder="Mensagem ao cliente" className={campo} />
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1"><input type="checkbox" name="canais" value="portal" defaultChecked /> Portal{r.canais.portal ? "" : " (o cliente lê quando abrir um link)"}</label>
            <label className={`flex items-center gap-1 ${r.canais.email ? "" : "opacity-50"}`}><input type="checkbox" name="canais" value="email" disabled={!r.canais.email} /> E-mail</label>
            <label className={`flex items-center gap-1 ${r.canais.whatsapp ? "" : "opacity-50"}`}><input type="checkbox" name="canais" value="whatsapp" disabled={!r.canais.whatsapp} /> WhatsApp</label>
            {processos.length > 0 && (
              <select name="processoId" aria-label="Processo" defaultValue="" className="rounded-md border border-borda bg-superficie px-2 py-1">
                <option value="">Sem processo</option>{processos.map((p) => <option key={p.id} value={p.id}>{p.numero}</option>)}
              </select>
            )}
          </div>
        </FormAcao>
        {r.itens.length > 0 && (
          <ol className="flex max-h-96 flex-col gap-2 overflow-y-auto" aria-label="Histórico de mensagens">
            {r.itens.map((m) => (
              <li key={m.id} className={`max-w-[85%] rounded-lg px-3 py-2 ${m.direcao === "entrada" ? "self-start bg-fundo" : "self-end bg-destaque/10"}`}>
                <p className="whitespace-pre-wrap">{m.texto}</p>
                <p className={`mt-1 text-[11px] ${m.erro ? "text-critico" : "text-texto-suave"}`}>
                  {m.direcao === "entrada" ? r.pessoa.nome : m.autor ?? "Escritório"} · {CANAL[m.canal]} · {quando(m.criado_em)}{m.numero_cnj ? ` · ${m.numero_cnj}` : ""}
                  {m.erro ? ` · não enviado: ${m.erro}` : ""}
                </p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Secao>
  );
}

export async function RelacionamentoCliente({ pessoaId, processos }: { pessoaId: string; processos: { id: string; numero: string }[] }) {
  const datas = await api.datasCliente(pessoaId).catch(() => []);
  return (
    <Secao titulo="Relacionamento">
      <div className="flex flex-col gap-4 px-4 py-3 text-sm">
        <div>
          <p className="mb-1 font-medium">Datas importantes</p>
          {datas.length > 0 && (
            <ul className="mb-2 flex flex-col gap-1">
              {datas.map((d) => (
                <li key={d.id} className="flex items-center gap-3">
                  <span>{d.titulo} · {d.anual ? dataBr(d.data).slice(0, 5) : dataBr(d.data)}{d.anual ? " (todo ano)" : ""}</span>
                  <FormAcao acao={apagarDataCliente} rotulo="Remover" variante="secundario" className="flex items-center text-xs"><input type="hidden" name="id" value={d.id} /></FormAcao>
                </li>
              ))}
            </ul>
          )}
          <FormAcao acao={novaDataCliente} rotulo="Guardar data" variante="secundario" limparAoSalvar className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="pessoaId" value={pessoaId} />
            <div><label className={rotuloCampo} htmlFor="dt-tit">O quê</label><input id="dt-tit" name="titulo" required maxLength={120} placeholder="Ex.: fundação da empresa" className={campo} /></div>
            <div><label className={rotuloCampo} htmlFor="dt-data">Data</label><input id="dt-data" name="data" type="date" required className={campo} /></div>
            <label className="flex items-center gap-1 pb-2"><input type="checkbox" name="anual" defaultChecked /> Todo ano</label>
          </FormAcao>
          <p className="mt-1 text-xs text-texto-suave">O aniversário vem da data de nascimento do cadastro. No dia, quem cuida do cliente recebe um aviso.</p>
        </div>
        <div className="flex flex-wrap gap-4">
          <FormAcao acao={pedirAvaliacao} rotulo="Pedir avaliação (NPS)" pendente="Enviando…" variante="secundario" className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="pessoaId" value={pessoaId} />
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="canais" value="portal" defaultChecked /> Portal</label>
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="canais" value="email" /> E-mail</label>
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="canais" value="whatsapp" /> WhatsApp</label>
          </FormAcao>
          <FormAcao acao={gerarPreCadastro} rotulo="Link para o cliente atualizar o cadastro" pendente="Gerando…" variante="secundario" className="flex items-center gap-2">
            <input type="hidden" name="pessoaId" value={pessoaId} />
          </FormAcao>
        </div>
        <details>
          <summary className="cursor-pointer font-medium text-destaque">Gravar atendimento (com consentimento)</summary>
          <div className="mt-3"><Gravador pessoaId={pessoaId} processos={processos} /></div>
        </details>
      </div>
    </Secao>
  );
}
