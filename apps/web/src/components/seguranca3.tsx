"use client";

import { useState, useTransition } from "react";
import { gerarCodigosRecuperacao, verSenhaDoCofre } from "@/app/acoes";
import { botaoSecundario, campo } from "@/lib/estilos";

/** Códigos de recuperação (backlog 278): aparecem uma vez; gerar de novo invalida os anteriores. */
export function CodigosRecuperacao({ restantes, podeGerar }: { restantes: number; podeGerar: boolean }) {
  const [codigos, setCodigos] = useState<string[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, iniciar] = useTransition();
  const gerar = () => iniciar(async () => {
    const r = await gerarCodigosRecuperacao();
    if ("erro" in r) setErro(r.erro); else { setErro(null); setCodigos(r.codigos); }
  });
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-texto-suave">
        Para entrar se perder o celular do aplicativo autenticador. Cada código vale uma vez; os sócios são avisados quando um é usado.
        {restantes > 0 ? ` Você tem ${restantes} código(s) sem usar.` : " Você ainda não tem códigos."}
      </p>
      {codigos ? (
        <div role="status" className="rounded-md border border-atencao/50 bg-atencao-fundo px-3 py-2">
          <p className="font-medium">Guarde agora, fora do computador (impresso ou no gerenciador de senhas). Eles não aparecem de novo:</p>
          <ul className="mt-2 grid grid-cols-2 gap-1 font-mono sm:grid-cols-5">{codigos.map((c) => <li key={c}>{c}</li>)}</ul>
        </div>
      ) : (
        <div>
          <button type="button" disabled={ocupado || !podeGerar} onClick={gerar} className={botaoSecundario}>
            {restantes > 0 ? "Gerar códigos novos (os atuais deixam de valer)" : "Gerar códigos de recuperação"}
          </button>
          {!podeGerar && <p className="mt-1 text-xs text-texto-suave">Ligue a verificação em duas etapas primeiro.</p>}
        </div>
      )}
      {erro && <p role="alert" className="text-critico">{erro}</p>}
    </div>
  );
}

/** Mostra a senha guardada no cofre (backlog 276), com o motivo registrado. */
export function VerSenha({ id, nome }: { id: string; nome: string }) {
  const [motivo, setMotivo] = useState("");
  const [senha, setSenha] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, iniciar] = useTransition();
  const ver = () => iniciar(async () => {
    const r = await verSenhaDoCofre(id, motivo);
    if ("erro" in r) setErro(r.erro); else { setErro(null); setSenha(r.senha); }
  });
  if (senha !== null) {
    return (
      <p className="flex flex-wrap items-center gap-2 text-sm" role="status">
        Senha: <span className="rounded bg-fundo px-2 py-0.5 font-mono">{senha}</span>
        <button type="button" onClick={() => setSenha(null)} className="text-xs text-destaque underline">Esconder</button>
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <input value={motivo} onChange={(e) => setMotivo(e.target.value)} aria-label={`Motivo para ver a senha de ${nome}`} placeholder="Para que vai usar" className={`${campo} w-56`} />
      <button type="button" disabled={ocupado || motivo.trim().length < 3} onClick={ver} className={botaoSecundario}>Ver senha</button>
      {erro && <span role="alert" className="text-critico">{erro}</span>}
    </div>
  );
}
