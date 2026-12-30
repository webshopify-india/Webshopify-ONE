/**
 * Technology-Benchmark-Plan B5: from the key that saves a bill to its receipt in the printer's hands, 50 receipts of ten
 * lines on 80 mm paper, half Tamil (a picture), half English (letters). The printer is a file: no real one is in it.
 *   TSX_TSCONFIG_PATH=tsconfig.base.json xvfb-run -a node --import tsx apps/pos-desktop/e2e/measure-receipts.ts
 */
import { _electron } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { product } from '@webshopify-one/pos/testing';

const root = process.cwd();
mkdirSync(path.join(root, 'tmp'), { recursive: true });
const dir = mkdtempSync(path.join(root, 'tmp/pos-measure-'));
const paper = path.join(dir, 'paper.bin');
const size = () => statSync(paper, { throwIfNoEntry: false })?.size ?? 0;

async function main() {
  for (const lang of ['ta', 'en']) {
    const app = await _electron.launch({ args: [path.join(root, 'dist/apps/pos-desktop/electron/main.cjs'), `--data=${path.join(dir, lang)}`, '--demo=1000', '--no-sandbox', `--printer=file:${paper}`, `--lang=${lang}-IN`], cwd: root });
    try {
      const page = await app.firstWindow();
      await page.locator('#field:focus').waitFor();
      if ((await page.evaluate(() => document.documentElement.lang)) !== lang) await page.getByRole('button', { name: lang === 'ta' ? 'தமிழ்' : 'English', exact: true }).click();
      const times: number[] = [];
      let bytes = 0;
      for (let n = 0; n < 25; n++) {
        for (let line = 0; line < 10; line++) await page.keyboard.type(`${product(((n * 10 + line) % 90) * 10 + 2 + (line % 8)).barcodes[0]}\n`);
        await page.locator('[data-testid=line]').nth(9).waitFor();
        await page.keyboard.press('F10');
        await page.locator('[data-testid=due]').waitFor();
        const before = size();
        const from = performance.now();
        await page.keyboard.press('F10');
        while (size() === before) await pause(1);
        times.push(performance.now() - from);
        await pause(20);
        bytes = size() - before;
      }
      times.sort((a, b) => a - b);
      console.log(`B5 ${lang}: n ${times.length}, p50 ${times[12].toFixed(0)} ms, p95 ${times[23].toFixed(0)} ms, most ${times[24].toFixed(0)} ms; the last receipt ${bytes} bytes`);
    } finally {
      await app.close().catch(() => undefined);
    }
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => rmSync(dir, { recursive: true, force: true }));
