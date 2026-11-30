'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { buscarGlobal, type ResultadoBusca } from '@/app/acoes';

const ATALHOS: ResultadoBusca[] = [
  { tipo: 'processo', titulo: 'Meu dia', detalhe: 'ir para', href: '/' },
  { tipo: 'processo', titulo: 'Intimações para triar', detalhe: 'ir para', href: '/intimacoes' },
  { tipo: 'cliente', titulo: 'Clientes', detalhe: 'ir para', href: '/clientes' },
  { tipo: 'cliente', titulo: 'Novo cliente', detalhe: 'criar', href: '/clientes/novo' },
  { tipo: 'processo', titulo: 'Processos', detalhe: 'ir para', href: '/processos' },
  { tipo: 'processo', titulo: 'Novo processo', detalhe: 'criar', href: '/processos/novo' },
  { tipo: 'tarefa', titulo: 'Tarefas', detalhe: 'ir para', href: '/tarefas' },
  { tipo: 'tarefa', titulo: 'Nova tarefa', detalhe: 'criar', href: '/tarefas?nova=1' },
  { tipo: 'processo', titulo: 'Agenda', detalhe: 'ir para', href: '/agenda' },
  { tipo: 'processo', titulo: 'Alertas', detalhe: 'ir para', href: '/alertas' },
  { tipo: 'processo', titulo: 'Configurações', detalhe: 'ir para', href: '/configuracoes' },
];

/** Barra de comando (Ctrl+K / Cmd+K): busca processos e tarefas e leva a qualquer tela (RF-X.2). */
export function BarraComando() {
  const [aberta, setAberta] = useState(false);
  const [termo, setTermo] = useState('');
  const [resultados, setResultados] = useState<ResultadoBusca[]>([]);
  const [ativo, setAtivo] = useState(0);
  const [buscando, iniciar] = useTransition();
  const router = useRouter();
  const campo = useRef<HTMLInputElement>(null);

  const abrir = () => {
    setTermo('');
    setResultados([]);
    setAtivo(0);
    setAberta(true);
  };

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (aberta) setAberta(false);
        else abrir();
      } else if (e.key === 'Escape') {
        setAberta(false);
      }
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [aberta]);

  useEffect(() => {
    if (termo.trim().length < 2) return;
    const t = setTimeout(() => iniciar(async () => {
      setResultados(await buscarGlobal(termo));
      setAtivo(0);
    }), 200);
    return () => clearTimeout(t);
  }, [termo]);

  const minusculo = termo.trim().toLowerCase();
  const lista = termo.trim().length < 2
    ? ATALHOS
    : [...ATALHOS.filter((a) => a.titulo.toLowerCase().includes(minusculo)), ...resultados];

  const ir = (r: ResultadoBusca | undefined) => {
    if (!r) return;
    setAberta(false);
    router.push(r.href);
  };

  return (
    <>
      <button type="button" onClick={abrir} data-busca aria-keyshortcuts="Control+K"
              className="mx-2 mb-2 hidden items-center justify-between rounded-md border border-borda px-3 py-1.5 text-left text-xs text-texto-suave hover:bg-fundo md:flex">
        Buscar… <kbd className="font-mono">Ctrl K</kbd>
      </button>
      {aberta && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-[12vh]" onClick={() => setAberta(false)}>
          <div role="dialog" aria-label="Buscar e navegar" onClick={(e) => e.stopPropagation()}
               className="w-full max-w-xl overflow-hidden rounded-lg border border-borda bg-superficie shadow-xl">
            <input
              ref={campo}
              autoFocus
              value={termo}
              onChange={(e) => setTermo(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setAtivo((i) => Math.min(i + 1, lista.length - 1)); }
                if (e.key === 'ArrowUp') { e.preventDefault(); setAtivo((i) => Math.max(i - 1, 0)); }
                if (e.key === 'Enter') { e.preventDefault(); ir(lista[ativo]); }
              }}
              placeholder="Número CNJ, cliente, parte, tarefa ou tela…"
              aria-label="Buscar"
              className="w-full border-b border-borda bg-transparent px-4 py-3 text-sm outline-none"
            />
            <ul className="max-h-[50vh] overflow-y-auto py-1" role="listbox">
              {lista.length === 0 && (
                <li className="px-4 py-3 text-sm text-texto-suave">{buscando ? 'Buscando…' : 'Nada encontrado.'}</li>
              )}
              {lista.map((r, i) => (
                <li key={`${r.href}-${r.titulo}`} role="option" aria-selected={i === ativo}>
                  <button type="button" onMouseEnter={() => setAtivo(i)} onClick={() => ir(r)}
                          className={`flex w-full items-baseline justify-between gap-3 px-4 py-2 text-left text-sm ${i === ativo ? 'bg-fundo' : ''}`}>
                    <span className={r.titulo.match(/^\d{7}-/) ? 'font-mono' : ''}>{r.titulo}</span>
                    <span className="truncate text-xs text-texto-suave">{r.detalhe}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="border-t border-borda px-4 py-2 text-[11px] text-texto-suave">↑ ↓ para escolher · Enter para abrir · Esc para fechar</p>
          </div>
        </div>
      )}
    </>
  );
}
