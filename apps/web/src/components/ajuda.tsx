'use client';

import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { concluirTour, refazerTour } from '@/app/acoes';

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

const AJUDA: [string, string, string[]][] = [
  ['/intimacoes', 'Intimações', ['Abra a intimação para ler o teor completo e decidir: criar prazo (o SciAdv sugere o tipo e a contagem), vincular a um processo, agendar a audiência ou dar ciência.', 'A etiqueta (Sentença, Decisão, Para se manifestar...) é a classificação automática pelo texto.', '"Verificar: possível homônimo" aparece quando a intimação veio pelo nome e pode ser de outra pessoa.', 'Marque várias para dar ciência de uma vez.']],
  ['/prazos', 'Prazos', ['Os prazos abertos do escritório, do mais urgente ao mais distante.', 'Prazo novo: na ficha do processo ou pela intimação. O cálculo mostra os dias excluídos (feriados, suspensões) e o rito (Juizado, trabalhista, penal).', 'Baixa: anexe o comprovante de protocolo. Sem comprovante, só sócio ou coordenação, com justificativa.']],
  ['/tarefas', 'Tarefas', ['Arraste os cartões entre as colunas para mudar a situação.', 'Clique no cartão para abrir: checklist, comentários (@nome avisa alguém), revisor e repetição.', '▶ no cartão liga o cronômetro; as horas vão para "Horas".']],
  ['/agenda/disponibilidade', 'Achar horário livre', ['Marque as pessoas (e a sala, se precisar) e veja os horários livres em comum, das 8h às 19h.', 'Clique num horário para abrir o compromisso já preenchido.']],
  ['/agenda', 'Agenda', ['Clique num horário vazio para marcar; clique num compromisso para ver, editar ou cancelar.', 'Atalhos: T (hoje), ← → (navegar), D S M A (dia, semana, mês, ano), N (novo).', 'Compromissos podem repetir (toda semana, todo mês...) e reservar uma sala do escritório.', 'Sua agenda do Google ou do Outlook aparece aqui (em verde-azulado) depois de ligada em Configurações › Minha agenda no Google e no Outlook.']],
  ['/clientes/importar', 'Importar clientes', ['Envie uma planilha .xlsx ou .csv com uma linha de títulos (Nome, CPF, Celular...).', 'Nada é gravado antes de você conferir a prévia; linhas com problema ficam de fora com o motivo.']],
  ['/clientes', 'Clientes', ['A ficha do cliente reúne processos, prazos, documentos, atendimentos e financeiro.', 'Daqui também: Contatos (parte contrária, peritos...), Captação (funil de novos clientes) e importar planilha.', 'O aviso amarelo de conflito de interesses aparece quando o cliente já foi parte contrária.']],
  ['/contatos', 'Contatos', ['Parte contrária, advogado da outra parte, perito, testemunha e correspondente, cadastrados uma vez.', 'Na ficha do processo, escolha o contato em Partes ou Envolvidos.']],
  ['/captacao', 'Captação', ['Cada cartão é um contato interessado: de "Primeiro contato" a "Fechado" (vira cliente) ou "Perdido".', 'A data de retorno fica vermelha quando passa.']],
  ['/processos/', 'Ficha do processo', ['Dados, partes, envolvidos, prazos, tarefas, andamentos do tribunal (DataJud) e linha do tempo.', 'Editar dados: classe, vara, juiz e o rito (muda as regras de prazo).', 'Gerar documento: procuração, contrato e outros modelos já preenchidos.', 'Com o assistente de IA ligado: "Resumir o processo".']],
  ['/processos', 'Processos', ['Filtre por responsável, área, situação, risco e etiquetas; salve filtros que usa sempre.', 'Novo processo: com número CNJ, ou caso consultivo/administrativo sem número.', 'Importar: a carteira pela OAB (DJEN) ou por planilha.']],
  ['/modelos', 'Modelos', ['Modelos com campos como {{cliente.nome}} que se preenchem sozinhos.', 'Os padrão não se alteram: duplique para editar.', '"Usar" abre a prévia; daí dá para guardar em Word, baixar ou imprimir.']],
  ['/documentos', 'Documentos', ['Busque por qualquer trecho de dentro dos PDFs e documentos do Word, sem se preocupar com acentos.', 'PDF digitalizado (só imagem) não tem texto pesquisável.']],
  ['/timesheet', 'Horas', ['Lance horas à mão (1:30, 45min, 2) ou use o cronômetro.', 'Totais por advogado, cliente e processo; baixe a planilha do período.']],
  ['/relatorios', 'Relatórios', ['Processos por cliente: imprimir em PDF ou baixar em Excel.', 'Painel da gestão e indicadores de êxito: para quem tem a permissão de relatórios.']],
  ['/financeiro', 'Financeiro', [
    'Lançamentos, contratos de honorários, recibos e prestação de contas por cliente.',
    'Em cada receita: "Cobrar" emite boleto e PIX pelo Asaas ou gera o PIX copia e cola com a chave do escritório; "Nota fiscal" emite a NFS-e ou registra a nota feita na prefeitura.',
    'Em Contratos, "Dividir honorários" define a parte de cada sócio e correspondente; cada recebimento gera os repasses, que você paga na aba Repasses.',
    'Só quem tem a permissão de financeiro vê esta tela.',
  ]],
  ['/auditoria', 'Auditoria', ['Quem fez o quê e quando, inclusive entradas no sistema. Os registros não podem ser alterados.']],
  ['/configuracoes', 'Configurações', ['OABs e nomes monitorados, equipe, escritório, aparência, permissões, salas, notificações, e-mail, assistente de IA, cobrança e nota fiscal, diários fora do DJEN, sua agenda do Google ou do Outlook, acesso de fora do escritório, login com Google ou Microsoft e assinatura eletrônica.', 'Senha, verificação em duas etapas e sessões ficam em "Minha segurança".']],
  ['/seguranca', 'Minha segurança', ['Troque a senha, ligue a verificação em duas etapas (código do celular) e encerre sessões em outros computadores.']],
  ['/sobre', 'Sobre o SciAdv', ['Versão, pastas, atualização e o pacote para o suporte.', 'O sócio guarda aqui a chave de recuperação dos anexos e exporta os dados do escritório.']],
  ['/', 'Meu dia', ['O que pede atenção hoje: alertas críticos, prazos fatais dos próximos 5 dias úteis, audiências, revisões e intimações para triar.', 'Clique em cada item para ir direto ao processo ou à tarefa.']],
];

