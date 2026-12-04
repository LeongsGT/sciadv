import type { Metadata } from "next";
import { Suspense } from "react";
import { aceitarTermos } from "@/app/acoes";
import { Carregando, Secao } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { TextoTermos } from "@/components/termos";
import { api } from "@/lib/api";
import { dataBr, dataLocal } from "@/lib/formato";

export const metadata: Metadata = { title: "Termos de uso e privacidade" };

export default function Termos() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Termos de uso e privacidade</h1>
      </div>
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

async function Conteudo() {
  const t = await api.termos().catch(() => null);
  return (
    <>
      <Secao titulo={`Versão ${t?.versao ?? ""}`}>
        <div className="max-h-[60vh] overflow-y-auto px-4 pb-4" tabIndex={0} role="region" aria-label="Texto dos termos">
          <TextoTermos />
        </div>
      </Secao>
      {t && (t.aceitoEm ? (
        <p className="text-sm text-texto-suave">Você aceitou esta versão em {dataBr(dataLocal(t.aceitoEm))}.</p>
      ) : (
        <FormAcao acao={aceitarTermos} rotulo="Aceitar e continuar" pendente="Registrando…" className="flex flex-col gap-3 text-sm">
          <input type="hidden" name="versao" value={t.versao} />
          <p>Para continuar usando o SciAdv, leia e aceite a versão atual.</p>
          <label className="flex items-start gap-2">
            <input type="checkbox" name="li" required className="mt-1" />
            <span>Li e concordo com os termos de uso e a política de privacidade.</span>
          </label>
        </FormAcao>
      ))}
    </>
  );
}
