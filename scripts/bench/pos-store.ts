/**
 * The counter store measured and broken on purpose (M01 benchmark, WSO-006): B2, B3, B4, B8, B9 and B10 of
 * `Docs/Research/Technology-Benchmark-Plan.md`, as far as they can be done without a shop's PC and without its screen.
 *
 *   node --no-warnings --import tsx scripts/bench/pos-store.ts [folder on the disk to measure]
 *
 * B9 here is `kill -9` and logs torn at a random byte. Neither is a power cut: what a disk does with its own cache when
 * the power goes can only be seen on the PC itself.
 */
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { billTotals } from '../../libs/domain/pos/src/lib/bill';
import { CounterStore } from '../../libs/domain/pos/src/lib/store';
import { ReferenceCloud, push, type Send } from '../../libs/domain/pos/src/lib/sync';
import { killOnce, tornCopy } from '../../libs/domain/pos/src/testing/crash';
import { COUNTER, bill, lineOf, product, seeded } from '../../libs/domain/pos/src/testing/shop';

const room = path.resolve(process.argv[2] ?? 'tmp');
mkdirSync(room, { recursive: true });
const dir = mkdtempSync(path.join(room, 'pos-bench-'));
const file = path.join(dir, 'counter.db');
const rows: Array<[string, string, string, string, boolean]> = [];
const ms = (n: number) => `${n.toFixed(n < 10 ? 2 : 0)} ms`;
const timed = (times: number, work: (i: number) => void) => {
  const all: number[] = [];
  for (let i = 0; i < times; i++) {
    const t = performance.now();
    work(i);
    all.push(performance.now() - t);
  }
  all.sort((a, b) => a - b);
  const at = (p: number) => all[Math.min(all.length - 1, Math.floor(all.length * p))];
  return { p50: at(0.5), p95: at(0.95), max: all[all.length - 1], text: `p50 ${ms(at(0.5))}, p95 ${ms(at(0.95))}, most ${ms(all[all.length - 1])}` };
};
const random = seeded(2027);

