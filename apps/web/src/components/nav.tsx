'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useState, useSyncExternalStore } from 'react';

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
  balao: <path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />,
  balanca: <><path d="M12 3v18M7 21h10M5 7h14" /><path d="m5 7-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0z" /></>,
  predio: <><rect x="4" y="3" width="16" height="18" rx="1" /><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2M10 21v-3h4v3" /></>,
  grafico: <><path d="M4 20V4M4 20h16" /><path d="M8 16v-5M12 16V8M16 16v-3" /></>,
  maleta: <><rect x="3" y="7" width="18" height="13" rx="1" /><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18" /></>,
  sair: <><path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4" /><path d="M10 17l-5-5 5-5M5 12h11" /></>,
  recolher: <path d="m15 6-6 6 6 6" />,
  expandir: <path d="m9 6 6 6-6 6" />,
};

// --- Barra recolhida ---------------------------------------------------------------------------
// A pessoa pode encolher o menu para uma faixa só com os ícones (botão no topo da barra). A escolha
// fica guardada neste computador. Só vale em tela larga: no celular o menu já é uma faixa no topo.

const CHAVE_RECOLHIDO = 'sciadv_menu_recolhido';
const ContextoMenu = createContext<{ recolhido: boolean; definir: (r: boolean) => void }>({ recolhido: false, definir: () => {} });
export const useMenuRecolhido = () => useContext(ContextoMenu);

const assinarArmazenamento = (avisar: () => void) => {
  window.addEventListener('storage', avisar);
  return () => window.removeEventListener('storage', avisar);
};

/** A barra lateral, com o estado aberta/recolhida para tudo o que está dentro dela. */
export function BarraLateral({ className, children }: { className: string; children: React.ReactNode }) {
  const salvo = useSyncExternalStore(assinarArmazenamento, () => localStorage.getItem(CHAVE_RECOLHIDO), () => null);
  const [escolha, setEscolha] = useState<boolean | null>(null);
  const recolhido = escolha ?? salvo === '1';
  const definir = (r: boolean) => {
    setEscolha(r);
    localStorage.setItem(CHAVE_RECOLHIDO, r ? '1' : '0');
  };
  return (
    <ContextoMenu.Provider value={{ recolhido, definir }}>
      <aside data-recolhido={recolhido ? 'sim' : 'nao'} className={`group/menu ${className} ${recolhido ? 'md:w-16' : 'md:w-60'}`}>
        {children}
      </aside>
    </ContextoMenu.Provider>
  );
}

/** Botão de recolher / abrir a barra (só em tela larga). */
export function BotaoRecolher() {
  const { recolhido, definir } = useMenuRecolhido();
  const rotulo = recolhido ? 'Abrir o menu' : 'Recolher o menu';
  return (
    <button type="button" onClick={() => definir(!recolhido)} aria-label={rotulo} title={rotulo} aria-expanded={!recolhido}
            className="hidden rounded-md p-1.5 text-texto-suave hover:bg-fundo hover:text-texto md:block">
      <Icone nome={recolhido ? 'expandir' : 'recolher'} />
    </button>
  );
}

/** Mostra o conteúdo só com a barra aberta (em tela larga). */
export function SoComBarraAberta({ children }: { children: React.ReactNode }) {
  const { recolhido } = useMenuRecolhido();
  return <div className={recolhido ? 'md:hidden' : undefined}>{children}</div>;
}

export function Icone({ nome }: { nome: string }) {
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 opacity-70">
      {ICONES[nome]}
    </svg>
  );
}

export function NavLink({ href, children, icone }: { href: string; children: React.ReactNode; icone?: string }) {
  const caminho = usePathname();
  const { recolhido } = useMenuRecolhido();
  const ativo = estaAtivo(caminho, href);
  const soIcone = recolhido && !!icone;
  return (
    <Link
      href={href}
      aria-current={ativo ? 'page' : undefined}
      title={soIcone && typeof children === 'string' ? children : undefined}
      className={`relative flex items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm ${soIcone ? 'md:justify-center md:px-0 md:py-2' : ''} ${ativo ? 'bg-destaque-suave font-medium text-destaque before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-destaque md:before:-left-0.5' : 'text-texto/80 hover:bg-fundo hover:text-texto'}`}
    >
      {icone && <Icone nome={icone} />}
      {soIcone ? <span className="md:sr-only">{children}</span> : children}
    </Link>
  );
}

/**
 * Grupo do menu que abre e fecha. Começa aberto quando a tela atual é dele, e lembra o que a
 * pessoa abriu ou fechou neste computador — assim o menu mostra só o que ela usa.
 */
export function GrupoMenu({ id, titulo, icone, hrefs, children }: { id: string; titulo: string; icone: string; hrefs: string[]; children: React.ReactNode }) {
  const caminho = usePathname();
  const barra = useMenuRecolhido();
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

  if (barra.recolhido) {
    // Recolhida: o ícone do grupo abre a barra já com o grupo aberto.
    return (
      <>
        <button type="button" title={titulo} aria-label={titulo}
                onClick={() => { setEscolha(true); localStorage.setItem(chave, '1'); barra.definir(false); }}
                className={`hidden items-center justify-center rounded-md py-2 hover:bg-fundo md:flex ${contemAtual ? 'bg-fundo text-texto' : 'text-texto/85'}`}>
          <Icone nome={icone} />
        </button>
        <div className="md:hidden">{children}</div>
      </>
    );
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
export function MenuUsuario({ resumo, iniciais, nome, children }: { resumo: React.ReactNode; iniciais: string; nome: string; children: React.ReactNode }) {
  const caminho = usePathname();
  const barra = useMenuRecolhido();
  // Aberto só na tela em que foi aberto: ao ir para outra tela, fecha sozinho.
  const [abertoEm, setAbertoEm] = useState<string | null>(null);
  const aberto = abertoEm === caminho;
  if (barra.recolhido) {
    return (
      <button type="button" title={nome} aria-label={`${nome}: abrir o menu`} onClick={() => { setAbertoEm(caminho); barra.definir(false); }}
              className="mx-auto hidden size-8 items-center justify-center rounded-full bg-fundo text-xs font-semibold text-texto hover:ring-1 hover:ring-borda md:flex">
        {iniciais}
      </button>
    );
  }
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
