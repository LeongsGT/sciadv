"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { registrarHistoricoAcao } from "@/app/acoes";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function classificarCaminho(caminho: string): { tipo: string; alvoId: string | null; padraoTitulo: string } | null {
  if (caminho === "/" || caminho === "/historico") return null;
  const partes = caminho.split("/").filter(Boolean);
  if (partes[0] === "processos" && partes[1] && UUID.test(partes[1])) {
    if (partes[2] === "pecas" && partes[3] && UUID.test(partes[3])) {
      return { tipo: "peca", alvoId: partes[3], padraoTitulo: "Peça do processo" };
    }
    return { tipo: "processo", alvoId: partes[1], padraoTitulo: "Ficha do processo" };
  }
  if (partes[0] === "clientes" && partes[1] && UUID.test(partes[1])) {
    return { tipo: "cliente", alvoId: partes[1], padraoTitulo: "Ficha do cliente" };
  }
  if (partes[0] === "documento" && partes[1] && UUID.test(partes[1])) {
    return { tipo: "documento", alvoId: partes[1], padraoTitulo: "Documento" };
  }
  return null;
}

/**
 * Registra discretamente os últimos processos, clientes, documentos e peças abertos (backlog 458)
 * para a pessoa retomar de onde parou em /historico.
 */
export function RastreadorHistorico() {
  const caminho = usePathname();
  const ultimo = useRef<string>("");

  useEffect(() => {
    if (!caminho || caminho === ultimo.current) return;
    const info = classificarCaminho(caminho);
    if (!info) return;
    ultimo.current = caminho;
    const timer = setTimeout(() => {
      const h1 = document.querySelector("main h1")?.textContent?.trim();
      const titulo = (h1 && h1.length >= 2 ? h1 : info.padraoTitulo).slice(0, 200);
      void registrarHistoricoAcao({
        tipo: info.tipo,
        alvoId: info.alvoId,
        titulo,
        caminho,
        acao: "abriu",
      });
    }, 600);
    return () => clearTimeout(timer);
  }, [caminho]);

  return null;
}
