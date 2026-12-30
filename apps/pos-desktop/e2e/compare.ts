/**
 * Electron and Tauri with the same window, side by side on one machine (Technology-Benchmark-Plan B1 to B3, B5, B6).
 * Both are started as programs and driven over the debugging port of their browser engine, so that nothing but the
 * programs differs. Tauri has such a port only on Windows.
 *   TSX_TSCONFIG_PATH=tsconfig.base.json node --import tsx apps/pos-desktop/e2e/compare.ts [--minutes=2]
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import type {} from '../counter/contract';
import { product } from '@webshopify-one/pos/testing';
import { spread, stepsIn } from './steps';

const windows = process.platform === 'win32';
const root = process.cwd();
const built = path.join(root, 'dist/apps/pos-desktop');
const minutes = Number(process.argv.find((a) => a.startsWith('--minutes='))?.slice(10) ?? 2);
const GOODS = 100_000;
mkdirSync(path.join(root, 'tmp'), { recursive: true });
const dir = mkdtempSync(path.join(root, 'tmp/pos-compare-'));

const SHELLS = {
  electron: { program: createRequire(path.join(root, 'package.json'))('electron') as unknown as string, first: [path.join(built, 'electron/main.cjs')], port: 9333 },
  tauri: { program: path.join(built, `tauri/webshopify-one-counter${windows ? '.exe' : ''}`), first: [], port: 9334 },
};
type Shell = keyof typeof SHELLS;
const shells: Shell[] = windows ? ['electron', 'tauri'] : ['electron'];

interface Running {
  child: ChildProcess;
  browser: Browser;
  page: Page;
  /** From the start of the program to a field ready for the first scan. */
  ready: number;
}
const paper = (shell: Shell) => path.join(dir, `${shell}.paper`);
const size = (file: string) => statSync(file, { throwIfNoEntry: false })?.size ?? 0;

async function start(shell: Shell): Promise<Running> {
  const { program, first, port } = SHELLS[shell];
  const from = performance.now();
  const child = spawn(program, [...first, `--data=${path.join(dir, shell)}`, `--demo=${GOODS}`, `--printer=file:${paper(shell)}`, ...(windows ? [] : ['--no-sandbox']), ...(shell === 'electron' ? [`--remote-debugging-port=${port}`] : [])], {
    stdio: 'ignore', env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  });
  let browser: Browser | undefined;
  while (!browser) {
    if (performance.now() - from > 60_000 || child.exitCode !== null) {
      const there = child.exitCode === null ? family(child.pid as number).map((p) => p.name) : [];
      child.kill('SIGKILL');
      throw new Error(`${shell} opened no port to drive it by (exit ${child.exitCode}); running: ${there.join(', ')}`);
    }
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined);
    if (!browser) await pause(20);
  }
  let page: Page | undefined;
  while (!page) {
    page = browser.contexts()[0]?.pages()[0];
    if (!page) await pause(10);
  }
  await page.locator('#field:focus').waitFor({ timeout: 60_000 });
  return { child, browser, page, ready: performance.now() - from };
}

