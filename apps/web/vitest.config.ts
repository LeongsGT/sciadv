import { defineConfig } from 'vitest/config';

// Testes da lógica da interface (backlog 112): funções puras de src/lib. As telas são testadas no
// navegador, em apps/e2e.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'] },
  resolve: { alias: { '@': new URL('./src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') } },
});