function ajudaDa(caminho: string) {
  // A lista vai do mais específico ao mais geral; "/processos/" pega as fichas, "/processos" a lista.
  return AJUDA.find(([prefixo]) => (prefixo === '/' ? caminho === '/'
    : prefixo.endsWith('/') ? caminho.startsWith(prefixo) : caminho === prefixo || caminho.startsWith(`${prefixo}/`)))
    ?? AJUDA[AJUDA.length - 1]!;
}

/** Tour na primeira entrada e ajuda da tela (F1). Montado uma vez no layout principal. */
export function Ajuda({ mostrarTour }: { mostrarTour: boolean }) {
  const caminho = usePathname();
  const [passo, setPasso] = useState<number | null>(mostrarTour ? 0 : null);
  const [ajudaAberta, setAjudaAberta] = useState(false);
  const [caixa, setCaixa] = useState<DOMRect | null>(null);
  const dialogo = useRef<HTMLDialogElement>(null);

  const terminar = useCallback(() => {
    setPasso(null);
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

  const atual = passo !== null ? PASSOS[passo] : null;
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
          <button type="button" onClick={() => { setAjudaAberta(false); setPasso(0); void refazerTour(); }} className="rounded-md border border-borda px-3 py-1.5 hover:bg-fundo">Refazer o tour</button>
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
