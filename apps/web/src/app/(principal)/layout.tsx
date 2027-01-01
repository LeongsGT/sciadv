import { cookies } from "next/headers";
import Link from "next/link";
import { Avisador } from "@/components/avisador";
import { ExigirSeguranca, ExigirTermos, Inatividade } from "@/components/seguranca";
import { SincronizarCelular } from "@/components/celular-offline";
import { AvisoNovidades } from "@/components/novidades";
import { AvisoManutencao } from "@/components/manutencao";
import { CronometroAtivo } from "@/components/cronometro";
import { Ajuda, BotaoAjuda } from "@/components/ajuda";
import { RastreadorHistorico } from "@/components/rastreador-historico";
import { TourAreaBanner } from "@/components/tour-area";
import { Suspense } from "react";
import { sair } from "@/app/acoes";
import { BarraComando } from "@/components/comando";
import { BarraLateral, BotaoRecolher, GrupoMenu, Icone, MenuUsuario, NavLink, SoComBarraAberta } from "@/components/nav";
import { api } from "@/lib/api";
import { NAV_IDIOMA, normalizarIdioma } from "@/lib/i18n";
import { rotuloMenu } from "@/lib/vocabulario";
import { papelCurto } from "@/lib/formato";
import { Marca } from "@/components/tela-acesso";

type Eu = NonNullable<Awaited<ReturnType<typeof api.eu>>>;
type Item = { href: string; rotulo: string; icone?: string; mostrar?: (eu: Eu) => boolean };

const gestor = (eu: Eu) => eu.papel === "socio_admin" || eu.papel === "coordenador";

/** O que se usa todo dia: sempre à vista, com ícone. */
const principais: Item[] = [
  { href: "/", rotulo: "Meu dia", icone: "casa" },
  { href: "/intimacoes", rotulo: "Intimações", icone: "caixa" },
  { href: "/prazos", rotulo: "Prazos", icone: "relogio" },
  { href: "/processos", rotulo: "Processos", icone: "pasta" },
  { href: "/clientes", rotulo: "Clientes", icone: "pessoas" },
  { href: "/agenda", rotulo: "Agenda", icone: "calendario" },
  { href: "/tarefas", rotulo: "Tarefas", icone: "check" },
  { href: "/documentos", rotulo: "Documentos", icone: "documento" },
];

/** O resto, agrupado por assunto e fechado até alguém abrir. */
const grupos: { id: string; titulo: string; icone: string; itens: Item[] }[] = [
  {
    id: "comunicacao", icone: "balao", titulo: "Atendimento", itens: [
      { href: "/atendimento", rotulo: "Atendimento" },
      { href: "/conversas", rotulo: "Conversas" },
      { href: "/copiloto", rotulo: "Copiloto" },
    ],
  },
  {
    id: "juridico", icone: "balanca", titulo: "Trabalho jurídico", itens: [
      { href: "/biblioteca", rotulo: "Biblioteca" },
      { href: "/areas", rotulo: "Áreas do direito" },
      { href: "/consultivo", rotulo: "Consultivo" },
      { href: "/acordos", rotulo: "Acordos" },
      { href: "/procuracoes", rotulo: "Procurações" },
      { href: "/arquivo-fisico", rotulo: "Arquivo físico" },
      { href: "/lotes", rotulo: "Ação em lote" },
      { href: "/timbre", rotulo: "Timbre e carimbo" },
    ],
  },
  {
    id: "empresas", icone: "predio", titulo: "Empresas", itens: [
      { href: "/empresa", rotulo: "Cliente empresa" },
      { href: "/compliance", rotulo: "Compliance", mostrar: (eu) => eu.papel === "socio_admin" },
      { href: "/faturamento", rotulo: "Faturamento" },
    ],
  },
  {
    id: "gestao", icone: "grafico", titulo: "Gestão", itens: [
      { href: "/financeiro", rotulo: "Financeiro", mostrar: (eu) => eu.permissoes.includes("financeiro") },
      { href: "/financeiro-avancado", rotulo: "Caixa e imposto", mostrar: (eu) => eu.permissoes.includes("financeiro") },
      { href: "/timesheet", rotulo: "Horas" },
      { href: "/pontos", rotulo: "Produtividade" },
      { href: "/relatorios", rotulo: "Relatórios" },
      { href: "/equipe", rotulo: "Equipe" },
      { href: "/auditoria", rotulo: "Auditoria", mostrar: (eu) => eu.permissoes.includes("auditoria") },
    ],
  },
  {
    id: "escritorio", icone: "maleta", titulo: "Escritório", itens: [
      { href: "/regras", rotulo: "Regras" },
      { href: "/licenca", rotulo: "Licença e plano", mostrar: gestor },
      { href: "/servidor", rotulo: "Servidor", mostrar: (eu) => gestor(eu) && process.env.SCIADV_HOSPEDADO !== "sim" },
      { href: "/seguranca/escritorio", rotulo: "Segurança do escritório", mostrar: gestor },
      { href: "/lgpd", rotulo: "LGPD", mostrar: gestor },
      { href: "/boletim", rotulo: "Boletim", mostrar: gestor },
      { href: "/implantacao", rotulo: "Implantação", mostrar: gestor },
    ],
  },
];

