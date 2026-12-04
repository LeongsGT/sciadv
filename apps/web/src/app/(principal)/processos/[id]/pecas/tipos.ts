import type { TipoPeca } from "@/lib/api";

export const TIPOS_PECA: Record<TipoPeca, string> = {
  peticao_inicial: "Petição inicial", contestacao: "Contestação", replica: "Réplica", recurso: "Recurso",
  contrarrazoes: "Contrarrazões", manifestacao: "Manifestação", outra: "Outra",
};
