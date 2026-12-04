import type { Metadata } from "next";
import { Suspense } from "react";
import { marcarSugestaoResolvida } from "@/app/acoes";
import { Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { FormSugestao } from "@/components/sugestao";
import { api } from "@/lib/api";
import { dataBr, dataLocal } from "@/lib/formato";

export const metadata: Metadata = { title: "Enviar sugestão" };

const TIPO: Record<string, string> = { sugestao: "Sugestão", problema: "Problema", elogio: "Elogio", ajuda: "Pedido de ajuda" };

export default function Sugestao() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Enviar sugestão ou pedir ajuda</h1>
        <p className="text-sm text-texto-suave">Pedidos de ajuda vão ao suporte com um código do caso. Ideias, problemas e elogios ajudam a melhorar o SciAdv. O sócio do escritório vê todas as mensagens.</p>
      </div>
      <Secao titulo="Sua mensagem"><div className="px-4 py-3"><FormSugestao /></div></Secao>
      <Suspense fallback={null}><Lista /></Suspense>
    </div>
  );
}

async function Lista() {
  const [lista, eu] = await Promise.all([api.sugestoes().catch(() => []), api.eu().catch(() => null)]);
  const socio = eu?.papel === "socio_admin";
  return (
    <Secao titulo={socio ? "Mensagens da equipe" : "Suas mensagens"} contagem={lista.length}>
      {!lista.length ? <Vazio texto="Nenhuma mensagem ainda." /> : (
        <ul className="divide-y divide-borda">
          {lista.map((s) => (
            <li key={s.id} className={`flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-start sm:justify-between ${s.resolvida_em ? "opacity-60" : ""}`}>
              <div className="min-w-0">
                <p className="text-xs text-texto-suave">
                  {TIPO[s.tipo]}{s.codigo ? ` ${s.codigo}` : ""} · {s.autor} · {dataBr(dataLocal(s.criado_em))}{s.tela ? ` · ${s.tela}` : ""}{s.com_diagnostico ? " · com diagnóstico" : ""}
                  {s.encaminhada_em ? " · enviada ao suporte" : s.erro_envio ? ` · não enviada: ${s.erro_envio}` : ""}{s.resolvida_em ? " · resolvida" : ""}
                </p>
                <p className="whitespace-pre-wrap">{s.texto}</p>
                {s.resposta && (
                  <div className="mt-2 rounded-md border-l-2 border-ok bg-fundo px-3 py-2">
                    <p className="text-xs font-medium text-ok">Resposta do suporte{s.respondida_em ? ` · ${dataBr(dataLocal(s.respondida_em))}` : ""}</p>
                    <p className="whitespace-pre-wrap">{s.resposta}</p>
                  </div>
                )}
                {s.tipo === "ajuda" && !s.resposta && s.encaminhada_em && !s.resolvida_em && <p className="text-xs text-texto-suave">Aguardando a resposta do suporte.</p>}
              </div>
              {socio && !s.resolvida_em && (
                <FormAcao acao={marcarSugestaoResolvida} rotulo="Resolvida" variante="secundario" className="flex shrink-0 items-center text-xs"><input type="hidden" name="id" value={s.id} /></FormAcao>
              )}
            </li>
          ))}
        </ul>
      )}
    </Secao>
  );
}
