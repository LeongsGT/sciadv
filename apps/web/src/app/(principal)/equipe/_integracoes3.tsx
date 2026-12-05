import { apagarWebhook, ativarWebhook, configurarCorreios, novoWebhook, testarWebhook } from "@/app/acoes";
import { ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";

// Webhooks de saída e Correios na aba Integrações (backlog 283, 286 e 288).

async function carregar<T>(fn: () => Promise<T>): Promise<T | { erro: string }> {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function Webhooks() {
  const r = await carregar(() => api.webhooks());
  if ("erro" in r) return <ErroCarga mensagem={r.erro} />;
  const eventos = Object.entries(r.eventos).filter(([k]) => k !== "ping");
  return (
    <Secao titulo="Webhooks: avisar outros sistemas" contagem={r.webhooks.length}>
      <p className="px-4 pt-3 text-xs text-texto-suave">
        O SciAdv manda um POST para o endereço quando o evento acontece, assinado (cabeçalho X-SciAdv-Assinatura, HMAC-SHA256 com o segredo). Sem resposta 2xx, tenta de novo
        em 1 min, 5 min, 30 min, 2 h e 6 h; com 20 falhas seguidas, desliga e avisa. Zapier e Make também podem assinar sozinhos pela API.
      </p>
      {r.webhooks.length === 0 ? <Vazio texto="Nenhum webhook." /> : (
        <ul className="divide-y divide-borda text-sm">
          {r.webhooks.map((w) => (
            <li key={w.id} className="flex flex-col gap-1.5 px-4 py-3">
              <p><span className="font-medium">{w.nome}</span> <span className="text-xs text-texto-suave">· {w.url} · {w.eventos.join(", ")} · {w.origem === "api" ? "pela API" : w.criado_por}
                · {w.entregues} entregue(s){w.falhas ? `, ${w.falhas} falha(s)` : ""}{w.ativo ? "" : " · desligado"}</span></p>
              <div className="flex flex-wrap gap-2 text-xs">
                <FormAcao acao={testarWebhook} rotulo="Testar" variante="secundario" className="flex items-center gap-2"><input type="hidden" name="id" value={w.id} /></FormAcao>
                <FormAcao acao={ativarWebhook} rotulo={w.ativo ? "Desligar" : "Ligar"} variante="secundario" className="flex items-center gap-2">
                  <input type="hidden" name="id" value={w.id} /><input type="hidden" name="ativo" value={w.ativo ? "nao" : "sim"} />
                </FormAcao>
                <FormAcao acao={apagarWebhook} rotulo="Apagar" variante="perigo" className="flex items-center gap-2"><input type="hidden" name="id" value={w.id} /></FormAcao>
              </div>
            </li>
          ))}
        </ul>
      )}
      <details className="border-t border-borda px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-destaque">+ Novo webhook</summary>
        <FormAcao acao={novoWebhook} rotulo="Criar" className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
          <div><label className={rotuloCampo} htmlFor="wh-nome">Nome</label><input id="wh-nome" name="nome" required maxLength={80} placeholder="Sistema do cliente" className={campo} /></div>
          <div className="sm:col-span-2"><label className={rotuloCampo} htmlFor="wh-url">Endereço (https)</label><input id="wh-url" name="url" type="url" required className={campo} /></div>
          <fieldset className="sm:col-span-3">
            <legend className={rotuloCampo}>Eventos</legend>
            <div className="flex flex-wrap gap-4">
              {eventos.map(([k, v]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" name="eventos" value={k} /> {v}</label>)}
            </div>
          </fieldset>
        </FormAcao>
      </details>
    </Secao>
  );
}

export async function Correios() {
  const r = await carregar(() => api.correios());
  if ("erro" in r) return <ErroCarga mensagem={r.erro} />;
  return (
    <Secao titulo="Correios: rastreio de cartas e AR">
      <p className="px-4 pt-3 text-xs text-texto-suave">
        Com o contrato dos Correios, os objetos cadastrados nos processos são consultados a cada 6 horas, e o responsável é avisado na entrega.
        {r.configurado ? ` Configurado: usuário ${r.usuario}, cartão ${r.cartao}.` : " Ainda não configurado."}
      </p>
      <FormAcao acao={configurarCorreios} rotulo="Salvar" variante="secundario" className="grid gap-3 px-4 py-3 text-sm sm:grid-cols-3">
        <div><label className={rotuloCampo} htmlFor="co-usu">Usuário do Meu Correios</label><input id="co-usu" name="usuario" required defaultValue={r.usuario ?? ""} className={campo} /></div>
        <div><label className={rotuloCampo} htmlFor="co-cod">Código de acesso à API</label><input id="co-cod" name="codigoAcesso" type="password" required autoComplete="off" className={campo} /></div>
        <div><label className={rotuloCampo} htmlFor="co-cart">Cartão de postagem</label><input id="co-cart" name="cartao" required inputMode="numeric" defaultValue={r.cartao ?? ""} className={campo} /></div>
      </FormAcao>
    </Secao>
  );
}
