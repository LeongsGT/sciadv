import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Servidor autossuficiente em .next/standalone, embutido no app de desktop (apps/desktop).
  output: "standalone",
  // Monorepo: o rastreamento de arquivos parte da raiz para incluir pacotes do workspace.
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  // Comprovantes de protocolo de até 50 MB passam por Server Actions.
  experimental: {
    serverActions: { bodySizeLimit: "55mb" },
  },
  async headers() {
    return [
      // Todas as telas: só o próprio SciAdv pode pôr o SciAdv num quadro (a leitura em tela cheia usa
      // iframe da mesma origem). Sem isto, outro site enquadra as telas de segurança e de aprovação
      // por baixo de botões falsos (clickjacking).
      { source: "/:caminho*", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'self'" }, { key: "X-Frame-Options", value: "SAMEORIGIN" }, { key: "X-Content-Type-Options", value: "nosniff" }] },
      // App de celular: o service worker é sempre conferido de novo (atualiza junto com o SciAdv).
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }, { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" }] },
      // Portal do cliente, assinatura e validação: o link (com token ou código) não vaza para buscadores.
      { source: "/portal/:caminho*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }, { key: "Cache-Control", value: "private, no-store" }] },
      { source: "/assinar/:caminho*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }, { key: "Cache-Control", value: "private, no-store" }] },
      { source: "/validar/:caminho*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }, { key: "Cache-Control", value: "private, no-store" }] },
      { source: "/doc-link/:caminho*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }, { key: "Cache-Control", value: "private, no-store" }] },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
