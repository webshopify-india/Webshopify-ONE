import { defineConfig } from '@playwright/test';

/**
 * The counter's own window, driven by the keyboard. Build it first (`nx build pos-desktop`) and have Electron's program in
 * place (`node node_modules/electron/install.js`); without a screen run it under `xvfb-run -a`.
 */
export default defineConfig({ testDir: './e2e', outputDir: '../../dist/.playwright/apps/pos-desktop', timeout: 90_000, expect: { timeout: 5_000 }, fullyParallel: true, workers: process.env["CI"] ? 1 : 3, reporter: 'line' });