async function main() {
  let store = new CounterStore(file, COUNTER);
  let t = performance.now();
  store.putProducts((function* () { for (let i = 0; i < 100_000; i++) yield product(i); })());
  const load = performance.now() - t;
  store.close();
  // Only a closed store has all of it in the one file.
  rows.push(['—', '100,000 items written, with both names searchable', '—', `${(load / 1000).toFixed(1)} s, ${(statSync(file).size / 1e6).toFixed(0)} MB`, true]);
  t = performance.now();
  store = new CounterStore(file, COUNTER);
  store.byBarcode('8900000050000');
  rows.push(['part of B1', 'Store opened and first barcode found', '—', ms(performance.now() - t), true]);

  let r = timed(1000, () => { if (!store.byBarcode(`89${String(Math.floor(random() * 100_000)).padStart(11, '0')}`)) throw new Error('not found'); });
  rows.push(['part of B2', 'Barcode to item, 1,000 times', 'p95 ≤ 100 ms with the screen', r.text, r.p95 <= 100]);
  r = timed(500, (i) => { if (!store.search(['சர்', 'பரு', 'soap br', 'oil brand12'][i % 4]).length) throw new Error('not found'); });
  rows.push(['—', 'Item by the beginning of its name, Tamil and English, 500 times', '—', r.text, true]);
  const lines = Array.from({ length: 100 }, (_, i) => lineOf(product(i * 37), 1000));
  r = timed(100, (i) => { billTotals(lines.slice(0, i + 1), true); store.saveDraft({ lines: lines.slice(0, i + 1) }); });
  rows.push(['part of B3', 'Line added, tax worked out, draft on the disk, 100 times', 'p95 ≤ 150 ms with the screen', r.text, r.p95 <= 150]);
  const bills = Array.from({ length: 500 }, () => bill(random, 10));
  r = timed(500, (i) => { store.commit(bills[i]); });
  rows.push(['B4', '500 bills of 10 lines, each on the disk', 'p95 ≤ 500 ms', r.text, r.p95 <= 500]);

  for (let i = 500; i < 5000; i++) store.commit(bill(random, 10));
  const cloud = new ReferenceCloud();
  const good: Send = async (events) => cloud.receive(events);
  t = performance.now();
  await push(store, good);
  const took = performance.now() - t;
  rows.push(['B10', '5,000 waiting bills handed over (no network in between)', 'record; no duplicates', `${(took / 1000).toFixed(1)} s, ${cloud.bills.size} in the cloud`, cloud.bills.size === 5000 && store.counts().waiting === 0]);

  // B8: seven days of 300 bills without a line, then a line that loses four batches in ten.
  const before = cloud.bills.size;
  for (let d = 0; d < 7; d++) for (let i = 0; i < 300; i++) store.commit(bill(random, 5, `2027-01-0${d + 1}`));
  let lost = 0;
  while (store.counts().waiting > 0) await push(store, async (events) => {
    if (random() < 0.2) { lost++; throw new Error('never arrived'); }
    const answers = cloud.receive(events);
    if (random() < 0.25) { lost++; throw new Error('the answer was lost'); }
    return answers;
  }, 100);
  const same = store.numbers().length === cloud.bills.size && new Set([...cloud.bills.values()].map((b) => b.number)).size === cloud.bills.size;
  rows.push(['B8', 'Seven days offline (2,100 bills), then a line that failed ' + lost + ' times', '0 lost, 0 twice', `${cloud.bills.size - before} arrived, ${same && store.faults().length === 0 ? 'none lost, none twice' : 'NOT THE SAME'}`, same && cloud.bills.size - before === 2100]);

  // B9: torn logs of the store as it is, then kills of a counter of its own.
  let bad: string[] = [];
  const small = new CounterStore(path.join(dir, 'torn.db'), COUNTER);
  for (let i = 0; i < 60; i++) small.commit(bill(random, 10));
  const depths = new Set<number>();
  for (let i = 0; i < 400; i++) {
    const torn = tornCopy(path.join(dir, 'torn.db'), path.join(dir, 'copy.db'), random());
    depths.add(torn.numbers.length);
    bad.push(...torn.faults);
    rmSync(path.join(dir, 'copy.db'), { force: true });
    rmSync(path.join(dir, 'copy.db-wal'), { force: true });
  }
  small.close();
  rows.push(['part of B9', `Log torn at a random byte, 400 times (${depths.size} different lengths found)`, 'no half bill, no gap', bad.length ? bad.slice(0, 3).join('; ') : 'none', bad.length === 0]);
  bad = [];
  let printed = 0;
  const kills = Array.from({ length: 60 }, (_, i) => i);
  await Promise.all([0, 1, 2, 3].map(async (lane) => {
    for (const i of kills.filter((k) => k % 4 === lane)) {
      const k = await killOnce(path.join(dir, `killed${lane}.db`), i, 20 + Math.floor(seeded(i)() * 250));
      printed += k.printed;
      bad.push(...k.faults);
    }
  }));
  rows.push(['part of B9', `Killed while saving, 60 times (${printed} bills printed before)`, '0 saved bills lost', bad.length ? bad.slice(0, 3).join('; ') : 'none lost', bad.length === 0]);
  store.close();

  console.log(`${os.cpus()[0].model.trim()}, ${os.cpus().length} threads, ${(os.totalmem() / 2 ** 30).toFixed(0)} GB, ${os.type()} ${os.release()}, Node ${process.version}\n`);
  console.log('| Plan | What | Asked | Measured | |\n| --- | --- | --- | --- | --- |');
  for (const [id, what, asked, got, ok] of rows) console.log(`| ${id} | ${what} | ${asked} | ${got} | ${ok ? 'holds' : 'FAILS'} |`);
  if (rows.some((x) => !x[4])) process.exitCode = 1;
}
main().finally(() => rmSync(dir, { recursive: true, force: true }));
