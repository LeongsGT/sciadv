import type { Metadata } from "next";
import { CentralAjuda } from "@/components/central-ajuda";

export const metadata: Metadata = { title: "Central de ajuda" };

/** Central de ajuda (backlog 206): guias e a ajuda de todas as telas, com busca. */
export default function Ajuda() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Central de ajuda</h1>
        <p className="text-sm text-texto-suave">Guias passo a passo e a ajuda de cada tela. Em qualquer tela, F1 abre a ajuda dela.</p>
      </div>
      <CentralAjuda />
    </div>
  );
}
