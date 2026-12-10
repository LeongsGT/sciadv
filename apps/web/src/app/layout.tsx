import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { RegistrarApp } from "@/components/registrar-app";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "SciAdv", template: "%s · SciAdv" },
  description: "Gestão jurídica: intimações, prazos e delegação.",
  // iPhone: ícone e tela cheia quando instalado na tela inicial (backlog 15).
  appleWebApp: { capable: true, title: "SciAdv", statusBarStyle: "black-translucent" },
  icons: { apple: "/icones/icone-192.png" },
};

export const viewport: Viewport = { themeColor: "#2f5bd3", width: "device-width", initialScale: 1 };

const APARENCIA = `try{var d=document.documentElement,t=localStorage.getItem('sciadv_tema'),f=localStorage.getItem('sciadv_fonte'),l=localStorage.getItem('sciadv_leve'),i=localStorage.getItem('sciadv_idioma');if(t==='claro'||t==='escuro')d.dataset.tema=t;if(f==='grande'||f==='maior')d.dataset.fonte=f;if(l==='sim')d.dataset.leve='sim';if(i==='es'||i==='en')d.lang=i;}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <head>
        {/* Aparência escolhida pela pessoa, aplicada antes de a página aparecer (sem piscar). */}
        <script dangerouslySetInnerHTML={{ __html: APARENCIA }} />
      </head>
      <body className="min-h-full">{children}<RegistrarApp /></body>
    </html>
  );
}