interface Proc {
  pid: number;
  parent: number;
  name: string;
  /** All memory in use, and the part shared with no other program. */
  mb: number;
  ownMb: number;
}
function processes(): Proc[] {
  if (windows) {
    const script = '$own=@{}; Get-CimInstance Win32_PerfRawData_PerfProc_Process | ForEach-Object { $own[[int]$_.IDProcess]=$_.WorkingSetPrivate }; Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ pid=$_.ProcessId; parent=$_.ParentProcessId; name=$_.Name; mb=$_.WorkingSetSize/1MB; ownMb=$own[[int]$_.ProcessId]/1MB } } | ConvertTo-Json -Compress';
    return JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', script], { maxBuffer: 1 << 26 }).toString()) as Proc[];
  }
  return execFileSync('ps', ['-eo', 'pid=,ppid=,rss=,comm='])
    .toString().trim().split('\n')
    .map((l) => l.trim().split(/\s+/))
    .map(([pid, parent, rss, ...name]) => ({ pid: Number(pid), parent: Number(parent), name: name.join(' '), mb: Number(rss) / 1024, ownMb: ownOf(pid) }));
}
function ownOf(pid: string): number {
  try {
    return [...readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8').matchAll(/^Private_\w+:\s+(\d+) kB/gm)].reduce((n, m) => n + Number(m[1]), 0) / 1024;
  } catch {
    return 0;
  }
}
function family(pid: number): Proc[] {
  const all = processes();
  const mine = all.filter((p) => p.pid === pid);
  for (let i = 0; i < mine.length; i++) mine.push(...all.filter((p) => p.parent === mine[i].pid && !mine.some((m) => m.pid === p.pid)));
  return mine;
}
function memory(shell: Shell, when: string, pid: number): void {
  const all = family(pid);
  const sum = (key: 'mb' | 'ownMb') => Math.round(all.reduce((n, p) => n + p[key], 0));
  console.log(`B6 ${shell} ${when}: working set ${sum('mb')} MB, of it unshared ${sum('ownMb')} MB; ${all.map((p) => `${p.name} ${Math.round(p.mb)}/${Math.round(p.ownMb)}`).join(', ')}`);
}

/** Ends the program as a crash would, itself alone, and says what of its family stays behind. */
async function end(shell: Shell, r: Running): Promise<void> {
  const mine = family(r.child.pid as number).map((p) => p.pid);
  await r.browser.close().catch(() => undefined);
  r.child.kill('SIGKILL');
  let left: Proc[] = [];
  for (let i = 0; i < 50; i++) {
    await pause(100);
    left = processes().filter((p) => mine.includes(p.pid));
    if (left.length === 0) return;
  }
  console.log(`   ${shell}: still running 5 seconds and more after its end: ${left.map((p) => p.name).join(', ')}`);
  for (const p of left) process.kill(p.pid, 'SIGKILL');
}

let next = 0;
const packet = () => {
  const i = ((next * 7_919) % (GOODS / 10)) * 10 + 2 + (next % 8);
  next++;
  return product(i).barcodes[0];
};

async function main() {
  const running = new Map<Shell, Running>();
  try {
    for (const shell of shells) await end(shell, await start(shell)); // the goods are loaded once
    const starts = new Map<Shell, number[]>(shells.map((s) => [s, []]));
    for (let i = 0; i < 10; i++)
      for (const shell of shells) {
        const r = await start(shell);
        starts.get(shell)?.push(r.ready);
        await end(shell, r);
      }
    for (const shell of shells) console.log(`B1 ${shell}, start to a ready field, files already in memory: ${spread(starts.get(shell) ?? [])}`);

    for (const shell of shells) {
      const r = await start(shell);
      running.set(shell, r);
      await pause(3_000);
      memory(shell, 'after the start', r.child.pid as number);
      const step = await stepsIn(r.page);
      const adds: number[] = [];
      const saves: number[] = [];
      const prints: number[] = [];
      if ((await r.page.evaluate(() => document.documentElement.lang)) !== 'ta') await r.page.getByRole('button', { name: 'தமிழ்', exact: true }).click();
      for (let bill = 0; bill < 25; bill++) {
        for (let line = 0; line < 10; line++) adds.push(await step(packet(), 'Enter', 'line'));
        await step('', 'F10', '[data-testid=due]');
        const before = size(paper(shell));
        const from = performance.now();
        const saved = step('', 'F10', '.ws-banner--success');
        while (size(paper(shell)) === before) await pause(1);
        prints.push(performance.now() - from);
        saves.push(await saved);
        await pause(50);
      }
      console.log(`B2, B3 ${shell}, scan to the screen: ${spread(adds)}`);
      console.log(`B4 ${shell}, F10 to "saved": ${spread(saves)}`);
      console.log(`B5 ${shell}, F10 to a Tamil receipt in the printer's hands: ${spread(prints)}`);
    }

    // Both go on billing at once: ten lines about every five seconds.
    const until = performance.now() + minutes * 60_000;
    const made = new Map<Shell, number>(shells.map((s) => [s, 25]));
    let told = performance.now();
    while (performance.now() < until) {
      for (const [shell, r] of running) {
        const step = await stepsIn(r.page);
        for (let line = 0; line < 10; line++) await step(packet(), 'Enter', 'line');
        await step('', 'F10', '[data-testid=due]');
        await step('', 'F10', '.ws-banner--success');
        made.set(shell, (made.get(shell) ?? 0) + 1);
      }
      await pause(4_000);
      if (performance.now() - told > 600_000) {
        told = performance.now();
        for (const [shell, r] of running) memory(shell, `after ${made.get(shell)} bills`, r.child.pid as number);
      }
    }
    for (const [shell, r] of running) {
      memory(shell, `after ${minutes} minutes and ${made.get(shell)} bills`, r.child.pid as number);
      const waiting = await r.page.evaluate(() => window.counter.state().then((s) => s.waiting));
      await end(shell, r);
      const again = await start(shell);
      const kept = await again.page.evaluate(() => window.counter.state().then((s) => s.waiting));
      await end(shell, again);
      console.log(`   ${shell}: ${made.get(shell)} bills made, ${waiting} in the store, ${kept} after it was cut off`);
      if (waiting !== made.get(shell) || kept !== waiting) process.exitCode = 1;
    }
  } finally {
    for (const r of running.values()) r.child.kill('SIGKILL');
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pause(1_000);
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    } catch (error) {
      console.error(`left behind: ${dir} (${String(error)})`);
    }
    process.exit();
  });