export default function LayoutPrincipal({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen md:flex">
      <a
        href="#conteudo-principal"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-destaque focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-superficie print:hidden"
      >
        Pular para o conteúdo principal
      </a>
      <BarraLateral className="flex flex-col border-b border-borda bg-superficie transition-[width] duration-150 md:sticky md:top-0 md:h-screen md:shrink-0 md:border-r md:border-b-0 print:hidden">
        <div className="flex items-center justify-between px-4 pt-4 pb-3 md:group-data-[recolhido=sim]/menu:flex-col md:group-data-[recolhido=sim]/menu:gap-2 md:group-data-[recolhido=sim]/menu:px-2">
          <SoComBarraAberta>
            <Link href="/" className="flex items-center gap-2 rounded-lg">
              <Marca tamanho="sm" />
              <span className="text-[15px] font-semibold tracking-tight">SciAdv</span>
            </Link>
          </SoComBarraAberta>
          <div className="flex items-center gap-1 md:group-data-[recolhido=sim]/menu:flex-col">
            <Suspense fallback={null}>
              <Sino />
            </Suspense>
            <BotaoRecolher />
          </div>
        </div>
        <BarraComando />
        <SoComBarraAberta>
          <Suspense fallback={null}>
            <Cronometro />
          </Suspense>
        </SoComBarraAberta>
        <nav className="flex min-h-0 flex-1 gap-0.5 overflow-x-auto px-2 pt-2 pb-3 md:flex-col md:overflow-x-visible md:overflow-y-auto [scrollbar-width:thin] [scrollbar-color:var(--borda)_transparent]" aria-label="Menu principal">
          <Suspense
            // O esqueleto não pode ler o endereço da página (o Next monta ele antes de saber qual é),
            // então aqui vão links simples, sem marcar a tela atual.
            fallback={principais.map((item) => (
              <Link key={item.href} href={item.href} className="flex items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm text-texto/85 hover:bg-fundo">
                <Icone nome={item.icone!} />
                {item.rotulo}
              </Link>
            ))}
          >
            <Menu />
          </Suspense>
        </nav>
        <div className="hidden border-t border-borda p-2 md:block">
          <Suspense fallback={<p className="px-2 text-xs text-texto-suave">…</p>}>
            <UsuarioAtual />
          </Suspense>
        </div>
      </BarraLateral>
      <main id="conteudo-principal" className="min-w-0 flex-1 px-4 py-6 md:px-8 md:py-8">
        <Suspense fallback={null}>
          <CabecalhoImpressao />
        </Suspense>
        <Suspense fallback={null}>
          <AvisoManutencao />
        </Suspense>
        <Suspense fallback={null}>
          <AvisoNovidades />
        </Suspense>
        <Suspense fallback={null}>
          <TourAreaBanner />
        </Suspense>
        {children}
      </main>
      <Suspense fallback={null}>
        <RastreadorHistorico />
      </Suspense>
      <Avisador />
      <Suspense fallback={null}>
        <Seguranca />
      </Suspense>
    </div>
  );
}

/** Menu montado para a pessoa: rótulos no idioma escolhido (466) e só o que ela pode abrir. */
async function Menu() {
  const c = await cookies();
  const idioma = normalizarIdioma(c.get("sciadv_idioma")?.value);
  const trad = NAV_IDIOMA[idioma];
  const eu = await api.eu().catch(() => null);
  // 397: no modo jurídico interno, o menu fala em áreas da empresa, não em clientes.
  const rotulo = (i: Item) => rotuloMenu(i.href, i.rotulo, trad, eu?.juridicoInterno);
  const visivel = (i: Item) => !i.mostrar || (eu !== null && i.mostrar(eu));
  return (
    <>
      {principais.map((item) => (
        <NavLink key={item.href} href={item.href} icone={item.icone}>{rotulo(item)}</NavLink>
      ))}
      <div className="my-2 hidden border-t border-borda md:block" />
      {grupos.map((g) => {
        const itens = g.itens.filter(visivel);
        if (!itens.length) return null;
        return (
          <GrupoMenu key={g.id} id={g.id} titulo={g.titulo} icone={g.icone} hrefs={itens.map((i) => i.href)}>
            {itens.map((item) => (
              <NavLink key={item.href} href={item.href}>{rotulo(item)}</NavLink>
            ))}
          </GrupoMenu>
        );
      })}
    </>
  );
}

