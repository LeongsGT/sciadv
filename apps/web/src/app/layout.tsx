import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "SciAdv", template: "%s · SciAdv" },
  description: "Gestão jurídica: intimações, prazos e delegação.",
};

const APARENCIA = `try{var d=document.documentElement,t=localStorage.getItem('sciadv_tema'),f=localStorage.getItem('sciadv_fonte');if(t==='claro'||t==='escuro')d.dataset.tema=t;if(f==='grande'||f==='maior')d.dataset.fonte=f;}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <head>
        {/* Aparência escolhida pela pessoa, aplicada antes de a página aparecer (sem piscar). */}
        <script dangerouslySetInnerHTML={{ __html: APARENCIA }} />
      </head>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
