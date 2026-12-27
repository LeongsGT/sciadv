'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';

function estaAtivo(caminho: string, href: string) {
  return href === '/' ? caminho === '/' : caminho === href || caminho.startsWith(`${href}/`);
}

/** Ícones das telas do dia a dia, desenhados aqui para não depender de biblioteca. */
const ICONES: Record<string, React.ReactNode> = {
  casa: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  caixa: <><path d="M3 13h5l2 3h4l2-3h5" /><path d="M5 5h14l2 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z" /></>,
  relogio: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  pasta: <path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />,
  pessoas: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.7-3.4 3.3-5.5 6.5-5.5s5.8 2.1 6.5 5.5" /><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c1.8.8 3 2.6 3.5 5.2" /></>,
  calendario: <><rect x="3" y="5" width="18" height="16" rx="1" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  check: <><rect x="3" y="3" width="18" height="18" rx="2" /><path d="m8 12 3 3 5-6" /></>,
  documento: <><path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" /><path d="M14 3v5h5M9 13h6M9 17h6" /></>,
  engrenagem: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></>,
};

export function Icone({ nome }: { nome: string }) {
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 opacity-70">
      {ICONES[nome]}
    </svg>
  );
}

export function NavLink({ href, children, icone }: { href: string; children: React.ReactNode; icone?: string }) {
  const caminho = usePathname();
  const ativo = estaAtivo(caminho, href);
  return (
    <Link
      href={href}
      aria-current={ativo ? 'page' : undefined}
      className={`flex items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm ${ativo ? 'bg-fundo font-medium text-texto' : 'text-texto/85 hover:bg-fundo'}`}
    >
      {icone && <Icone nome={icone} />}
      {children}
    </Link>
  );
}

/**
 * Grupo do menu que abre e fecha. Começa aberto quando a tela atual é dele, e lembra o que a
 * pessoa abriu ou fechou neste computador — assim o menu mostra só o que ela usa.
 */
export function GrupoMenu({ id, titulo, hrefs, children }: { id: string; titulo: string; hrefs: string[]; children: React.ReactNode }) {
  const caminho = usePathname();
  const contemAtual = hrefs.some((h) => estaAtivo(caminho, h));
  const chave = `sciadv_menu_${id}`;
  // O que a pessoa escolheu da última vez, guardado neste computador (null: nunca mexeu).
  const salvo = useSyncExternalStore(
    (avisar) => { window.addEventListener('storage', avisar); return () => window.removeEventListener('storage', avisar); },
    () => localStorage.getItem(chave),
    () => null,
  );
  const [escolha, setEscolha] = useState<boolean | null>(null);
  const aberto = contemAtual || (escolha ?? salvo === '1');

  function alternar() {
    const novo = !aberto;
    setEscolha(novo);
    localStorage.setItem(chave, novo ? '1' : '0');
  }

  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={alternar}
        aria-expanded={aberto}
        className="flex items-center justify-between rounded-md px-3 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wider text-texto-suave hover:bg-fundo hover:text-texto"
      >
        {titulo}
        <svg aria-hidden width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={`transition-transform ${aberto ? 'rotate-90' : ''}`}>
          <path d="m9 6 6 6-6 6" />
        </svg>
      </button>
      {aberto && <div className="flex flex-col gap-0.5 pb-1 pl-2">{children}</div>}
    </div>
  );
}

/** Nome da pessoa no rodapé do menu; ao clicar, abre os atalhos pessoais e do escritório. */
export function MenuUsuario({ resumo, children }: { resumo: React.ReactNode; children: React.ReactNode }) {
  const caminho = usePathname();
  // Aberto só na tela em que foi aberto: ao ir para outra tela, fecha sozinho.
  const [abertoEm, setAbertoEm] = useState<string | null>(null);
  const aberto = abertoEm === caminho;
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={() => setAbertoEm(aberto ? null : caminho)}
        aria-expanded={aberto}
        className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left hover:bg-fundo"
      >
        <span className="min-w-0">{resumo}</span>
        <svg aria-hidden width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={`shrink-0 transition-transform ${aberto ? '-rotate-90' : 'rotate-90'}`}>
          <path d="m9 6 6 6-6 6" />
        </svg>
      </button>
      {aberto && <div className="flex flex-col gap-0.5 border-l border-borda pl-2">{children}</div>}
    </div>
  );
}