/** Cabeçalho automático em toda impressão (backlog 462): escritório, data e quem imprimiu. */
async function CabecalhoImpressao() {
  const eu = await api.eu().catch(() => null);
  if (!eu) return null;
  const agora = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
  return (
    <div className="mb-4 hidden items-end justify-between border-b border-borda pb-2 text-xs print:flex">
      <div>
        <p className="text-sm font-semibold">{eu.escritorio}</p>
        <p className="text-texto-suave">Impresso pelo SciAdv</p>
      </div>
      <div className="text-right text-texto-suave">
        <p>Emitido por {eu.nome}</p>
        <p>{agora}</p>
      </div>
    </div>
  );
}

/** Bloqueio por inatividade e pendências da política do escritório (senha vencida, 2FA obrigatório). */
async function Seguranca() {
  const eu = await api.eu().catch(() => null);
  if (!eu) return null;
  return (
    <>
      <Inatividade minutos={eu.inatividadeMinutos} />
      <SincronizarCelular />
      <Ajuda mostrarTour={!eu.tourConcluido && !eu.senhaVencida && !eu.precisa2fa && !eu.termosPendentes} />
      <ExigirSeguranca pendente={eu.senhaVencida || eu.precisa2fa} />
      <ExigirTermos pendente={Boolean(eu.termosPendentes) && !eu.senhaVencida && !eu.precisa2fa} />
    </>
  );
}

const linkRodape = "rounded-md px-2 py-1 text-xs text-texto-suave hover:bg-fundo hover:text-texto";

/** Rodapé do menu: configurações e sair sempre à vista; o resto dentro do nome da pessoa. */
async function UsuarioAtual() {
  const eu = await api.eu().catch(() => null);
  if (!eu) return null;
  const ate = eu.acessoAte ? eu.acessoAte.split("-").reverse().join("/") : null;
  return (
    <div className="flex flex-col gap-1">
      <MenuUsuario
        nome={eu.nome}
        iniciais={eu.nome.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("")}
        resumo={
          <>
            <span className="block truncate text-sm font-medium">{eu.nome}</span>
            <span className="block truncate text-xs text-texto-suave">{papelCurto(eu.papel)} · {eu.escritorio}</span>
            {eu.somenteLeitura && <span className="block text-xs font-medium text-atencao">Somente leitura{ate ? ` até ${ate}` : ""}</span>}
            {!eu.somenteLeitura && ate && <span className="block text-xs text-atencao">Acesso até {ate}</span>}
          </>
        }
      >
        <Link href="/seguranca" className={linkRodape}>Minha segurança</Link>
        <Link href="/cofre" className={linkRodape}>Cofre de senhas</Link>
        <Link href="/historico" className={linkRodape}>Vistos recentemente</Link>
        <Link href="/ajuda" className={linkRodape}>Central de ajuda</Link>
        <Link href="/sugestao" className={linkRodape}>Enviar sugestão</Link>
        <Link href="/sobre" className={linkRodape}>Sobre o SciAdv</Link>
        <span className="px-2 py-1"><BotaoAjuda /></span>
      </MenuUsuario>
      <NavLink href="/configuracoes" icone="engrenagem">Configurações</NavLink>
      <form action={sair}>
        <button title="Sair / trocar usuário" className="flex w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-left text-xs text-texto-suave hover:bg-fundo hover:text-texto md:group-data-[recolhido=sim]/menu:justify-center md:group-data-[recolhido=sim]/menu:px-0">
          <span className="hidden md:group-data-[recolhido=sim]/menu:inline"><Icone nome="sair" /></span>
          <span className="md:group-data-[recolhido=sim]/menu:sr-only">Sair / trocar usuário</span>
        </button>
      </form>
    </div>
  );
}

async function Sino() {
  const r = await api.resumoAlertas().catch(() => null);
  if (!r) return null;
  const n = r.naoLidos;
  return (
    <Link href="/alertas" aria-label={`Alertas: ${n} não lido(s)${r.criticos ? `, ${r.criticos} crítico(s)` : ""}`}
          className="relative rounded-md px-2 py-1 text-sm hover:bg-fundo">
      <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>
      {/* text-superficie, e não text-white: no tema escuro o destaque e o crítico são claros, e
          branco sobre eles não tem contraste. "superficie" é branco no claro e quase preto no
          escuro, que é o par certo nos dois. */}
      {n > 0 && (
        <span className={`absolute -right-1 -top-1 min-w-[18px] rounded-full px-1 text-center text-[10px] font-semibold text-superficie ${r.criticos ? "bg-critico" : "bg-destaque"}`}>
          {n > 99 ? "99+" : n}
        </span>
      )}
    </Link>
  );
}

async function Cronometro() {
  const c = await api.cronometro().catch(() => null);
  if (!c?.iniciado_em) return null;
  return <CronometroAtivo iniciadoEm={c.iniciado_em} rotulo={c.tarefa ?? c.descricao ?? c.numero_cnj ?? "Sem descrição"} />;
}
