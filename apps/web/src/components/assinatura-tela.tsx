"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { assinarNaTela } from "@/app/acoes";
import { botaoPrimario, botaoSecundario, campo, rotuloCampo } from "@/lib/estilos";

/** Quadro para o cliente assinar com o dedo (backlog 296). */
export function AssinaturaNaTela({ documentoId, nomeCliente }: { documentoId: string; nomeCliente: string }) {
  const tela = useRef<HTMLCanvasElement>(null);
  const desenhando = useRef(false);
  const [vazio, setVazio] = useState(true);
  const [nome, setNome] = useState(nomeCliente);
  const [cpf, setCpf] = useState("");
  const [declaracao, setDeclaracao] = useState("Li e concordo com o documento acima.");
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, iniciar] = useTransition();
  const router = useRouter();

  useEffect(() => {
    const c = tela.current!;
    const proporcao = window.devicePixelRatio || 1;
    c.width = c.clientWidth * proporcao;
    c.height = c.clientHeight * proporcao;
    const ctx = c.getContext("2d")!;
    ctx.scale(proporcao, proporcao);
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#111";
  }, []);

  const ponto = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    return [ev.clientX - r.left, ev.clientY - r.top] as const;
  };
  const comecar = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    ev.currentTarget.setPointerCapture(ev.pointerId);
    desenhando.current = true;
    const ctx = ev.currentTarget.getContext("2d")!;
    const [x, y] = ponto(ev);
    ctx.beginPath();
    ctx.moveTo(x, y);
  };
  const mover = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (!desenhando.current) return;
    const ctx = ev.currentTarget.getContext("2d")!;
    const [x, y] = ponto(ev);
    ctx.lineTo(x, y);
    ctx.stroke();
    setVazio(false);
  };
  const limpar = () => {
    const c = tela.current!;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    setVazio(true);
  };
  const enviar = () => iniciar(async () => {
    const r = await assinarNaTela(documentoId, { nome, cpf, declaracao, assinaturaPng: tela.current!.toDataURL("image/png") });
    if ("erro" in r) setErro(r.erro);
    else router.push(`/documento/${r.id}`);
  });

  return (
    <div className="flex flex-col gap-3">
      <div><label className={rotuloCampo} htmlFor="at-nome">Nome de quem assina</label><input id="at-nome" value={nome} onChange={(e) => setNome(e.target.value)} className={campo} /></div>
      <div><label className={rotuloCampo} htmlFor="at-cpf">CPF (opcional)</label><input id="at-cpf" value={cpf} onChange={(e) => setCpf(e.target.value)} inputMode="numeric" className={campo} /></div>
      <div><label className={rotuloCampo} htmlFor="at-decl">Declaração</label><input id="at-decl" value={declaracao} onChange={(e) => setDeclaracao(e.target.value)} maxLength={1000} className={campo} /></div>
      <p className={rotuloCampo} id="at-quadro">Assine no quadro com o dedo</p>
      <canvas ref={tela} aria-labelledby="at-quadro" role="img" onPointerDown={comecar} onPointerMove={mover} onPointerUp={() => { desenhando.current = false; }}
        className="h-48 w-full touch-none rounded-lg border-2 border-dashed border-borda bg-white" />
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={limpar} className={botaoSecundario}>Limpar</button>
        <button type="button" disabled={vazio || nome.trim().length < 3 || ocupado} onClick={enviar} className={botaoPrimario}>{ocupado ? "Guardando…" : "Concluir a assinatura"}</button>
      </div>
      {erro && <p role="alert" className="text-sm text-critico">{erro}</p>}
    </div>
  );
}
