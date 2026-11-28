import { defineConfig } from 'vitest/config';

// Testes de ponta a ponta: sobem banco e API reais, por isso os tempos maiores.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
