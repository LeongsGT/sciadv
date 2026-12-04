import { defineConfig } from 'vitest/config';

// Cobertura (backlog 214): o motor de prazos é o código mais sensível do SciAdv; o piso é alto.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text-summary', 'json-summary'],
      thresholds: { lines: 95, functions: 100, branches: 90, statements: 95 },
    },
  },
});
