import { defineConfig } from 'vitest/config';

// Medição de desempenho (backlog 106 e 107): fora do "pnpm test", por levar alguns minutos.
export default defineConfig({
  test: { include: ['test/desempenho/*.medir.ts'], testTimeout: 600_000, hookTimeout: 900_000, fileParallelism: false },
});
