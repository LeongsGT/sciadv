import type { Metadata } from "next";
import { Secao } from "@/components/estado";
import { VistoNovidades } from "@/components/visto-novidades";
import { NOVIDADES } from "@/lib/novidades";

export const metadata: Metadata = { title: "O que mudou" };

/** Novidades de cada versão (backlog 209). Abrir esta tela conta como "visto". */
export default function Novidades() {
  const atual = process.env.SCIADV_VERSAO ?? null;
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">O que mudou</h1>
        <p className="text-sm text-texto-suave">Versão instalada: {atual ?? "desenvolvimento"}.</p>
      </div>
      {atual && <VistoNovidades versao={atual} />}
      {NOVIDADES.map((n) => (
        <Secao key={n.versao} titulo={`Versão ${n.versao}${n.versao === atual ? " (a sua)" : ""}`}>
          <div className="flex flex-col gap-3 px-4 py-3 text-sm">
            {n.destaques.map((d) => (
              <div key={d.area}>
                <h2 className="font-medium">{d.area}</h2>
                <ul className="mt-1 list-disc pl-5 text-texto-suave">
                  {d.itens.map((i) => <li key={i}>{i}</li>)}
                </ul>
              </div>
            ))}
          </div>
        </Secao>
      ))}
    </div>
  );
}
