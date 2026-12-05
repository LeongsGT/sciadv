"use client";

import { useState } from "react";
import { acompanharAssinatura, enviarParaAssinatura, registrarAssinaturaManual } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import type { AssinaturaResumo, Documento } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";

type Linha = { nome: string; email: string; telefone: string };

function Copiar({ texto }: { texto: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button type="button" onClick={() => void navigator.clipboard?.writeText(texto).then(() => { setOk(true); setTimeout(() => setOk(false), 2000); })}
            className="text-destaque hover:underline">{ok ? "copiado" : "copiar link"}</button>
  );
}

function Pendente({ a }: { a: AssinaturaResumo }) {
  const assinaram = a.signatarios.filter((s) => s.status === "assinou").length;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer rounded bg-atencao-fundo px-1.5 py-0.5 text-atencao">
        aguardando assinatura ({assinaram} de {a.signatarios.length})
      </summary>
      <ul className="mt-2 flex w-72 flex-col gap-1">
        {a.signatarios.map((s, i) => (
          <li key={i} className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate">{s.nome} <span className="text-texto-suave">· {s.status}</span></span>
            {s.link && s.status !== "assinou" && <Copiar texto={s.link} />}
          </li>
        ))}
      </ul>
      <div className="mt-2 flex gap-2">
        <FormAcao acao={acompanharAssinatura} rotulo="Atualizar" pendente="Consultando…" variante="secundario" className="flex items-center gap-2">
          <input type="hidden" name="id" value={a.id} />
        </FormAcao>
        <FormAcao acao={acompanharAssinatura} rotulo="Cancelar envio" pendente="Cancelando…" variante="perigo" className="flex items-center gap-2">
          <input type="hidden" name="id" value={a.id} /><input type="hidden" name="cancelar" value="sim" />
        </FormAcao>
      </div>
    </details>
  );
}

/**
 * Assinatura eletrônica do documento (backlog 79): envia o PDF para a ZapSign, acompanha quem assinou
 * e registra o contrato assinado fora (papel, cartório, outro serviço).
 */
export function Assinatura({ d, zapsign }: { d: Documento; zapsign: boolean }) {
  const [linhas, setLinhas] = useState<Linha[]>([{ nome: "", email: "", telefone: "" }]);
  const a = d.assinatura;
  if (a?.status === "pendente") return <Pendente a={a} />;
  if (a?.status === "assinado") {
    return a.documento_assinado_id
      ? <a href={`/documentos/${a.documento_assinado_id}`} target="_blank" rel="noreferrer" className="rounded bg-ok/15 px-1.5 py-0.5 text-xs text-ok hover:underline">assinado: abrir</a>
      : <span className="rounded bg-ok/15 px-1.5 py-0.5 text-xs text-ok">assinado</span>;
  }
  const pdf = d.mime_type === "application/pdf";
  const mudar = (i: number, parte: Partial<Linha>) => setLinhas((ls) => ls.map((l, j) => (j === i ? { ...l, ...parte } : l)));
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-texto-suave hover:text-texto">{a?.status === "recusado" ? "recusado: enviar de novo" : "Assinatura"}</summary>
      <div className="mt-2 flex w-80 max-w-[calc(100vw-4rem)] flex-col gap-4">
        {zapsign && pdf && (
          <FormAcao acao={enviarParaAssinatura} rotulo="Enviar para assinatura" pendente="Enviando…">
            <input type="hidden" name="id" value={d.id} />
            <input type="hidden" name="signatarios" value={JSON.stringify(linhas.filter((l) => l.nome.trim()))} />
            <p className="text-texto-suave">Pela ZapSign: cada pessoa assina pelo celular ou computador; o contrato assinado volta para cá.</p>
            {linhas.map((l, i) => (
              <div key={i} className="flex flex-col gap-1 rounded-md border border-borda p-2">
                <input value={l.nome} onChange={(e) => mudar(i, { nome: e.target.value })} placeholder="Nome completo" aria-label="Nome do signatário" className={campo} />
                <div className="flex gap-1">
                  <input value={l.email} onChange={(e) => mudar(i, { email: e.target.value })} placeholder="E-mail" aria-label="E-mail do signatário" className={campo} />
                  <input value={l.telefone} onChange={(e) => mudar(i, { telefone: e.target.value })} placeholder="Celular" aria-label="Celular do signatário" className={campo} />
                </div>
                {linhas.length > 1 && <button type="button" onClick={() => setLinhas((ls) => ls.filter((_, j) => j !== i))} className="self-end text-texto-suave hover:text-critico">tirar</button>}
              </div>
            ))}
            <button type="button" onClick={() => setLinhas((ls) => [...ls, { nome: "", email: "", telefone: "" }])} className="self-start text-destaque hover:underline">+ signatário</button>
          </FormAcao>
        )}
        {zapsign && !pdf && <p className="text-texto-suave">Para enviar pela ZapSign, o contrato precisa estar em PDF (no Word: Arquivo › Salvar como › PDF).</p>}
        {!zapsign && <p className="text-texto-suave">Para enviar para assinatura eletrônica, o sócio liga a ZapSign em Configurações.</p>}
        <FormAcao acao={registrarAssinaturaManual} rotulo="Guardar contrato assinado" pendente="Guardando…" variante="secundario">
          <input type="hidden" name="id" value={d.id} />
          <p className="text-texto-suave">Assinado fora (papel, cartório, outro serviço)? Envie o PDF assinado.</p>
          <div>
            <label className={rotuloCampo} htmlFor={`as-${d.id}`}>Assinado em</label>
            <input id={`as-${d.id}`} name="assinadoEm" type="date" required className={campo} />
          </div>
          <input name="arquivo" type="file" accept="application/pdf" required aria-label="Contrato assinado em PDF" />
        </FormAcao>
      </div>
    </details>
  );
}
