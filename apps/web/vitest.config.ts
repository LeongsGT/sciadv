import { defineConfig } from 'vitest/config';

// Testes da web: lógica pura de src/lib (backlog 112) e componentes dos formulários críticos
// (backlog 215, em happy-dom). As telas inteiras são testadas no navegador, em apps/e2e.
export default defineConfig({
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src/lib/**/*.ts', 'src/components/formularios.tsx', 'src/components/clientes.tsx'],
      exclude: ['src/lib/api/**'],
      reporter: ['text-summary', 'json-summary'],
      thresholds: { lines: 65, statements: 60, functions: 50, branches: 50 },
    },
  },
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: { alias: { '@': new URL('./src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') } },
});
