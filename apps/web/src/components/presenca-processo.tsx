"use client";

import { useEffect, useRef, useState } from "react";
import { registrarPresencaProcessoAcao } from "@/app/acoes";

/**
 * Aviso de alteração simultânea no mesmo processo (backlog 463):
 * - Envia presença a cada 25 segundos enquanto a aba está visível.
 * - Mostra quem mais está aberto no mesmo processo agora.
 * - Avisa se o processo foi alterado por outra pessoa desde que a tela abriu, para não sobrescrever.
 */
export function PresencaProcesso({
  processoId,
  atualizadoEmInicial,
}: {
  processoId: string;
  atualizadoEmInicial: string;
}) {
  const [outros, setOutros] = useState<{ usuario_id: string; usuario_nome: string }[]>([]);
  const [alteradoPorOutro, setAlteradoPorOutro] = useState(false);
  const referencia = useRef(atualizadoEmInicial);

  useEffect(() => {
    let ativo = true;

    async function pulsar() {
      if (document.visibilityState !== "visible") return;
      const res = await registrarPresencaProcessoAcao(processoId);
      if (!ativo || !res) return;
      setOutros(res.outros);
      // Referência vazia significava silêncio para sempre: a comparação nunca acontecia e o aviso
      // nunca aparecia. Hoje a ficha manda o atualizado_em, mas se algum dia faltar de novo, o
      // pior caso passa a ser avisar só sobre mudanças a partir da primeira batida — e não nunca.
      if (!referencia.current && res.atualizado_em) referencia.current = res.atualizado_em;
      else if (res.atualizado_em && res.atualizado_em !== referencia.current) setAlteradoPorOutro(true);
    }

    void pulsar();
    const intervalo = setInterval(() => void pulsar(), 25_000);
    const aoFocar = () => void pulsar();
    document.addEventListener("visibilitychange", aoFocar);
    return () => {
      ativo = false;
      clearInterval(intervalo);
      document.removeEventListener("visibilitychange", aoFocar);
    };
  }, [processoId]);

  if (outros.length === 0 && !alteradoPorOutro) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-atencao/50 bg-atencao-fundo px-4 py-2.5 text-sm text-atencao print:hidden"
    >
      <div className="flex flex-col gap-0.5">
        {outros.length > 0 && (
          <p>
            <strong>Acesso simultâneo:</strong>{" "}
            {outros.map((o) => o.usuario_nome).join(", ")}{" "}
            {outros.length === 1 ? "também está" : "também estão"} neste processo agora.
          </p>
        )}
        {alteradoPorOutro && (
          <p>
            Este processo foi atualizado por outra pessoa enquanto você o visualizava. Recarregue antes de salvar para não sobrescrever o trabalho dela.
          </p>
        )}
      </div>
      {alteradoPorOutro && (
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="shrink-0 rounded-md border border-atencao bg-superficie px-3 py-1 text-xs font-medium text-texto hover:bg-fundo"
        >
          Recarregar agora
        </button>
      )}
    </div>
  );
}
