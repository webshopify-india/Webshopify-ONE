import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, statSync, truncateSync } from 'node:fs';
import path from 'node:path';
import { CounterStore } from '../lib/store';
import { COUNTER } from './shop';

/** Kill a counter in the middle of saving, open its store again, and say what is wrong: nothing, it is hoped. */
export async function killOnce(file: string, seed: number, afterMs: number): Promise<{ faults: string[]; printed: number }> {
  const child = spawn(process.execPath, ['--no-warnings', '--import', 'tsx', path.join(__dirname, 'cashier.ts'), file, String(seed)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, TSX_TSCONFIG_PATH: path.resolve(__dirname, '../../../../../tsconfig.base.json') } });
  let out = '';
  await new Promise<void>((done, reject) => {
    child.stdout.on('data', (chunk: Buffer) => {
      if (!out) setTimeout(() => child.kill('SIGKILL'), afterMs);
      out += chunk.toString();
    });
    child.on('close', (_code, signal) => (signal === 'SIGKILL' ? done() : reject(new Error('the counter ended by itself'))));
  });
  // A line cut in two by the kill was not said.
  const printed = out.slice(0, out.lastIndexOf('\n')).split('\n').slice(1).filter(Boolean);
  const store = new CounterStore(file, COUNTER);
  try {
    const saved = new Set(store.numbers());
    const lost = printed.filter((n) => !saved.has(n));
    return { faults: [...store.faults(), ...(lost.length ? [`printed and not saved: ${lost.join(', ')}`] : [])], printed: printed.length };
  } finally {
    store.close();
  }
}

/**
 * What a power cut can leave: the file as it was, and the write-ahead log only up to some byte. `file` must be a store that
 * is still open or was killed, so that its log is there. Gives the numbers found and what is wrong.
 */
export function tornCopy(file: string, to: string, share: number): { faults: string[]; numbers: string[] } {
  if (!existsSync(`${file}-wal`)) throw new Error('no log to tear');
  copyFileSync(file, to);
  copyFileSync(`${file}-wal`, `${to}-wal`);
  truncateSync(`${to}-wal`, Math.floor(statSync(`${to}-wal`).size * share));
  const store = new CounterStore(to, COUNTER);
  try {
    return { faults: store.faults(), numbers: store.numbers() };
  } finally {
    store.close();
  }
}
