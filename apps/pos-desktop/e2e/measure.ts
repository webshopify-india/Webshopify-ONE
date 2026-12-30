/**
 * The counter's window, measured with 100,000 items (Technology-Benchmark-Plan B1, B2, B3, B6), about a minute:
 *   TSX_TSCONFIG_PATH=tsconfig.base.json xvfb-run -a node --import tsx apps/pos-desktop/e2e/measure.ts
 * A step is timed inside the window, from the Enter that ends a scan to the first frame drawn after the change.
 */
import { _electron, type ElectronApplication } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import type {} from '../electron/contract';
import { product } from '@webshopify-one/pos/testing';

const GOODS = 100_000;
const root = process.cwd();
mkdirSync(path.join(root, 'tmp'), { recursive: true });
const dir = mkdtempSync(path.join(root, 'tmp/pos-measure-'));
let running: ElectronApplication | undefined;
const launch = async () =>
  (running = await _electron.launch({ args: [path.join(root, 'dist/apps/pos-desktop/electron/main.cjs'), `--data=${dir}`, `--demo=${GOODS}`, '--no-sandbox', '--lang=en-IN'], cwd: root }));
const spread = (ms: number[]) => {
  const s = [...ms].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)].toFixed(1);
  return `n ${s.length}, p50 ${at(0.5)} ms, p95 ${at(0.95)} ms, most ${at(1)} ms`;
};

async function main() {
  const first = await launch();
  await (await first.firstWindow()).locator('#field:focus').waitFor({ timeout: 60_000 });
  await first.close();

  const starts: number[] = [];
  for (let i = 0; i < 5; i++) {
    const from = performance.now();
    const app = await launch();
    await (await app.firstWindow()).locator('#field:focus').waitFor();
    starts.push(performance.now() - from);
    await app.close();
  }
  console.log(`B1 start to a ready field (files already in memory, no reboot): ${spread(starts)}`);

  const app = await launch();
  const page = await app.firstWindow();
  await page.locator('#field:focus').waitFor();
  // tsx names the functions it sends into the page with a helper that the page does not have.
  await page.evaluate('globalThis.__name = (f) => f');
  const memory = () => app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => ({ type: m.type, mb: Math.round(m.memory.workingSetSize / 1024) })));
  console.log('B6 working set after the start (MB, shared pages counted in each):', JSON.stringify(await memory()));

  /** One key or code, and the time until what `done` looks for is drawn. */
  const step = (text: string, key: string, done: string) =>
    page.evaluate(
      ([t, k, d]) =>
        new Promise<number>((resolve) => {
          const field = document.querySelector('#field') as HTMLInputElement;
          const was = document.querySelectorAll('[data-testid=line]').length;
          const reached = () => (d === 'line' ? document.querySelectorAll('[data-testid=line]').length > was : document.querySelector(d) !== null);
          if (t) {
            field.value = t;
            field.dispatchEvent(new Event('input', { bubbles: true }));
          }
          const from = performance.now();
          const look = () => {
            if (!reached()) return false;
            watch.disconnect();
            requestAnimationFrame(() => setTimeout(() => resolve(performance.now() - from)));
            return true;
          };
          const watch = new MutationObserver(look);
          watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
          field.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
          look();
        }),
      [text, key, done],
    );

  const adds: number[] = [];
  const saves: number[] = [];
  let next = 0;
  const until = performance.now() + 35_000;
  while (performance.now() < until || adds.length < 100) {
    for (let line = 0; line < 10; line++) {
      // Packets only, from all over the 100,000: kinds 2 to 9 of every ten.
      const i = ((next * 7_919) % (GOODS / 10)) * 10 + 2 + (next % 8);
      next++;
      adds.push(await step(product(i).barcodes[0], 'Enter', 'line'));
    }
    await step('', 'F10', '[data-testid=due]');
    saves.push(await step('', 'F10', '.ws-banner--success'));
  }
  console.log(`B2 and B3 scan to the row and the new total on the screen: ${spread(adds)}`);
  console.log(`   F10 to "saved" on the screen, ten lines: ${spread(saves)}`);
  console.log(`B6 working set after ${saves.length} bills:`, JSON.stringify(await memory()));
  const waiting = await page.evaluate(() => window.counter.state().then((s) => s.waiting));
  console.log(`   bills in the store: ${waiting} of ${saves.length}`);
  await app.close();
  if (waiting !== saves.length) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await running?.close().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  });
