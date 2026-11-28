import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "SciAdv", template: "%s · SciAdv" },
  description: "Gestão jurídica: intimações, prazos e delegação.",
};

const navegacao = [
  { href: "/", rotulo: "Meu dia" },
  { href: "/processos", rotulo: "Processos" },
] as const;

const emBreve = ["Intimações", "Prazos e tarefas", "Agenda", "Configurações"];

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full md:flex">
        <aside className="border-b border-borda bg-superficie md:min-h-screen md:w-56 md:shrink-0 md:border-r md:border-b-0">
          <div className="px-4 py-4 text-[15px] font-semibold tracking-tight">SciAdv</div>
          <nav className="flex gap-1 overflow-x-auto px-2 pb-3 md:flex-col md:pb-0">
            {navegacao.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="whitespace-nowrap rounded-md px-3 py-1.5 text-sm hover:bg-fundo"
              >
                {item.rotulo}
              </Link>
            ))}
            {emBreve.map((rotulo) => (
              <span
                key={rotulo}
                className="hidden cursor-default whitespace-nowrap rounded-md px-3 py-1.5 text-sm text-texto-suave md:block"
                title="Ainda não implementado"
              >
                {rotulo} <span className="text-xs">· em breve</span>
              </span>
            ))}
          </nav>
        </aside>
        <main className="min-w-0 flex-1 px-4 py-6 md:px-8">{children}</main>
      </body>
    </html>
  );
}
