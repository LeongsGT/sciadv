import Link from "next/link";
import { Suspense } from "react";
import { sair } from "@/app/acoes";
import { NavLink } from "@/components/nav";
import { api } from "@/lib/api";
import { papelCurto } from "@/lib/formato";

const navegacao = [
  { href: "/", rotulo: "Meu dia" },
  { href: "/intimacoes", rotulo: "Intimações" },
  { href: "/processos", rotulo: "Processos" },
  { href: "/tarefas", rotulo: "Tarefas" },
];

const emBreve = ["Agenda", "Configurações"];

export default function LayoutPrincipal({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen md:flex">
      <aside className="flex flex-col border-b border-borda bg-superficie md:min-h-screen md:w-56 md:shrink-0 md:border-r md:border-b-0">
        <div className="px-4 py-4 text-[15px] font-semibold tracking-tight">SciAdv</div>
        <nav className="flex gap-1 overflow-x-auto px-2 pb-3 md:flex-col md:pb-0">
          <Suspense
            fallback={navegacao.map((item) => (
              <Link key={item.href} href={item.href} className="whitespace-nowrap rounded-md px-3 py-1.5 text-sm hover:bg-fundo">{item.rotulo}</Link>
            ))}
          >
            {navegacao.map((item) => (
              <NavLink key={item.href} href={item.href}>{item.rotulo}</NavLink>
            ))}
          </Suspense>
          {emBreve.map((rotulo) => (
            <span key={rotulo} className="hidden cursor-default whitespace-nowrap rounded-md px-3 py-1.5 text-sm text-texto-suave md:block" title="Ainda não implementado">
              {rotulo} <span className="text-xs">· em breve</span>
            </span>
          ))}
        </nav>
        <div className="mt-auto hidden border-t border-borda p-3 md:block">
          <Suspense fallback={<p className="text-xs text-texto-suave">…</p>}>
            <UsuarioAtual />
          </Suspense>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-4 py-6 md:px-8">{children}</main>
    </div>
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
      </div>
      <form action={sair}>
        <button className="w-full rounded-md border border-borda px-2 py-1.5 text-xs hover:bg-fundo">Sair / trocar usuário</button>
      </form>
    </div>
  );
}
