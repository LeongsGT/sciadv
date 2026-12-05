"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { apagarTudo, atualizarPacote, fila, limparFila, OPCAO } from "@/lib/offline-celular";
import { botaoSecundario } from "@/lib/estilos";

const INTERVALO = 30 * 60_000;

/** Fica no layout: com a opção ligada e internet, renova o pacote e manda as tarefas anotadas sem conexão (backlog 291). */
export function SincronizarCelular() {
  useEffect(() => {
    if (localStorage.getItem(OPCAO) !== "sim") return;
    const rodar = async () => {
      if (!navigator.onLine) return;
      try {
        const pendentes = await fila();
        if (pendentes.length) {
          const r = await fetch("/offline/sincronizar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ itens: pendentes }) });
          if (r.ok) await limparFila(pendentes.map((p) => p.id));
        }
        const p = await fetch("/offline/pacote", { cache: "no-store" });
        if (p.ok) await atualizarPacote(await p.json());
      } catch { /* sem conexão de novo: tenta na próxima */ }
    };
    void rodar();
    const t = setInterval(rodar, INTERVALO);
    window.addEventListener("online", rodar);
    return () => { clearInterval(t); window.removeEventListener("online", rodar); };
  }, []);
  return null;
}

/** Ligar ou desligar o "meu dia sem internet" neste aparelho. */
export function OpcaoCelularOffline() {
  // A opção fica no próprio aparelho: lida no navegador (no servidor, ainda não se sabe).
  const salvo = useSyncExternalStore(() => () => undefined, () => localStorage.getItem(OPCAO) === "sim", () => null);
  const [escolha, setLigado] = useState<boolean | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const ligado = escolha ?? salvo;
  if (ligado === null) return null;
  const alternar = async () => {
    if (ligado) {
      await apagarTudo();
      setLigado(false);
      setMsg("Desligado: os dados guardados neste aparelho foram apagados.");
      return;
    }
    localStorage.setItem(OPCAO, "sim");
    try {
      const p = await fetch("/offline/pacote", { cache: "no-store" });
      if (!p.ok) throw new Error();
      await atualizarPacote(await p.json());
      setLigado(true);
      setMsg("Ligado: sem internet, abra o SciAdv e veja os prazos, a agenda e as tarefas; o que anotar vai quando a conexão voltar.");
    } catch {
      localStorage.removeItem(OPCAO);
      setMsg("Não foi possível guardar agora. Tente de novo com internet.");
    }
  };
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-texto-suave">
        Guarda neste aparelho os seus prazos (45 dias), a agenda e as tarefas, cifrados com uma chave que não sai dele. Vale por 3 dias e é renovado
        sozinho com internet. Use só no seu celular: desligar ou sair da conta apaga tudo.
      </p>
      <div><button type="button" onClick={alternar} className={botaoSecundario}>{ligado ? "Desligar e apagar deste aparelho" : "Guardar meu dia neste aparelho"}</button></div>
      {msg && <p role="status" className="text-xs">{msg}</p>}
    </div>
  );
}

/** Na tela de entrada depois do "Sair": quem saiu da conta não deixa dados no aparelho. */
export function LimparCelularAoSair() {
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("saiu") === "1" && localStorage.getItem(OPCAO)) void apagarTudo();
  }, []);
  return null;
}
