import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { killOnce, tornCopy } from '../testing/crash';
import { COUNTER, TEST_SHOP, bill, lineOf, product, seeded } from '../testing/shop';
import { billTotals } from './bill';
import { BillRefused, CounterStore } from './store';
import { ReferenceCloud, push, type Send } from './sync';
import { ulid } from './ulid';

const room = path.resolve(__dirname, '../../../../../tmp');
let dir: string;
beforeEach(() => {
  // The project's own tmp folder is not in git: a fresh copy has none yet.
  mkdirSync(room, { recursive: true });
  dir = mkdtempSync(path.join(room, 'pos-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const open = (name = 'counter.db') => new CounterStore(path.join(dir, name), COUNTER);

describe('the store of a counter', () => {
  it('saves a bill whole, numbers bills one after the other, and has them after it is opened again', () => {
    let store = open();
    const random = seeded(1);
    const first = store.commit(bill(random, 3));
    expect(first.number).toBe('INR2/27/000001');
    expect(store.commit(bill(random, 2)).number).toBe('INR2/27/000002');
    // The financial year of the bill's own date, whatever the clock says; every type a series of its own.
    expect(store.commit(bill(random, 1, '2027-04-01')).number).toBe('INR2/28/000001');
    const free = bill(random, 1);
    expect(store.commit({ ...free, type: 'B', lines: free.lines.map((l) => ({ ...l, ratePercent: 0 })) }).number).toBe('BNR2/27/000001');
    expect(store.commit(bill(random, 1, '2027-03-31')).number).toBe('INR2/27/000003');
    store.close();
    store = open();
    expect([store.faults(), store.counts()]).toEqual([[], { bills: 5, waiting: 5, done: 0, refused: 0 }]);
    expect(store.waiting(1)[0]).toMatchObject({ key: `${first.id}:BillCreated:1`, body: { number: 'INR2/27/000001', grandPaise: first.grandPaise } });
    store.close();
  });

  it('uses no number for a bill that is refused, and none for one that fails while it is written', () => {
    const store = open();
    const good = bill(seeded(2), 2);
    expect(() => store.commit({ ...good, payments: [] })).toThrow(BillRefused);
    // A quantity the table does not take fails at the second line, after the number and the first line were written.
    const broken = { ...good, lines: [good.lines[0], { ...good.lines[1], variantId: null as unknown as string }] };
    expect(() => store.commit(broken)).toThrow();
    expect([store.counts().bills, store.faults()]).toEqual([0, []]);
    expect(store.commit(good).number).toBe('INR2/27/000001');
    store.close();
  });

  it('keeps the bill being made until it is saved', () => {
    let store = open();
    const next = bill(seeded(3), 4);
    store.saveDraft({ lines: next.lines.slice(0, 1) });
    store.saveDraft({ lines: next.lines });
    store.close();
    store = open();
    expect(store.draft()).toEqual({ lines: next.lines });
    store.commit(next);
    expect(store.draft()).toBeNull();
    store.close();
  });

  it('does not change or remove a saved bill, and is not opened twice', () => {
    const store = open();
    store.commit(bill(seeded(4), 2));
    expect(() => open()).toThrow(/locked/);
    store.close();
    const raw = new DatabaseSync(path.join(dir, 'counter.db'));
    for (const table of ['bill', 'bill_line', 'bill_payment']) {
      expect(() => raw.exec(`DELETE FROM ${table}`), table).toThrow(/final/);
      expect(() => raw.exec(`UPDATE ${table} SET rowid = rowid`), table).toThrow();
    }
    expect(() => raw.exec('UPDATE bill SET grand = grand + 1, round_off = round_off + 1')).toThrow(/final/);
    raw.close();
  });

  it('saves no bill for a buyer of another State, and uses no number for it', () => {
    const store = open();
    const next = bill(seeded(3), 2);
    const buyer = { name: 'A', address: 'B', state: 'Kerala', stateCode: '32' };
    expect(() => store.commit({ ...next, recipient: buyer })).toThrow(/OTHER_STATE/);
    expect([store.counts().bills, store.waiting(1)]).toEqual([0, []]);
    expect(store.commit({ ...next, recipient: { ...buyer, state: 'Tamil Nadu', stateCode: '33' } }).number).toMatch(/000001$/);
    store.close();
  });

  it('puts a bill aside and takes it back, on the screen or aside and never both, also after it was off', () => {
    let store = open();
    store.saveDraft({ lines: [1] });
    const first = store.hold({ lines: [1] });
    expect([store.draft(), store.heldCount()]).toEqual([null, 1]);
    store.saveDraft({ lines: [2] });
    const second = store.hold({ lines: [2] });
    store.close();
    store = open();
    expect(store.held().map((h) => [h.id, h.draft])).toEqual([[first, { lines: [1] }], [second, { lines: [2] }]]);
    expect(store.resume(first)).toEqual({ lines: [1] });
    expect([store.draft(), store.heldCount(), store.resume(first)]).toEqual([{ lines: [1] }, 1, null]);
    store.close();
  });

  it('gives a bill back as it was, whatever the shop and the catalogue say later', () => {
    let store = open();
    store.putProducts([product(13), product(10)]);
    const lines = [lineOf(product(13), 2000), lineOf(product(10), 1250)];
    const grand = billTotals(lines, true).grandPaise;
    const saved = store.commit({ type: 'M', billDate: '2026-12-31', lines, payments: [{ mode: 'cash', amountPaise: grand, tenderedPaise: grand + 5000 }], recipient: { name: 'A', address: 'B', state: 'Tamil Nadu', stateCode: '33' } });
    const was = store.bill(saved.id);
    expect(was).toMatchObject({ ...saved, printed: 0, shop: TEST_SHOP });
    expect(was?.lines[1]).toMatchObject({ unit: 'KG', nameTa: product(10).nameTa });
    expect(store.waiting(1)[0].body).toEqual({ ...saved, shop: TEST_SHOP });
    store.receiptPrinted(saved.id);
    store.putProducts([{ ...product(10), name: 'Other', unit: 'G' }]);
    store.close();
    store = new CounterStore(path.join(dir, 'counter.db'), { ...COUNTER, shop: { ...TEST_SHOP, name: 'New name' } });
    expect(store.bill()).toEqual({ ...was, printed: 1 });
    store.commit(bill(seeded(8), 1));
    expect(store.bill()?.shop.name).toBe('New name');
    expect(store.bill(saved.id)).toEqual({ ...was, printed: 1 });
    expect([store.bill('nothing'), store.faults()]).toEqual([null, []]);
    store.close();
  });

  it('finds an item by its barcode and by the beginning of a word in either language', () => {
    const store = open();
    store.putProducts(Array.from({ length: 200 }, (_, i) => product(i)));
    expect(store.byBarcode('8900000000013')?.variantId).toBe('V0000013');
    expect(store.byBarcode('nothing')).toBeNull();
    // Vowel signs are part of a Tamil word: "பரு" begins பருப்பு, and "பா" begins none of these.
    expect(store.search('பரு', 500)).toHaveLength(20);
    expect(store.search('பா')).toEqual([]);
    expect(store.search('ric brand10', 500).map((p) => p.variantId).sort()).toEqual(['V0000010', 'V0000100']);
    expect(store.search('"*) OR (')).toEqual([]);
    // A changed price and a barcode moved to another item are what the counter sees next.
    store.putProducts([{ ...product(13), pricePaise: 777, mrpPaise: null, name: 'Renamed', barcodes: ['111'] }]);
    expect([store.byBarcode('111')?.pricePaise, store.byBarcode('8900000000013'), store.search('renamed').length]).toEqual([777, null, 1]);
    store.close();
  });

  it('refuses a price above the MRP', () => {
    const store = open();
    const soap = product(13);
    const line = { ...lineOf(soap, 1000), pricePaise: (soap.mrpPaise as number) + 1 };
    expect(() => store.commit({ type: 'I', billDate: '2026-12-30', lines: [line], payments: [{ mode: 'cash', amountPaise: line.pricePaise }] })).toThrow(/ABOVE_MRP/);
    store.close();
  });
});

describe('after a crash', () => {
  it('has every bill it said was saved, whole and without a gap, when it is killed in the middle of saving', async () => {
    let printed = 0;
    for (const [i, ms] of [40, 95, 160].entries()) {
      const r = await killOnce(path.join(dir, 'killed.db'), i, ms);
      expect(r.faults, `kill ${i}`).toEqual([]);
      printed += r.printed;
    }
    expect(printed).toBeGreaterThan(3);
  }, 60_000);

  it('has a whole beginning of its bills wherever the log was torn', () => {
    const store = open('torn.db');
    const random = seeded(5);
    const all = Array.from({ length: 40 }, () => store.commit(bill(random, 10)).number);
    const found = new Set<number>();
    for (let i = 0; i <= 60; i++) {
      const r = tornCopy(path.join(dir, 'torn.db'), path.join(dir, `copy${i}.db`), i === 60 ? 1 : random());
      expect(r.faults, `tear ${i}`).toEqual([]);
      expect(r.numbers).toEqual(all.slice(0, r.numbers.length));
      found.add(r.numbers.length);
    }
    // The untorn log has all of them, and the tears fell in many places.
    expect(found.has(40)).toBe(true);
    expect(found.size).toBeGreaterThan(10);
    store.close();
  });
});

describe('to the cloud', () => {
  it('has each bill there once after seven days without a line and a line that drops messages and answers', async () => {
    const store = open();
    const cloud = new ReferenceCloud();
    const random = seeded(6);
    const day = (n: number) => new Date(Date.UTC(2027, 2, 28 + n)).toISOString().slice(0, 10);
    const saved = new Map<string, number>();
    // 28 March to 3 April: the financial year ends in the middle.
    for (let d = 0; d < 7; d++)
      for (let i = 0; i < 100; i++) {
        const b = store.commit(bill(random, 1 + (i % 10), day(d)));
        saved.set(b.number, b.grandPaise);
      }
    const bad: Send = async (events) => {
      const luck = random();
      if (luck < 0.3) throw new Error('never arrived');
      const answers = cloud.receive(events);
      if (luck < 0.6) throw new Error('arrived, the answer was lost');
      return luck < 0.8 ? answers.slice(0, Math.floor(answers.length / 2)) : answers;
    };
    let tries = 0;
    while (store.counts().waiting > 0 && tries++ < 1000) await push(store, bad, 50);
    expect(tries).toBeGreaterThan(5);
    expect(store.counts()).toEqual({ bills: 700, waiting: 0, done: 700, refused: 0 });
    expect(new Map([...cloud.bills.values()].map((b) => [b.number, b.grandPaise]))).toEqual(saved);
    expect(cloud.bills.size).toBe(700);
    expect([...saved.keys()].filter((n) => n.includes('/28/'))).toHaveLength(300);
    store.close();
  });

  it('refuses a number that another bill holds, and shows it instead of sending it for ever', async () => {
    const cloud = new ReferenceCloud();
    const send: Send = async (events) => cloud.receive(events);
    // One counter's store copied to a second machine: both give out number 1.
    for (const [i, name] of ['one.db', 'two.db'].entries()) {
      const store = open(name);
      store.commit(bill(seeded(i), 2));
      expect(await push(store, send)).toEqual({ settled: 1, online: true });
      expect(store.counts()).toMatchObject(i === 0 ? { done: 1, refused: 0 } : { done: 0, refused: 1 });
      store.close();
    }
    expect(cloud.bills.size).toBe(1);
  });

  it('answers a message it has had with "duplicate"', () => {
    const store = open();
    store.commit(bill(seeded(9), 1));
    const cloud = new ReferenceCloud();
    expect([cloud.receive(store.waiting()), cloud.receive(store.waiting())].map(([a]) => a.status)).toEqual(['applied', 'duplicate']);
    store.close();
  });

  it('does not run for ever against a cloud that answers nothing it was asked', async () => {
    const store = open();
    store.commit(bill(seeded(8), 1));
    expect(await push(store, async () => [{ key: 'other', status: 'applied' }])).toEqual({ settled: 0, online: false });
    expect(store.counts().waiting).toBe(1);
    store.close();
  });
});

describe('an id', () => {
  it('sorts in the order made, also within a millisecond and when the clock goes back', () => {
    const now = Date.now() + 10_000;
    const ids = [ulid(now), ulid(now), ulid(now - 5000), ulid(now + 1), ...Array.from({ length: 500 }, () => ulid(now + 1))];
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => /^[0-9A-HJKMNP-TV-Z]{26}$/.test(id))).toBe(true);
  });
});
