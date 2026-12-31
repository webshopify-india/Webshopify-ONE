import type { CounterHello, CounterItem, CounterItems } from '@webshopify-one/contracts';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { COUNTER, seeded } from '../testing/shop';
import { pullItems, type Cloud } from './pull';
import { CounterStore } from './store';

const root = path.resolve(__dirname, '../../../../../tmp');
let dir: string;
beforeEach(() => {
  mkdirSync(root, { recursive: true });
  dir = mkdtempSync(path.join(root, 'pos-pull-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const RATES = [
  { taxClassCode: 'GST5', ratePercent: 5, cessPercent: 0, effectiveFrom: '2017-07-01', effectiveTo: null },
  { taxClassCode: 'GST12', ratePercent: 12, cessPercent: 0, effectiveFrom: '2017-07-01', effectiveTo: '2027-01-31' },
  { taxClassCode: 'GST12', ratePercent: 18, cessPercent: 1, effectiveFrom: '2027-02-01', effectiveTo: '2027-02-28' },
];
const id = (n: number) => `i${String(n).padStart(3, '0')}`;
const item = (n: number, over: Partial<CounterItem> = {}): CounterItem => ({ variantId: id(n), name: `Item ${n}`, nameTa: null, hsnCode: '1006', unit: 'PCS', pricePaise: 100 + n, mrpPaise: null, taxClass: 'GST5', barcodes: [`c${n}`], ...over });

/** A cloud that numbers its changes and answers in small pages; anything may happen between two of them. */
class Shelf implements Cloud {
  readonly items_ = new Map<string, { item: CounterItem | null; changed: number }>();
  clock = 1;
  name = 'a';
  between: () => void = () => undefined;
  put(n: number, over: Partial<CounterItem> = {}) {
    this.items_.set(id(n), { item: item(n, over), changed: ++this.clock });
  }
  drop(n: number) {
    if (this.items_.has(id(n))) this.items_.set(id(n), { item: null, changed: ++this.clock });
  }
  hello(): Promise<CounterHello> {
    throw new Error('not asked here');
  }
  send(): Promise<never> {
    throw new Error('not asked here');
  }
  async items(since: string | null, after: string | null): Promise<CounterItems> {
    this.between();
    const [name, from] = (since ?? '-').split('-');
    const whole = name !== this.name;
    const rows = [...this.items_].filter(([k, v]) => k > (after ?? '') && (whole ? v.item !== null : v.changed >= Number(from))).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, 7);
    return { whole, items: rows.flatMap(([, v]) => v.item ?? []), gone: rows.filter(([, v]) => v.item === null).map(([k]) => k), after: rows.length === 7 ? rows[6][0] : null, bookmark: `${this.name}-${this.clock + 1}` };
  }
}
const always = async () => true;
const open = (today = '2027-01-15') => new CounterStore(path.join(dir, 'counter.db'), COUNTER, () => today);
/** What the store holds must be what is on the shelf, found by each barcode. */
const same = (store: CounterStore, shelf: Shelf) => {
  const there = [...shelf.items_.values()].flatMap((v) => v.item ?? []);
  expect(store.productCount()).toBe(there.length);
  for (const i of there) for (const code of i.barcodes) expect(store.byBarcode(code), code).toMatchObject({ variantId: i.variantId, name: i.name, pricePaise: i.pricePaise });
};

describe('the items of a counter follow the cloud', () => {
  it('end up the same whatever changes, breaks off or moves to another database in between', async () => {
    for (let seed = 1; seed <= 40; seed++) {
      const random = seeded(seed);
      const upTo = (n: number) => Math.floor(random() * n);
      const shelf = new Shelf();
      let store = new CounterStore(path.join(dir, `${seed}.db`), COUNTER, () => '2027-01-15');
      store.setRates(RATES);
      const change = () => {
        const n = upTo(40);
        if (random() < 0.25) shelf.drop(n);
        // Now and then a barcode moves from one item to another.
        else shelf.put(n, { pricePaise: 100 + upTo(1000), name: `Item ${n} ${upTo(9)}` });
      };
      for (let i = 0; i < 30; i++) change();
      for (let round = 0; round < 12; round++) {
        for (let i = upTo(6); i > 0; i--) change();
        if (random() < 0.1) shelf.name += 'x';
        const breaks = random() < 0.4 ? upTo(4) : -1;
        let page = 0;
        shelf.between = () => {
          if (page++ === breaks) throw new Error('the line is down');
          if (random() < 0.5) change();
        };
        await pullItems(store, shelf, always).catch(() => false);
        if (random() < 0.2) {
          store.close();
          store = new CounterStore(path.join(dir, `${seed}.db`), COUNTER, () => '2027-01-15');
        }
      }
      shelf.between = () => undefined;
      expect(await pullItems(store, shelf, always)).toBe(true);
      same(store, shelf);
      store.close();
    }
  }, 60_000);

  it('hands a barcode over from one item to another, in whichever order they come', async () => {
    const store = open();
    store.setRates(RATES);
    const shelf = new Shelf();
    for (const [from, to] of [[1, 2], [4, 3]]) {
      shelf.put(from, { barcodes: ['moves'] });
      shelf.put(to, { barcodes: [] });
      await pullItems(store, shelf, always);
      expect(store.byBarcode('moves')?.variantId).toBe(id(from));
      shelf.put(from, { barcodes: [] });
      shelf.put(to, { barcodes: ['moves'] });
      await pullItems(store, shelf, always);
      expect(store.byBarcode('moves')?.variantId).toBe(id(to));
      // Taken off, it finds nothing: it must not go on selling the item it was on.
      shelf.put(to, { barcodes: [] });
      await pullItems(store, shelf, always);
      expect(store.byBarcode('moves')).toBeNull();
    }
    store.close();
  });

  it('changes nothing while a bill is being made, and all of it afterwards', async () => {
    const store = open();
    store.setRates(RATES);
    const shelf = new Shelf();
    shelf.put(1);
    await pullItems(store, shelf, always);
    shelf.put(1, { pricePaise: 999 });
    expect(await pullItems(store, shelf, async () => false)).toBe(false);
    expect(store.byId(id(1))?.pricePaise).toBe(101);
    expect(await pullItems(store, shelf, always)).toBe(true);
    expect(store.byId(id(1))?.pricePaise).toBe(999);
    store.close();
  });

  it('takes the tax rate of the day, and sells nothing that has none', () => {
    const rate = (today: string) => {
      const store = open(today);
      store.setRates(RATES);
      store.applyItems([item(1, { taxClass: 'GST12' }), item(2)], []);
      const p = store.byBarcode('c1');
      const out = [p && [p.ratePercent, p.cessPercent], store.search('Item').length, store.withoutRate()];
      store.close();
      return out;
    };
    expect([rate('2027-01-31'), rate('2027-02-01'), rate('2027-03-01')]).toEqual([[[12, 0], 2, 0], [[18, 1], 2, 0], [null, 1, 1]]);
  });

  it('keeps a store that was made before items came from the cloud', () => {
    const store = open();
    store.close();
    const again = open();
    expect([again.bookmark(), again.withoutRate()]).toEqual([null, 0]);
    again.useShop({ ...COUNTER.shop, address: 'moved' });
    again.close();
  });
});
