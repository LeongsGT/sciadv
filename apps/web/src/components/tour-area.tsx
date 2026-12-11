"use client";

import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { tourDaArea } from "@/lib/tours-area";

const CHAVE = "sciadv_tours_area_vistos";
const ouvintes = new Set<() => void>();

function assinar(fn: () => void) {
  ouvintes.add(fn);
  return () => { ouvintes.delete(fn); };
}

function lerVistos(): string {
  try {
    return localStorage.getItem(CHAVE) ?? "";
  } catch {
    return "";
  }
}

function marcarVisto(chaveArea: string) {
  try {
    const atuais = new Set(lerVistos().split(",").filter(Boolean));
    atuais.add(chaveArea);
    localStorage.setItem(CHAVE, [...atuais].join(","));
  } catch { /* sem armazenamento */ }
  for (const fn of ouvintes) fn();
}

/**
 * Tour contextual por área (backlog 465): cartão discreto e não bloqueante exibido na primeira
 * visita a um módulo, explicando os recursos principais daquela tela.
 */
export function TourAreaBanner() {
  const caminho = usePathname();
  const vistos = useSyncExternalStore(assinar, lerVistos, () => "__ssr__");
  if (vistos === "__ssr__") return null;

  const tour = tourDaArea(caminho);
  if (!tour) return null;

  const listaVistos = new Set(vistos.split(",").filter(Boolean));
  if (listaVistos.has(tour.chave)) return null;

  return (
    <aside
      aria-label={tour.titulo}
      className="mb-4 rounded-lg border border-destaque/35 bg-superficie px-4 py-3 text-sm print:hidden"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="font-semibold text-destaque">{tour.titulo}</p>
        <button
          type="button"
          onClick={() => marcarVisto(tour.chave)}
          className="rounded-md border border-borda px-2.5 py-1 text-xs hover:bg-fundo"
        >
          Entendi, não mostrar de novo
        </button>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {tour.passos.map((p) => (
          <div key={p.titulo} className="rounded-md bg-fundo px-3 py-2">
            <p className="text-xs font-medium">{p.titulo}</p>
            <p className="mt-0.5 text-xs text-texto-suave">{p.texto}</p>
          </div>
        ))}
      </div>
    </aside>
  );
}
