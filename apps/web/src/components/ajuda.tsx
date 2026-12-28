'use client';

import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { concluirTour, refazerTour } from '@/app/acoes';
import { AJUDA } from '@/lib/ajuda-conteudo';

// Tour de primeiro uso e ajuda de cada tela (backlog 100).

interface Passo { alvo?: string; titulo: string; texto: string }

const PASSOS: Passo[] = [
  { titulo: 'Bem-vindo ao SciAdv', texto: 'Um passeio rápido pelas telas principais, menos de um minuto. Dá para pular agora e refazer depois pela Ajuda (F1).' },
  { alvo: 'aside a[href="/"]', titulo: 'Meu dia', texto: 'Comece por aqui: alertas críticos, prazos fatais dos próximos dias, audiências de hoje e o que espera sua revisão.' },
  { alvo: 'aside a[href="/intimacoes"]', titulo: 'Intimações', texto: 'Chegam sozinhas do Diário (DJEN) pelas OABs monitoradas. Abra cada uma para criar o prazo, vincular ao processo ou dar ciência. A meta é zerar a caixa todo dia.' },
  { alvo: 'aside a[href="/prazos"]', titulo: 'Prazos', texto: 'Todos os prazos abertos, com o cálculo em dias úteis, feriados e suspensões. A baixa exige o comprovante de protocolo.' },
  { alvo: 'aside a[href="/tarefas"]', titulo: 'Tarefas', texto: 'O quadro da equipe: arraste os cartões entre as colunas. O ▶ do cartão liga o cronômetro de horas.' },
  { alvo: 'aside a[href="/agenda"]', titulo: 'Agenda', texto: 'Audiências, reuniões, prazos fatais e tarefas com data no mesmo calendário. Clique num horário vazio para marcar.' },
  { alvo: 'aside a[href="/processos"]', titulo: 'Processos e clientes', texto: 'A ficha do processo reúne partes, prazos, andamentos do tribunal, documentos e financeiro. Clientes têm a ficha deles, com contatos e atendimentos.' },
  { alvo: 'aside a[href="/documentos"]', titulo: 'Documentos', texto: 'Busque por qualquer trecho dentro dos PDFs e documentos do Word, e gere procurações e contratos já preenchidos.' },
  { alvo: 'aside button[aria-keyshortcuts], aside [data-busca]', titulo: 'Busca rápida', texto: 'Ctrl K de qualquer tela: processo pelo número, cliente pelo nome, ou ir direto para uma tela.' },
  { alvo: 'aside a[href="/alertas"]', titulo: 'Alertas', texto: 'O sino mostra o que precisa da sua atenção. Os críticos também aparecem no canto da tela do Windows.' },
  { alvo: 'aside a[href="/configuracoes"]', titulo: 'Configurações', texto: 'OABs monitoradas, equipe, aparência (tema e tamanho da letra), notificações e e-mail.' },
  { titulo: 'Pronto', texto: 'Em qualquer tela, aperte F1 (ou "Ajuda" no canto da barra lateral) para ver o que dá para fazer ali.' },
];


function ajudaDa(caminho: string) {
  // A lista vai do mais específico ao mais geral; "/processos/" pega as fichas, "/processos" a lista.
  return AJUDA.find(([prefixo]) => (prefixo === '/' ? caminho === '/'
    : prefixo.endsWith('/') ? caminho.startsWith(prefixo) : caminho === prefixo || caminho.startsWith(`${prefixo}/`)))
    ?? AJUDA[AJUDA.length - 1]!;
}

