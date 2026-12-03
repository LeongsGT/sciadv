"use client";

import { useState, useTransition } from "react";
import { compartilharDocumento, gerarLinkPortal, revogarLinkPortal } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import type { LinkPortal } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dataBr, linkWhatsapp } from "@/lib/formato";

/**
 * Portal do cliente (backlog 94): gera o link (aparece uma vez só), mostra os links já gerados e
 * desliga. O cliente abre no celular; o endereço precisa ser alcançável de fora (acesso externo).
 */
export function PortalCliente({ pessoaId, links, telefone }: { pessoaId: string; links: LinkPortal[]; telefone: string | null }) {
  const [url, setUrl] = useState("");
  const [msg, setMsg] = useState("");
  const [dias, setDias] = useState("90");
  const [pendente, iniciar] = useTransition();
  const gerar = () => iniciar(async () => {
    const r = await gerarLinkPortal(pessoaId, Number(dias) || 90);
    if (r.token) { setUrl(`${window.location.origin}/portal/${r.token}`); setMsg(""); } else setMsg(r.erro ?? "Não foi possível gerar.");
  });
  const texto = `Olá! Acompanhe seu processo pelo link do escritório: ${url}`;
  return (
    <div className="flex flex-col gap-3 px-4 py-3 text-sm">
      <p className="text-texto-suave">
        O cliente vê no celular os andamentos, as próximas audiências e os documentos marcados &quot;mostrar ao cliente&quot;. Não vê prazos,
        anotações nem o financeiro. Para abrir de fora do escritório, o SciAdv precisa do acesso externo (Configurações › Política de segurança).
      </p>
      {url ? (
        <div className="flex flex-col gap-2 rounded-md border border-borda p-3">
          <p>Link gerado. Ele só aparece agora: copie e mande ao cliente.</p>
          <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Link do portal" className={`${campo} font-mono text-xs`} />
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void navigator.clipboard?.writeText(url).then(() => setMsg("Copiado."))} className="rounded-md border border-borda px-3 py-1.5 text-xs hover:bg-fundo">Copiar</button>
            {telefone && (
              <a href={`${linkWhatsapp(telefone)}?text=${encodeURIComponent(texto)}`} target="_blank" rel="noreferrer" className="rounded-md border border-borda px-3 py-1.5 text-xs hover:bg-fundo">Mandar pelo WhatsApp</a>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className={rotuloCampo} htmlFor="portal-dias">Vale por (dias)</label>
            <input id="portal-dias" type="number" min={1} max={365} value={dias} onChange={(e) => setDias(e.target.value)} className={`${campo} w-28`} />
          </div>
          <button type="button" disabled={pendente} onClick={gerar} className="rounded-md bg-destaque px-3 py-2 text-sm font-medium text-superficie disabled:opacity-60">
            {pendente ? "Gerando…" : "Gerar link do portal"}
          </button>
        </div>
      )}
      {msg && <p role="status" className="text-xs text-texto-suave">{msg}</p>}
      {links.length > 0 && (
        <ul className="divide-y divide-borda rounded-md border border-borda">
          {links.map((l) => (
            <li key={l.id} className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 ${l.valido ? "" : "opacity-60"}`}>
              <span className="text-xs">
                Gerado em {dataBr(l.criado_em.slice(0, 10))} por {l.criado_por} ·{" "}
                {l.revogado_em ? "desligado" : l.valido ? `vale até ${dataBr(l.expira_em.slice(0, 10))}` : "vencido"} ·{" "}
                {l.acessos ? `${l.acessos} acesso(s), último em ${dataBr(l.ultimo_acesso_em!.slice(0, 10))}` : "nunca aberto"}
              </span>
              {l.valido && (
                <FormAcao acao={revogarLinkPortal} rotulo="Desligar" variante="perigo" className="flex items-center gap-2 text-xs">
                  <input type="hidden" name="id" value={l.id} />
                </FormAcao>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Liga ou desliga "mostrar ao cliente" num documento. */
export function MostrarAoCliente({ id, ligado }: { id: string; ligado: boolean }) {
  return (
    <FormAcao acao={compartilharDocumento} rotulo={ligado ? "No portal ✓" : "Mostrar ao cliente"} pendente="…" variante="secundario"
              className="flex items-center gap-1 text-xs [&_button]:px-2 [&_button]:py-1 [&_button]:text-xs">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="compartilhar" value={ligado ? "nao" : "sim"} />
    </FormAcao>
  );
}
