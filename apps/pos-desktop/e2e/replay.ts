/**
 * Days without a line, then a line that drops messages and answers, against the real API (Technology-Benchmark-Plan B8 and
 * B10, AC-SYNC-001): the counter's own store and sender on one side, the cloud's database on the other, compared bill by bill.
 *   WSO_API=http://127.0.0.1:3078 WSO_ENGINE=http://127.0.0.1:3091 DATABASE_OWNER_URL=… TSX_TSCONFIG_PATH=tsconfig.base.json node --import tsx apps/pos-desktop/e2e/replay.ts [--bills=2100]
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import type { CounterItem } from '@webshopify-one/contracts';
import { CounterStore, billTypeFor, billTotals, push, type BillLineInput } from '@webshopify-one/pos';
import { TEST_SHOP, seeded } from '@webshopify-one/pos/testing';
import { cloudAt, register } from '../counter/cloud';

const api = process.env['WSO_API'] as string;
/** What writes the items (ADR-059). */
const engine = process.env['WSO_ENGINE'] as string;
const bills = Number(process.argv.find((a) => a.startsWith('--bills='))?.slice(8) ?? 2_100);
const random = seeded(27);
const upTo = (n: number) => Math.floor(random() * n);
mkdirSync('tmp', { recursive: true });
const dir = mkdtempSync(path.join('tmp', 'pos-replay-'));

const call = async (method: string, url: string, body?: object, token?: string) => {
  const answer = await fetch(`${url === '/catalogue/products' ? engine : api}/api/v1${url}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = (await answer.json()) as Record<string, never>;
  if (!answer.ok) throw new Error(`${method} ${url}: ${JSON.stringify(json)}`);
  return json;
};

async function main() {
  const asked = await call('POST', '/auth/otp/request', { phone: `6${String(Date.now()).slice(-9)}` });
  const { token } = await call('POST', '/auth/otp/verify', { challengeId: asked['challengeId'], code: asked['devCode'] });
  const org = (await call('POST', '/organisations', { legalName: 'Replay', tradeName: 'Replay', gstScheme: 'unregistered', ownerName: 'Replay' }, token))['organisation'] as { id: string };
  const { branches: [branch] } = (await call('GET', '/branches', undefined, token)) as unknown as { branches: Array<{ id: string; invoicePrefix: string }> };
  for (let i = 0; i < 40; i++) await call('POST', '/catalogue/products', { name: `Item ${i}`, selling_price: 10 + i, tax_class: 'GST5' }, token);
  const { registrationCode } = await call('POST', '/terminals', { branchId: branch.id, code: 'R1', name: 'Replay' }, token);
  const { deviceToken } = await register(api, registrationCode, 'ed25519:test', 'replay');
  const cloud = cloudAt(api, deviceToken, 'replay');
  const goods: CounterItem[] = (await cloud.items(null, null)).items;

  let store = new CounterStore(path.join(dir, 'counter.db'), { branch: branch.invoicePrefix, counter: 'R1', roundToRupee: true, shop: { ...TEST_SHOP, taxMode: 'unregistered', gstin: null } });
  const sold = new Map<string, number>();
  for (let n = 0; n < bills; n++) {
    const day = `2027-01-${String(1 + Math.floor((n * 7) / bills)).padStart(2, '0')}`;
    const lines = Array.from({ length: 1 + upTo(19) }, (): BillLineInput => {
      const g = goods[upTo(goods.length)];
      const qtyMilli = 1000 * (1 + upTo(4));
      sold.set(g.variantId, (sold.get(g.variantId) ?? 0) + qtyMilli);
      return { variantId: g.variantId, name: g.name, nameTa: g.nameTa, unit: g.unit, hsnCode: g.hsnCode, qtyMilli, pricePaise: g.pricePaise, mrpPaise: g.mrpPaise, discountPaise: 0, ratePercent: 0, cessPercent: 0 };
    });
    store.commit({ type: billTypeFor('unregistered', lines), billDate: day, lines, payments: [{ mode: 'cash', amountPaise: billTotals(lines, true).grandPaise }] });
  }
  console.log(`${bills} bills over seven days without a line`);

  const from = performance.now();
  let [batches, lost, restarts] = [0, 0, 0];
  while (store.counts().waiting > 0) {
    await push(store, async (events) => {
      batches++;
      const messages = events.map(({ key, type, body }) => ({ key, type, body }));
      if (random() < 0.15) throw new Error('did not leave');
      const answers = await cloud.send(messages);
      // It arrived, and the counter does not hear of it; or the same batch is under way twice.
      if (random() < 0.2) {
        lost++;
        throw new Error('the answer was lost');
      }
      return random() < 0.1 ? cloud.send(messages) : answers;
    }, 20, 300_000);
    // The counter goes off now and then.
    if (random() < 0.3) {
      restarts++;
      store.close();
      store = new CounterStore(path.join(dir, 'counter.db'), { branch: branch.invoicePrefix, counter: 'R1', roundToRupee: true, shop: { ...TEST_SHOP, taxMode: 'unregistered', gstin: null } });
    }
  }
  const seconds = (performance.now() - from) / 1000;
  console.log(`handed over in ${seconds.toFixed(0)} s, ${((seconds * 1000) / bills).toFixed(0)} ms a bill: ${batches} batches, ${lost} answers lost, ${restarts} restarts`);

  const db = new pg.Client({ connectionString: process.env['DATABASE_OWNER_URL'] });
  await db.connect();
  const there = (await db.query('SELECT number FROM sales.bill WHERE org_id = $1 ORDER BY number', [org.id])).rows.map((r: { number: string }) => r.number);
  const taken = new Map((await db.query("SELECT variant_id, -sum(qty_delta) AS qty FROM inventory.stock_movement WHERE org_id = $1 AND reason = 'sale' GROUP BY 1", [org.id])).rows.map((r: { variant_id: string; qty: string }) => [r.variant_id, Number(r.qty) * 1000]));
  await db.end();
  const mine = store.numbers().sort();
  const missing = mine.filter((n) => !there.includes(n));
  const wrongStock = [...sold].filter(([id, qty]) => Math.round(taken.get(id) ?? 0) !== qty);
  console.log(`cloud: ${there.length} bills, ${missing.length} missing, ${there.length - new Set(there).size} twice; stock wrong for ${wrongStock.length} of ${sold.size} items; refused ${store.counts().refused}`);
  store.close();
  if (there.length !== bills || missing.length > 0 || wrongStock.length > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => rmSync(dir, { recursive: true, force: true }));