// "Pulei o tour" é guardado também aqui, nesta aba, porque a gravação no servidor é disparada sem
// esperar: quem pulava e recarregava na mesma hora via o tour voltar. Se a gravação falhar de vez,
// o tour volta na próxima sessão — que é o combinado.
//
// É lido por useSyncExternalStore, e não no estado inicial: o servidor não vê a aba, então ler no
// primeiro desenho faria o HTML do servidor e o do navegador divergirem. Esta é a API que o React
// tem para exatamente isso, com um valor próprio para o lado do servidor.
const TOUR_PULADO = 'sciadv-tour-pulado';
const ouvintesPulado = new Set<() => void>();
const assinarPulado = (ouvinte: () => void) => {
  ouvintesPulado.add(ouvinte);
  return () => { ouvintesPulado.delete(ouvinte); };
};
const lerPulado = () => {
  try {
    return window.sessionStorage.getItem(TOUR_PULADO) === 'sim';
  } catch {
    return false;   // navegador sem sessionStorage (modo restrito): o servidor decide
  }
};
const puladoNoServidor = () => false;
const marcarPulado = (pulado: boolean) => {
  try {
    if (pulado) window.sessionStorage.setItem(TOUR_PULADO, 'sim');
    else window.sessionStorage.removeItem(TOUR_PULADO);
  } catch { /* sem sessionStorage: só o servidor guarda */ }
  for (const ouvinte of ouvintesPulado) ouvinte();
};

