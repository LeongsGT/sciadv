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
import { NavLink } from "@/components/nav";
import { api } from "@/lib/api";
import { NAV_IDIOMA, normalizarIdioma } from "@/lib/i18n";
import { rotuloMenu } from "@/lib/vocabulario";
import { papelCurto } from "@/lib/formato";

const navegacao = [
  { href: "/", rotulo: "Meu dia" },
  { href: "/historico", rotulo: "Recentes" },
  { href: "/intimacoes", rotulo: "Intimações" },
  { href: "/clientes", rotulo: "Clientes" },
  { href: "/atendimento", rotulo: "Atendimento" },
  { href: "/processos", rotulo: "Processos" },
  { href: "/prazos", rotulo: "Prazos" },
  { href: "/tarefas", rotulo: "Tarefas" },
  { href: "/conversas", rotulo: "Conversas" },
  { href: "/agenda", rotulo: "Agenda" },
  { href: "/documentos", rotulo: "Documentos" },
  { href: "/biblioteca", rotulo: "Biblioteca" },
  { href: "/copiloto", rotulo: "Copiloto" },
  { href: "/areas", rotulo: "Áreas do direito" },
  { href: "/arquivo-fisico", rotulo: "Arquivo físico" },
  { href: "/procuracoes", rotulo: "Procurações" },
  { href: "/timbre", rotulo: "Timbre e carimbo" },
  { href: "/empresa", rotulo: "Cliente empresa" },
  { href: "/consultivo", rotulo: "Consultivo" },
  { href: "/faturamento", rotulo: "Faturamento" },
  { href: "/compliance", rotulo: "Compliance" },
  { href: "/acordos", rotulo: "Acordos" },
  { href: "/lotes", rotulo: "Ação em lote" },
  { href: "/timesheet", rotulo: "Horas" },
  { href: "/pontos", rotulo: "Produtividade" },
  { href: "/relatorios", rotulo: "Relatórios" },
  { href: "/equipe", rotulo: "Equipe" },
  { href: "/regras", rotulo: "Regras" },
  { href: "/configuracoes", rotulo: "Configurações" },
  { href: "/licenca", rotulo: "Licença e plano" },
  { href: "/sugestao", rotulo: "Enviar sugestão" },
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
      <aside className="flex flex-col border-b border-borda bg-superficie md:min-h-screen md:w-56 md:shrink-0 md:border-r md:border-b-0 print:hidden">
        <div className="flex items-center justify-between px-4 py-4">
          <span className="text-[15px] font-semibold tracking-tight">SciAdv</span>
          <Suspense fallback={null}>
            <Sino />
          </Suspense>
        </div>
        <BarraComando />
        <Suspense fallback={null}>
          <Cronometro />
        </Suspense>
        <nav className="flex gap-1 overflow-x-auto px-2 pb-3 md:flex-col md:pb-0" aria-label="Menu principal">
          <Suspense
            fallback={navegacao.map((item) => (
              <Link key={item.href} href={item.href} className="whitespace-nowrap rounded-md px-3 py-1.5 text-sm hover:bg-fundo">{item.rotulo}</Link>
            ))}
          >
            <LinksMenu />
          </Suspense>
          <Suspense fallback={null}>
            <LinksPorPermissao />
          </Suspense>
        </nav>
        <div className="mt-auto hidden border-t border-borda p-3 md:block">
          <Suspense fallback={<p className="text-xs text-texto-suave">…</p>}>
            <UsuarioAtual />
          </Suspense>
        </div>
      </aside>
      <main id="conteudo-principal" className="min-w-0 flex-1 px-4 py-6 md:px-8">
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

/** Rótulos do menu traduzidos conforme o idioma escolhido em Configurações → Aparência (466). */
async function LinksMenu() {
  const c = await cookies();
  const idioma = normalizarIdioma(c.get("sciadv_idioma")?.value);
  const trad = NAV_IDIOMA[idioma];
  // 397: no modo jurídico interno, o menu fala em áreas da empresa, não em clientes.
  const interno = (await api.eu().catch(() => null))?.juridicoInterno;
  return (
    <>
      {navegacao.map((item) => (
        <NavLink key={item.href} href={item.href}>{rotuloMenu(item.href, item.rotulo, trad, interno)}</NavLink>
      ))}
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

/** Financeiro e Auditoria só aparecem para quem tem a permissão (perfis em Configurações). */
async function LinksPorPermissao() {
  const eu = await api.eu().catch(() => null);
  if (!eu) return null;
  return (
    <>
      {eu.permissoes.includes("financeiro") && <NavLink href="/financeiro">Financeiro</NavLink>}
      {eu.permissoes.includes("financeiro") && <NavLink href="/financeiro-avancado">Caixa e imposto</NavLink>}
      {eu.permissoes.includes("auditoria") && <NavLink href="/auditoria">Auditoria</NavLink>}
    </>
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

async function UsuarioAtual() {
  const eu = await api.eu().catch(() => null);
  if (!eu) return null;
  return (
    <div className="flex flex-col gap-2">
      <div>
        <p className="truncate text-sm font-medium">{eu.nome}</p>
        <p className="truncate text-xs text-texto-suave">{papelCurto(eu.papel)} · {eu.escritorio}</p>
        {eu.somenteLeitura && <p className="text-xs font-medium text-atencao">Acesso somente leitura{eu.acessoAte ? ` até ${eu.acessoAte.split("-").reverse().join("/")}` : ""}</p>}
        {!eu.somenteLeitura && eu.acessoAte && <p className="text-xs text-atencao">Acesso até {eu.acessoAte.split("-").reverse().join("/")}</p>}
        <span className="flex flex-wrap gap-x-3 gap-y-0.5 whitespace-nowrap">
          <Link href="/seguranca" className="text-xs text-destaque hover:underline">Minha segurança</Link>
          {(eu.papel === "socio_admin" || eu.papel === "coordenador") && process.env.SCIADV_HOSPEDADO !== "sim" && (
            <Link href="/servidor" className="text-xs text-destaque hover:underline">Servidor</Link>
          )}
          {(eu.papel === "socio_admin" || eu.papel === "coordenador") && <Link href="/lgpd" className="text-xs text-destaque hover:underline">LGPD</Link>}
          {(eu.papel === "socio_admin" || eu.papel === "coordenador") && <Link href="/seguranca/escritorio" className="text-xs text-destaque hover:underline">Segurança do escritório</Link>}
          <Link href="/cofre" className="text-xs text-destaque hover:underline">Cofre</Link>
          {(eu.papel === "socio_admin" || eu.papel === "coordenador") && <Link href="/boletim" className="text-xs text-destaque hover:underline">Boletim</Link>}
          {(eu.papel === "socio_admin" || eu.papel === "coordenador") && <Link href="/implantacao" className="text-xs text-destaque hover:underline">Implantação</Link>}
          <Link href="/ajuda" className="text-xs text-destaque hover:underline">Central de ajuda</Link>
          <Link href="/sobre" className="text-xs text-destaque hover:underline">Sobre</Link>
          <BotaoAjuda />
        </span>
      </div>
      <form action={sair}>
        <button className="w-full rounded-md border border-borda px-2 py-1.5 text-xs hover:bg-fundo">Sair / trocar usuário</button>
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
