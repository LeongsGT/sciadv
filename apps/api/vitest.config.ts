import { defineConfig } from 'vitest/config';

// Testes de ponta a ponta: sobem banco e API reais, por isso os tempos maiores. Cada arquivo tem o
// próprio ambiente (test/apoio.ts) e eles rodam em paralelo (backlog 212). Com PostgreSQL, em fila:
// os bancos de cada arquivo são do mesmo servidor e as migrações criam os mesmos papéis.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 180_000,
    fileParallelism: !process.env.SCIADV_TESTE_POSTGRES_URL,
    maxWorkers: 4,
  },
});
