import { defineConfig, devices } from '@playwright/test';
import { nxE2EPreset } from '@nx/playwright/preset';
import { getReadyUrl, workspaceRoot } from '@nx/devkit';

/**
 * Admin web end-to-end tests run against the real API and database:
 *  - the API from its built bundle (dist/apps/api/main.js, so `nx build api` first),
 *    configured through .env locally and job env in CI (console OTP sender), with the
 *    development payment provider so a paid plan can be activated without a gateway
 *    (the API refuses that provider when NODE_ENV is production);
 *  - the Angular dev server, whose proxy forwards /api to the API (apps/admin-web/proxy.conf.json).
 * Chromium only: the admin targets Chrome-class browsers and the POS ships in Electron.
 *
 * Start it the way CI does, after `nx build api`:
 *   pnpm exec playwright test --config apps/admin-web-e2e/playwright.config.mts
 * `nx e2e admin-web-e2e` works too; it first runs Nx's own browser install, which nx.json limits
 * to Chromium (without that it fetches Firefox and WebKit as well, 623 MB the suite never uses).
 */
const baseURL = process.env['BASE_URL'] || getReadyUrl('http://localhost:4200');
const apiPort = 3077; // keep in step with apps/admin-web/proxy.conf.json

export default defineConfig({
  ...nxE2EPreset(import.meta.dirname, { testDir: './src' }),
  timeout: 90_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node dist/apps/api/main.js',
      url: `http://127.0.0.1:${apiPort}/api/v1/health`,
      reuseExistingServer: true,
      cwd: workspaceRoot,
      env: { PORT: String(apiPort), PAYMENT_PROVIDER: 'test', SITES_ZONE: 'sites.test' },
      timeout: 60_000,
    },
    {
      // The server side of new features (ADR-052); apps/admin-web/proxy.conf.json leads to it.
      command: 'dist/apps/engine/engine',
      url: 'http://127.0.0.1:3090/health',
      reuseExistingServer: true,
      cwd: workspaceRoot,
      env: { PORT: '3090', SITES_ZONE: 'sites.test', API_URL: `http://127.0.0.1:${apiPort}` },
      timeout: 60_000,
    },
    {
      command: 'pnpm exec nx run admin-web:serve',
      env: { PORT: '4200' }, // Angular's dev server honours PORT from the environment
      url: getReadyUrl('http://localhost:4200'),
      reuseExistingServer: true,
      cwd: workspaceRoot,
      timeout: 240_000,
    },
  ],
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
