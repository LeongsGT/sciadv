"use client";

import { useState, useTransition } from "react";
import { salvarTelaInicialAcao } from "@/app/acoes";
import type { BlocoInicioId, ConfigBlocoInicio } from "@/lib/api";

const ROTULOS: Record<BlocoInicioId, string> = {
  alertas: "Alertas críticos",
  indicadores: "Resumo de intimações e revisões",
  prazos: "Prazos fatais",
  tarefas: "Minhas tarefas",
  audiencias: "Agenda de hoje",
  revisao: "Aguardando sua revisão",
  aniversariantes: "Aniversariantes do mês",
};

const PADRAO: ConfigBlocoInicio[] = [
  { id: "alertas", visivel: true },
  { id: "indicadores", visivel: true },
  { id: "prazos", visivel: true },
  { id: "tarefas", visivel: true },
  { id: "audiencias", visivel: true },
  { id: "revisao", visivel: true },
  { id: "aniversariantes", visivel: true },
];

/**
 * Painel de personalização da tela inicial "Meu dia" (backlog 451):
 * cada pessoa escolhe quais blocos quer ver e em que ordem.
 */
export function PersonalizarInicio({ inicial }: { inicial: ConfigBlocoInicio[] }) {
  const [aberto, setAberto] = useState(false);
  const [blocos, setBlocos] = useState<ConfigBlocoInicio[]>(inicial);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();

  function alternar(id: BlocoInicioId) {
    setBlocos((lista) => lista.map((b) => (b.id === id ? { ...b, visivel: !b.visivel } : b)));
  }

  function mover(indice: number, delta: -1 | 1) {
    setBlocos((lista) => {
      const destino = indice + delta;
      if (destino < 0 || destino >= lista.length) return lista;
      const copia = [...lista];
      const [item] = copia.splice(indice, 1);
      copia.splice(destino, 0, item!);
      return copia;
    });
  }

  function salvar(lista: ConfigBlocoInicio[]) {
    setErro(null);
    setMensagem(null);
    if (!lista.some((b) => b.visivel)) {
      setErro("Mantenha pelo menos um bloco visível.");
      return;
    }
    iniciar(async () => {
      const res = await salvarTelaInicialAcao(lista);
      if (res?.erro) setErro(res.erro);
      else {
        setMensagem(res?.ok ?? "Tela inicial atualizada.");
        setAberto(false);
      }
    });
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setAberto((v) => !v)}
        aria-expanded={aberto}
        className="rounded-md border border-borda bg-superficie px-3 py-2 text-sm hover:bg-fundo"
      >
        Personalizar tela
      </button>

      {aberto && (
        <section
          aria-label="Personalizar blocos da tela inicial"
          className="mt-2 rounded-lg border border-borda bg-superficie p-4 shadow-sm"
        >
          <p className="text-sm font-medium">Escolha o que aparece no seu dia e em qual ordem</p>
          <ul className="mt-3 divide-y divide-borda rounded-md border border-borda">
            {blocos.map((b, i) => (
              <li key={b.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={b.visivel}
                    onChange={() => alternar(b.id)}
                  />
                  <span>{ROTULOS[b.id]}</span>
                </label>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => mover(i, -1)}
                    disabled={i === 0 || pendente}
                    aria-label={`Subir ${ROTULOS[b.id]}`}
                    className="rounded border border-borda px-2 py-0.5 text-xs hover:bg-fundo disabled:opacity-40"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => mover(i, 1)}
                    disabled={i === blocos.length - 1 || pendente}
                    aria-label={`Descer ${ROTULOS[b.id]}`}
                    className="rounded border border-borda px-2 py-0.5 text-xs hover:bg-fundo disabled:opacity-40"
                  >
                    ↓
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {erro && <p role="alert" className="mt-2 text-xs text-critico">{erro}</p>}
          {mensagem && <p role="status" className="mt-2 text-xs text-ok">{mensagem}</p>}

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={pendente}
              onClick={() => salvar(blocos)}
              className="rounded-md bg-destaque px-3 py-1.5 text-sm font-medium text-superficie disabled:opacity-50"
            >
              {pendente ? "Salvando…" : "Salvar ordem"}
            </button>
            <button
              type="button"
              disabled={pendente}
              onClick={() => { setBlocos(PADRAO); salvar(PADRAO); }}
              className="rounded-md border border-borda px-3 py-1.5 text-sm hover:bg-fundo disabled:opacity-50"
            >
              Restaurar padrão
            </button>
            <button
              type="button"
              onClick={() => setAberto(false)}
              className="rounded-md px-3 py-1.5 text-sm text-texto-suave hover:bg-fundo"
            >
              Fechar
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
