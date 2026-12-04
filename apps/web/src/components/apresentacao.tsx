'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

export type Slide = { titulo: string; itens: { rotulo: string; valor: string; detalhe?: string; tom?: 'ok' | 'critico' | 'atencao' }[]; barras?: { rotulo: string; valor: number }[] };

/**
 * Modo apresentação (backlog 197): um painel por vez, em letras grandes, para a reunião de sócios.
 * Setas ou espaço passam; F põe em tela cheia; a troca automática pode ser pausada.
 */
export function Apresentacao({ escritorio, data, slides }: { escritorio: string; data: string; slides: Slide[] }) {
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(false);
  const ir = useCallback((d: number) => setI((x) => (x + d + slides.length) % slides.length), [slides.length]);

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (['ArrowRight', ' ', 'PageDown'].includes(e.key)) { e.preventDefault(); ir(1); }
      if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); ir(-1); }
      if (e.key.toLowerCase() === 'f') void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [ir]);

  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => ir(1), 12_000);
    return () => clearInterval(t);
  }, [auto, ir]);

  const s = slides[i]!;
  const maior = Math.max(1, ...(s.barras ?? []).map((b) => b.valor));
  return (
    <main className="flex min-h-screen flex-col bg-fundo px-6 py-6 text-texto sm:px-12">
      <header className="flex flex-wrap items-center justify-between gap-3 text-sm text-texto-suave">
        <span>{escritorio} · {data}</span>
        <span className="flex items-center gap-3">
          <button type="button" onClick={() => setAuto((a) => !a)} className="rounded-md border border-borda px-2 py-1 hover:bg-superficie">{auto ? 'Pausar' : 'Passar sozinho'}</button>
          <button type="button" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())} className="rounded-md border border-borda px-2 py-1 hover:bg-superficie">Tela cheia (F)</button>
          <Link href="/equipe" className="rounded-md border border-borda px-2 py-1 hover:bg-superficie">Sair</Link>
        </span>
      </header>
      <section aria-live="polite" aria-label={`Painel ${i + 1} de ${slides.length}`} className="flex flex-1 flex-col justify-center gap-10 py-8">
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">{s.titulo}</h1>
        <dl className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {s.itens.map((x) => (
            <div key={x.rotulo} className="rounded-xl border border-borda bg-superficie p-6">
              <dt className="text-lg text-texto-suave">{x.rotulo}</dt>
              <dd className="mt-2">
                <span className={`block text-5xl font-semibold tabular-nums ${x.tom === 'critico' ? 'text-critico' : x.tom === 'atencao' ? 'text-atencao' : x.tom === 'ok' ? 'text-ok' : ''}`}>{x.valor}</span>
                {x.detalhe && <span className="mt-2 block text-base text-texto-suave">{x.detalhe}</span>}
              </dd>
            </div>
          ))}
        </dl>
        {s.barras && s.barras.length > 0 && (
          <ul className="flex flex-col gap-3">
            {s.barras.map((b) => (
              <li key={b.rotulo} className="flex items-center gap-4 text-xl">
                <span className="w-48 shrink-0 text-right text-texto-suave">{b.rotulo}</span>
                <span className="h-6 rounded bg-destaque" style={{ width: `${(b.valor / maior) * 60}%` }} />
                <span className="tabular-nums">{b.valor}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <footer className="flex items-center justify-between gap-3">
        <button type="button" onClick={() => ir(-1)} className="rounded-md border border-borda px-4 py-2 text-lg hover:bg-superficie" aria-label="Painel anterior">←</button>
        <span className="flex gap-2" aria-hidden="true">
          {slides.map((_, k) => <span key={k} className={`h-2 w-2 rounded-full ${k === i ? 'bg-destaque' : 'bg-borda'}`} />)}
        </span>
        <button type="button" onClick={() => ir(1)} className="rounded-md border border-borda px-4 py-2 text-lg hover:bg-superficie" aria-label="Próximo painel">→</button>
      </footer>
    </main>
  );
}
