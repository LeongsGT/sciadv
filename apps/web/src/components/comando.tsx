'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { buscarGlobal, type ResultadoBusca } from '@/app/acoes';
import {
  ATALHOS_AGENDA, ATALHOS_CRIAR, ATALHOS_GERAIS, ATALHOS_NAVEGACAO, editandoTexto,
} from '@/lib/atalhos';

const TELAS: ResultadoBusca[] = [
  { tipo: 'tela', titulo: 'Meu dia', detalhe: 'ir para', href: '/' },
  { tipo: 'tela', titulo: 'Intimações para triar', detalhe: 'ir para', href: '/intimacoes' },
  { tipo: 'tela', titulo: 'Prazos', detalhe: 'ir para', href: '/prazos' },
  { tipo: 'tela', titulo: 'Clientes', detalhe: 'ir para', href: '/clientes' },
  { tipo: 'tela', titulo: 'Novo cliente', detalhe: 'criar', href: '/clientes/novo' },
  { tipo: 'tela', titulo: 'Contatos e pessoas', detalhe: 'ir para', href: '/contatos' },
  { tipo: 'tela', titulo: 'Processos', detalhe: 'ir para', href: '/processos' },
  { tipo: 'tela', titulo: 'Novo processo', detalhe: 'criar', href: '/processos/novo' },
  { tipo: 'tela', titulo: 'Tarefas', detalhe: 'ir para', href: '/tarefas' },
  { tipo: 'tela', titulo: 'Nova tarefa', detalhe: 'criar', href: '/tarefas?nova=1' },
  { tipo: 'tela', titulo: 'Agenda', detalhe: 'ir para', href: '/agenda' },
  { tipo: 'tela', titulo: 'Documentos', detalhe: 'ir para', href: '/documentos' },
  { tipo: 'tela', titulo: 'Modelos e blocos', detalhe: 'ir para', href: '/modelos' },
  { tipo: 'tela', titulo: 'Lixeira e duplicados', detalhe: 'ir para', href: '/lixeira' },
  { tipo: 'tela', titulo: 'Procurações', detalhe: 'ir para', href: '/procuracoes' },
  { tipo: 'tela', titulo: 'Arquivo físico e malote', detalhe: 'ir para', href: '/arquivo-fisico' },
  { tipo: 'tela', titulo: 'Financeiro', detalhe: 'ir para', href: '/financeiro' },
  { tipo: 'tela', titulo: 'Jurimetria e painel do sócio', detalhe: 'ir para', href: '/jurimetria' },
  { tipo: 'tela', titulo: 'Relatórios', detalhe: 'ir para', href: '/relatorios' },
  { tipo: 'tela', titulo: 'Alertas', detalhe: 'ir para', href: '/alertas' },
  { tipo: 'tela', titulo: 'Configurações', detalhe: 'ir para', href: '/configuracoes' },
];

const ROTULO_TIPO: Record<ResultadoBusca['tipo'], string> = {
  processo: 'Processo',
  cliente: 'Cliente',
  pessoa: 'Pessoa',
  prazo: 'Prazo',
  documento: 'Documento',
  tarefa: 'Tarefa',
  tela: 'Tela',
};

/**
 * Busca única (Ctrl+K / Cmd+K, backlog 449) e atalhos de teclado globais com lista na tela (?, backlog 450).
 */