/** Tour na primeira entrada e ajuda da tela (F1). Montado uma vez no layout principal. */
export function Ajuda({ mostrarTour }: { mostrarTour: boolean }) {
  const caminho = usePathname();
  // O tour abre sozinho só no Meu dia. Antes abria em qualquer tela carregada até a pessoa clicar
  // em "Pular", cobrindo o trabalho; nas outras telas ele fica na Ajuda (F1 → Refazer o tour).
  const [passo, setPasso] = useState<number | null>(mostrarTour && caminho === '/' ? 0 : null);
  const puladoNestaAba = useSyncExternalStore(assinarPulado, lerPulado, puladoNoServidor);
  const [ajudaAberta, setAjudaAberta] = useState(false);
  const [caixa, setCaixa] = useState<DOMRect | null>(null);
  const dialogo = useRef<HTMLDialogElement>(null);

  const terminar = useCallback(() => {
    setPasso(null);
    marcarPulado(true);
    void concluirTour();
  }, []);

  // F1 abre a ajuda da tela; Esc fecha o tour.
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'F1') { e.preventDefault(); setAjudaAberta(true); }
      if (e.key === 'Escape' && passo !== null) terminar();
    };
    const abrir = () => setAjudaAberta(true);
    window.addEventListener('keydown', tecla);
    window.addEventListener('sciadv-ajuda', abrir);
    return () => { window.removeEventListener('keydown', tecla); window.removeEventListener('sciadv-ajuda', abrir); };
  }, [passo, terminar]);

  useEffect(() => {
    const d = dialogo.current;
    if (!d) return;
    if (ajudaAberta && !d.open) d.showModal();
    if (!ajudaAberta && d.open) d.close();
  }, [ajudaAberta]);

  // Posição do item destacado; passos sem alvo (ou alvo fora da tela) ficam no centro.
  useLayoutEffect(() => {
    if (passo === null) return;
    const atualizar = () => {
      const sel = PASSOS[passo]?.alvo;
      const el = sel ? document.querySelector<HTMLElement>(sel) : null;
      const r = el?.getBoundingClientRect();
      setCaixa(r && r.width > 0 ? r : null);
    };
    atualizar();
    window.addEventListener('resize', atualizar);
    return () => window.removeEventListener('resize', atualizar);
  }, [passo]);

  // Já pulado nesta aba, o tour não volta nem se o servidor ainda disser que deve aparecer.
  const atual = passo !== null && !puladoNestaAba ? PASSOS[passo] : null;
  const [, titulo, itens] = ajudaDa(caminho);
  const largo = typeof window !== 'undefined' && window.innerWidth >= 768;
  const posCartao: React.CSSProperties = caixa
    ? largo
      ? { left: caixa.right + 16, top: Math.max(12, Math.min(caixa.top - 8, window.innerHeight - 220)) }
      : { left: 12, right: 12, top: Math.min(caixa.bottom + 12, window.innerHeight - 220) }
    : { left: '50%', top: '30%', transform: 'translateX(-50%)' };

  return (
    <>
      {atual && (
        <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label={`Tour: ${atual.titulo}`}>
          {/* Clicar fora não fecha: um clique sem querer não deve encerrar o tour de vez. */}
          {/* Sem item a destacar, escurece tudo; com item, a sombra do recorte escurece o resto. */}
          <div className="absolute inset-0" style={caixa ? undefined : { background: 'rgba(0, 0, 0, 0.5)' }} />
          {caixa && (
            <div className="pointer-events-none absolute rounded-md"
                 style={{
                   left: caixa.left - 4, top: caixa.top - 4, width: caixa.width + 8, height: caixa.height + 8,
                   outline: '2px solid var(--destaque)', outlineOffset: 2, boxShadow: '0 0 0 9999px rgba(0,0,0,0.5)',
                 }} />
          )}
          <div className="absolute w-[min(22rem,calc(100vw-1.5rem))] rounded-lg border border-borda bg-superficie p-4 text-texto shadow-xl" style={posCartao}>
            <p className="text-xs text-texto-suave">{passo! + 1} de {PASSOS.length}</p>
            <h2 className="mt-0.5 font-semibold">{atual.titulo}</h2>
            <p className="mt-1 text-sm leading-relaxed">{atual.texto}</p>
            <div className="mt-3 flex items-center gap-2">
              {passo! < PASSOS.length - 1 ? (
                <>
                  <button type="button" autoFocus onClick={() => setPasso(passo! + 1)} className="rounded-md bg-destaque px-3 py-1.5 text-sm font-medium text-superficie">Próximo</button>
                  {passo! > 0 && <button type="button" onClick={() => setPasso(passo! - 1)} className="rounded-md border border-borda px-3 py-1.5 text-sm hover:bg-fundo">Voltar</button>}
                  <button type="button" onClick={terminar} className="ml-auto text-xs text-texto-suave hover:underline">Pular o tour</button>
                </>
              ) : (
                <button type="button" autoFocus onClick={terminar} className="rounded-md bg-destaque px-3 py-1.5 text-sm font-medium text-superficie">Começar a usar</button>
              )}
            </div>
          </div>
        </div>
      )}

      <dialog ref={dialogo} onClose={() => setAjudaAberta(false)} onClick={(e) => e.target === dialogo.current && setAjudaAberta(false)}
              className="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-lg border border-borda bg-superficie p-0 text-texto backdrop:bg-black/50">
        <header className="flex items-center justify-between border-b border-borda px-5 py-3">
          <h2 className="font-semibold">Ajuda · {titulo}</h2>
          <button type="button" onClick={() => setAjudaAberta(false)} aria-label="Fechar" className="h-8 w-8 rounded-md text-xl leading-none text-texto-suave hover:bg-fundo">×</button>
        </header>
        <ul className="list-disc space-y-1.5 py-4 pr-5 pl-9 text-sm leading-relaxed">
          {itens.map((t) => <li key={t}>{t}</li>)}
        </ul>
        <footer className="flex flex-wrap items-center gap-3 border-t border-borda px-5 py-3 text-sm">
          <button type="button" onClick={() => { setAjudaAberta(false); marcarPulado(false); setPasso(0); void refazerTour(); }} className="rounded-md border border-borda px-3 py-1.5 hover:bg-fundo">Refazer o tour</button>
          <Link href="/ajuda" onClick={() => setAjudaAberta(false)} className="text-destaque hover:underline">Central de ajuda</Link>
          <Link href="/sugestao?tipo=ajuda" onClick={() => setAjudaAberta(false)} className="text-destaque hover:underline">Pedir ajuda</Link>
          <span className="text-xs text-texto-suave">F1 abre esta ajuda em qualquer tela · Ctrl K busca</span>
        </footer>
      </dialog>
    </>
  );
}

/** Link "Ajuda (F1)" da barra lateral. */
export function BotaoAjuda() {
  return (
    <button type="button" onClick={() => window.dispatchEvent(new Event('sciadv-ajuda'))} className="text-xs text-destaque hover:underline">
      Ajuda (F1)
    </button>
  );
}
