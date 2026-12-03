import { defineConfig, devices } from '@playwright/test';

// Testes no navegador (backlog 111): banco, API e a interface web de produção, de verdade, com os
// serviços de fora falsos (os mesmos dos testes da API). Antes: pnpm build da API e do web.
export default defineConfig({
  testDir: './testes',
  globalSetup: './preparar.ts',
  fullyParallel: false,
  workers: 1, // um banco só: os testes rodam em sequência
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000, toHaveScreenshot: { maxDiffPixelRatio: 0.03, animations: 'disabled' } },
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  // Telas de referência por sistema (fontes e anti-aliasing mudam entre Windows e Linux).
  snapshotPathTemplate: '{testDir}/telas/{platform}/{testFileName}/{arg}{ext}',
  use: {
    baseURL: process.env.SCIADV_E2E_WEB,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    colorScheme: 'dark',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 860 } } }],
});
