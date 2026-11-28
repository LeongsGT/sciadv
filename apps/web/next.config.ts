import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Servidor autossuficiente em .next/standalone, embutido no app de desktop (apps/desktop).
  output: "standalone",
  // Monorepo: o rastreamento de arquivos parte da raiz para incluir pacotes do workspace.
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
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
