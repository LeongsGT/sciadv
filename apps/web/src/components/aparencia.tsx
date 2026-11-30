'use client';

import { useSyncExternalStore } from 'react';

type Tema = 'sistema' | 'claro' | 'escuro';
type Fonte = 'normal' | 'grande' | 'maior';

const ler = <T extends string>(chave: string, padrao: T, validos: readonly T[]): T => {
  try {
    const v = localStorage.getItem(chave) as T | null;
    return v && validos.includes(v) ? v : padrao;
  } catch {
    return padrao;
  }
};

/** Aplica no <html> (o script do layout faz o mesmo antes de a página aparecer) e guarda. */
function aplicar(t: Tema, f: Fonte) {
  const d = document.documentElement;
  if (t === 'sistema') d.removeAttribute('data-tema'); else d.setAttribute('data-tema', t);
  if (f === 'normal') d.removeAttribute('data-fonte'); else d.setAttribute('data-fonte', f);
  try {
    localStorage.setItem('sciadv_tema', t);
    localStorage.setItem('sciadv_fonte', f);
  } catch { /* navegador sem armazenamento: vale só nesta página */ }
  window.dispatchEvent(new Event('sciadv-aparencia'));
}

/** Tema e tamanho da letra (backlog 99), por computador; valem na hora, sem recarregar. */
export function Aparencia() {
  // Lido do armazenamento do navegador; no servidor, o padrão (a tela corrige ao abrir).
  const atual = useSyncExternalStore(
    (avisar) => { window.addEventListener('sciadv-aparencia', avisar); return () => window.removeEventListener('sciadv-aparencia', avisar); },
    () => `${ler('sciadv_tema', 'sistema', ['sistema', 'claro', 'escuro'] as const)}|${ler('sciadv_fonte', 'normal', ['normal', 'grande', 'maior'] as const)}`,
    () => 'sistema|normal',
  );
  const [tema, fonte] = atual.split('|') as [Tema, Fonte];

  const opcao = (ativo: boolean) =>
    `rounded-md border px-3 py-1.5 text-sm ${ativo ? 'border-destaque bg-destaque text-superficie' : 'border-borda hover:bg-fundo'}`;

  return (
    <div className="flex flex-col gap-4 px-4 py-3 text-sm">
      <div>
        <p className="mb-1.5 text-xs text-texto-suave">Tema</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Tema">
          {([['sistema', 'Igual ao Windows'], ['claro', 'Claro'], ['escuro', 'Escuro']] as const).map(([v, r]) => (
            <button key={v} type="button" role="radio" aria-checked={tema === v} className={opcao(tema === v)}
                    onClick={() => aplicar(v, fonte)}>{r}</button>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-1.5 text-xs text-texto-suave">Tamanho da letra</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Tamanho da letra">
          {([['normal', 'Normal', 'text-sm'], ['grande', 'Grande', 'text-base'], ['maior', 'Maior', 'text-lg']] as const).map(([v, r, c]) => (
            <button key={v} type="button" role="radio" aria-checked={fonte === v} className={`${opcao(fonte === v)} ${c}`}
                    onClick={() => aplicar(tema, v)}>{r}</button>
          ))}
        </div>
      </div>
      <p className="text-xs text-texto-suave">Vale para este computador. Também dá para aumentar ou diminuir a tela toda com Ctrl + e Ctrl −.</p>
    </div>
  );
}
