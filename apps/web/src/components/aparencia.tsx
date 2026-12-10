'use client';

import { useSyncExternalStore } from 'react';
import { IDIOMAS, type Idioma } from '@/lib/i18n';

type Tema = 'sistema' | 'claro' | 'escuro';
type Fonte = 'normal' | 'grande' | 'maior';
type Leve = 'nao' | 'sim';

const ler = <T extends string>(chave: string, padrao: T, validos: readonly T[]): T => {
  try {
    const v = localStorage.getItem(chave) as T | null;
    return v && validos.includes(v) ? v : padrao;
  } catch {
    return padrao;
  }
};

/** Aplica no <html> (o script do layout faz o mesmo antes de a página aparecer) e guarda. */
function aplicar(t: Tema, f: Fonte, leve: Leve, idioma: Idioma) {
  const d = document.documentElement;
  if (t === 'sistema') d.removeAttribute('data-tema'); else d.setAttribute('data-tema', t);
  if (f === 'normal') d.removeAttribute('data-fonte'); else d.setAttribute('data-fonte', f);
  if (leve === 'sim') d.setAttribute('data-leve', 'sim'); else d.removeAttribute('data-leve');
  d.lang = idioma;
  try {
    localStorage.setItem('sciadv_tema', t);
    localStorage.setItem('sciadv_fonte', f);
    localStorage.setItem('sciadv_leve', leve);
    localStorage.setItem('sciadv_idioma', idioma);
    document.cookie = `sciadv_idioma=${encodeURIComponent(idioma)}; path=/; max-age=31536000; samesite=lax`;
  } catch { /* navegador sem armazenamento: vale só nesta página */ }
  window.dispatchEvent(new Event('sciadv-aparencia'));
}

/** Tema, tamanho da letra (backlog 99), modo leve (460) e idioma (466), por computador. */
export function Aparencia() {
  const atual = useSyncExternalStore(
    (avisar) => { window.addEventListener('sciadv-aparencia', avisar); return () => window.removeEventListener('sciadv-aparencia', avisar); },
    () => [
      ler('sciadv_tema', 'sistema', ['sistema', 'claro', 'escuro'] as const),
      ler('sciadv_fonte', 'normal', ['normal', 'grande', 'maior'] as const),
      ler('sciadv_leve', 'nao', ['nao', 'sim'] as const),
      ler('sciadv_idioma', 'pt-BR', ['pt-BR', 'es', 'en'] as const),
    ].join('|'),
    () => 'sistema|normal|nao|pt-BR',
  );
  const [tema, fonte, leve, idioma] = atual.split('|') as [Tema, Fonte, Leve, Idioma];

  const opcao = (ativo: boolean) =>
    `rounded-md border px-3 py-1.5 text-sm ${ativo ? 'border-destaque bg-destaque text-superficie' : 'border-borda hover:bg-fundo'}`;

  return (
    <div className="flex flex-col gap-4 px-4 py-3 text-sm">
      <div>
        <p className="mb-1.5 text-xs text-texto-suave">Tema</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Tema">
          {([['sistema', 'Igual ao Windows'], ['claro', 'Claro'], ['escuro', 'Escuro']] as const).map(([v, r]) => (
            <button key={v} type="button" role="radio" aria-checked={tema === v} className={opcao(tema === v)}
                    onClick={() => aplicar(v, fonte, leve, idioma)}>{r}</button>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-1.5 text-xs text-texto-suave">Tamanho da letra</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Tamanho da letra">
          {([['normal', 'Normal', 'text-sm'], ['grande', 'Grande', 'text-base'], ['maior', 'Maior', 'text-lg']] as const).map(([v, r, c]) => (
            <button key={v} type="button" role="radio" aria-checked={fonte === v} className={`${opcao(fonte === v)} ${c}`}
                    onClick={() => aplicar(tema, v, leve, idioma)}>{r}</button>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-1.5 text-xs text-texto-suave">Desempenho (computador antigo ou internet lenta)</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Modo leve">
          {([['nao', 'Padrão'], ['sim', 'Modo leve (sem animações e sombras)']] as const).map(([v, r]) => (
            <button key={v} type="button" role="radio" aria-checked={leve === v} className={opcao(leve === v)}
                    onClick={() => aplicar(tema, fonte, v, idioma)}>{r}</button>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-1.5 text-xs text-texto-suave">Idioma da interface (menu e portal do cliente)</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Idioma da interface">
          {IDIOMAS.map((it) => (
            <button key={it.codigo} type="button" role="radio" aria-checked={idioma === it.codigo} className={opcao(idioma === it.codigo)}
                    onClick={() => aplicar(tema, fonte, leve, it.codigo)}>{it.rotulo}</button>
          ))}
        </div>
        <p className="mt-1 text-xs text-texto-suave">
          Termos jurídicos específicos do direito brasileiro continuam em português para evitar ambiguidade.
        </p>
      </div>
      <p className="text-xs text-texto-suave">Vale para este computador. Também dá para aumentar ou diminuir a tela toda com Ctrl + e Ctrl −.</p>
    </div>
  );
}