export function BarraComando() {
  const [aberta, setAberta] = useState(false);
  const [atalhosAberto, setAtalhosAberto] = useState(false);
  const [termo, setTermo] = useState('');
  const [resultados, setResultados] = useState<ResultadoBusca[]>([]);
  const [ativo, setAtivo] = useState(0);
  const [buscando, iniciar] = useTransition();
  const router = useRouter();
  const campo = useRef<HTMLInputElement>(null);
  const prefixo = useRef<{ tecla: 'g' | 'n'; expira: number } | null>(null);

  const abrirBusca = () => {
    setAtalhosAberto(false);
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
        else abrirBusca();
        return;
      }
      if (e.key === 'Escape') {
        setAberta(false);
        setAtalhosAberto(false);
        prefixo.current = null;
        return;
      }
      if (aberta || e.ctrlKey || e.metaKey || e.altKey || editandoTexto(e.target)) return;

      if (e.key === '?') {
        e.preventDefault();
        setAtalhosAberto((v) => !v);
        return;
      }
      if (atalhosAberto) return;

      const k = e.key.toLowerCase();
      const agora = Date.now();
      if (prefixo.current && agora <= prefixo.current.expira) {
        const mapa = prefixo.current.tecla === 'g' ? ATALHOS_NAVEGACAO : ATALHOS_CRIAR;
        const destino = mapa[k];
        prefixo.current = null;
        if (destino) {
          e.preventDefault();
          router.push(destino.href);
        }
        return;
      }
      if (k === 'g' || k === 'n') {
        prefixo.current = { tecla: k, expira: agora + 1000 };
      }
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [aberta, atalhosAberto, router]);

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
    ? TELAS
    : [...TELAS.filter((a) => a.titulo.toLowerCase().includes(minusculo)), ...resultados];

  const ir = (r: ResultadoBusca | undefined) => {
    if (!r) return;
    setAberta(false);
    router.push(r.href);
  };

  return (
    <>
      <div className="mx-2 mb-2 hidden gap-1 md:flex md:group-data-[recolhido=sim]/menu:hidden">
        <button type="button" onClick={abrirBusca} data-busca aria-keyshortcuts="Control+K"
                className="flex flex-1 items-center justify-between rounded-md border border-borda px-3 py-1.5 text-left text-xs text-texto-suave hover:bg-fundo">
          Buscar… <kbd className="font-mono">Ctrl K</kbd>
        </button>
        <button type="button" onClick={() => setAtalhosAberto(true)} aria-label="Atalhos de teclado" title="Atalhos de teclado (?)" aria-keyshortcuts="?"
                className="rounded-md border border-borda px-2 py-1.5 font-mono text-xs text-texto-suave hover:bg-fundo">
          ?
        </button>
      </div>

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
              placeholder="Processo, cliente, prazo, documento, pessoa, tarefa ou tela…"
              aria-label="Buscar"
              className="w-full border-b border-borda bg-transparent px-4 py-3 text-sm outline-none"
            />
            <ul className="max-h-[50vh] overflow-y-auto py-1" role="listbox">
              {lista.length === 0 && (
                <li className="px-4 py-3 text-sm text-texto-suave">{buscando ? 'Buscando…' : 'Nada encontrado.'}</li>
              )}
              {lista.map((r, i) => (
                <li key={`${r.tipo}-${r.href}-${r.titulo}-${i}`} role="option" aria-selected={i === ativo}>
                  <button type="button" onMouseEnter={() => setAtivo(i)} onClick={() => ir(r)}
                          className={`flex w-full items-baseline justify-between gap-3 px-4 py-2 text-left text-sm ${i === ativo ? 'bg-fundo' : ''}`}>
                    <span className="flex min-w-0 items-baseline gap-2">
                      <span className="shrink-0 rounded bg-fundo px-1.5 py-0.5 text-[10px] font-medium text-texto-suave">
                        {ROTULO_TIPO[r.tipo]}
                      </span>
                      <span className={`truncate ${r.titulo.match(/^\d{7}-/) ? 'font-mono' : ''}`}>{r.titulo}</span>
                    </span>
                    <span className="shrink-0 truncate text-xs text-texto-suave">{r.detalhe}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="border-t border-borda px-4 py-2 text-[11px] text-texto-suave">
              ↑ ↓ para escolher · Enter para abrir · Esc para fechar · aperte <kbd className="font-mono">?</kbd> fora de campos para ver todos os atalhos
            </p>
          </div>
        </div>
      )}

      {atalhosAberto && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-[8vh]" onClick={() => setAtalhosAberto(false)}>
          <div role="dialog" aria-label="Atalhos de teclado" onClick={(e) => e.stopPropagation()}
               className="max-h-[80vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-borda bg-superficie p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold">Atalhos de teclado</h2>
              <button type="button" onClick={() => setAtalhosAberto(false)} className="rounded-md border border-borda px-2.5 py-1 text-xs hover:bg-fundo">
                Fechar (Esc)
              </button>
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-texto-suave">Geral</h3>
                <ul className="flex flex-col gap-1.5 text-sm">
                  {ATALHOS_GERAIS.map((a) => (
                    <li key={a.descricao} className="flex items-center justify-between gap-2">
                      <span>{a.descricao}</span>
                      <span className="flex shrink-0 gap-1">
                        {a.teclas.map((t) => <kbd key={t} className="rounded border border-borda bg-fundo px-1.5 py-0.5 font-mono text-xs">{t}</kbd>)}
                      </span>
                    </li>
                  ))}
                </ul>
                <h3 className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-texto-suave">Criar (aperte N e depois a letra)</h3>
                <ul className="flex flex-col gap-1.5 text-sm">
                  {Object.entries(ATALHOS_CRIAR).map(([k, v]) => (
                    <li key={k} className="flex items-center justify-between gap-2">
                      <span>{v.descricao}</span>
                      <span className="flex shrink-0 gap-1">
                        <kbd className="rounded border border-borda bg-fundo px-1.5 py-0.5 font-mono text-xs">N</kbd>
                        <kbd className="rounded border border-borda bg-fundo px-1.5 py-0.5 font-mono text-xs uppercase">{k}</kbd>
                      </span>
                    </li>
                  ))}
                </ul>
                <h3 className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-texto-suave">Na Agenda</h3>
                <ul className="flex flex-col gap-1.5 text-sm">
                  {ATALHOS_AGENDA.map((a) => (
                    <li key={a.descricao} className="flex items-center justify-between gap-2">
                      <span>{a.descricao}</span>
                      <span className="flex shrink-0 gap-1">
                        {a.teclas.map((t) => <kbd key={t} className="rounded border border-borda bg-fundo px-1.5 py-0.5 font-mono text-xs">{t}</kbd>)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-texto-suave">Ir para (aperte G e depois a letra)</h3>
                <ul className="flex flex-col gap-1.5 text-sm">
                  {Object.entries(ATALHOS_NAVEGACAO).map(([k, v]) => (
                    <li key={k} className="flex items-center justify-between gap-2">
                      <span>{v.descricao}</span>
                      <span className="flex shrink-0 gap-1">
                        <kbd className="rounded border border-borda bg-fundo px-1.5 py-0.5 font-mono text-xs">G</kbd>
                        <kbd className="rounded border border-borda bg-fundo px-1.5 py-0.5 font-mono text-xs uppercase">{k}</kbd>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
