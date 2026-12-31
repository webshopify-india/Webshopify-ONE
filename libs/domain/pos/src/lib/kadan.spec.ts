import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { COUNTER, bill, lineOf, product, seeded } from '../testing/shop';
import { billTotals } from './bill';
import { findCustomers, overLimit } from './kadan';
import { receiptRows } from './receipt';
import { CounterStore, ReturnRefused } from './store';

const room = path.resolve(__dirname, '../../../../../tmp');
let dir: string;
beforeEach(() => {
  mkdirSync(room, { recursive: true });
  dir = mkdtempSync(path.join(room, 'pos-kadan-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const open = () => new CounterStore(path.join(dir, 'counter.db'), COUNTER);
const DAY = '2026-12-31';
const selvi = { id: 's', name: 'Selvi', nameTa: 'செல்வி', owedPaise: 0 };
const priced = () => { const lines = [lineOf(product(3), 1_000)]; return { lines, grand: billTotals(lines, true).grandPaise }; };

describe('kadan at a counter', () => {
  it('knows what is owed without a line, and counts nothing twice when the cloud has it, in whatever order things happen', () => {
    let store = open();
    const random = seeded(59);
    /** The cloud: what it was sent, and the figure it last gave the counter. */
    let [cloud, said, truth] = [0, 0, 0];
    const figure = () => said + (store.ownKadan().get('s') ?? 0);
    for (let i = 0; i < 800; i++) {
      const what = random();
      if (what < 0.35) {
        const { lines, grand } = priced();
        const kadan = 1 + Math.floor(random() * grand);
        store.commit({ type: 'I', billDate: DAY, lines, payments: [{ mode: 'kadan', amountPaise: kadan }, ...(grand > kadan ? [{ mode: 'cash' as const, amountPaise: grand - kadan }] : [])] }, new Date(), {}, selvi);
        truth += kadan;
      } else if (what < 0.5) {
        const amountPaise = 1 + Math.floor(random() * 50_000);
        store.receiveKadan({ customer: selvi, amountPaise, mode: 'cash' }, DAY);
        truth -= amountPaise;
      } else if (what < 0.6) {
        // Someone pays at the office: the cloud knows, the counter not yet.
        cloud -= 1_000;
        truth -= 1_000;
      } else if (what < 0.8) {
        // A part of what waits arrives.
        const waiting = store.waiting(1 + Math.floor(random() * 5));
        for (const e of waiting) cloud += e.type === 'BillCreated' ? e.body.payments.reduce((n, p) => n + (p.mode === 'kadan' ? p.amountPaise : 0), 0) : e.type === 'KadanReceived' ? -e.body.amountPaise : 0;
        store.settle(waiting.map((e) => ({ key: e.key, status: 'applied' })));
      } else if (what < 0.98) {
        // The counter asks for figures; a bill may be made, and arrive, while the answer is on its way.
        const arrived = store.arrivedKadan();
        const answer = cloud;
        if (random() < 0.5) {
          store.receiveKadan({ customer: selvi, amountPaise: 7, mode: 'upi' }, DAY);
          truth -= 7;
          if (random() < 0.5) {
            for (const e of store.waiting()) { cloud += e.type === 'BillCreated' ? e.body.payments.reduce((n, p) => n + (p.mode === 'kadan' ? p.amountPaise : 0), 0) : e.type === 'KadanReceived' ? -e.body.amountPaise : 0; }
            store.settle(store.waiting().map((e) => ({ key: e.key, status: 'applied' })));
          }
        }
        said = answer;
        store.kadanSeen(arrived);
      } else {
        store.close();
        store = open();
      }
      // Never less than the truth but for what was paid at the office since: that the counter cannot know.
      expect(figure()).toBeGreaterThanOrEqual(truth);
    }
    for (const e of store.waiting(10_000)) cloud += e.type === 'BillCreated' ? e.body.payments.reduce((n, p) => n + (p.mode === 'kadan' ? p.amountPaise : 0), 0) : e.type === 'KadanReceived' ? -e.body.amountPaise : 0;
    store.settle(store.waiting(10_000).map((e) => ({ key: e.key, status: 'applied' })));
    const arrived = store.arrivedKadan();
    said = cloud;
    store.kadanSeen(arrived);
    expect([figure(), cloud, store.ownKadan().size, store.faults()]).toEqual([truth, truth, 0, []]);
    store.close();
  }, 30_000);

  it('is somebody\'s, is on the receipt, goes to the cloud with the bill, and goods returned lower it', () => {
    const store = open();
    const { lines, grand } = priced();
    const sale = { type: 'I' as const, billDate: DAY, lines, payments: [{ mode: 'kadan' as const, amountPaise: grand }] };
    expect(() => store.commit(sale)).toThrow(/somebody/);
    store.addCustomer({ id: 's', name: 'Selvi', nameTa: null, phone: null, address: null, limitPaise: null }, null);
    expect(store.ownCustomers().map((c) => c.id)).toEqual(['s']);
    const saved = store.commit(sale, new Date(), {}, { ...selvi, owedPaise: grand + 100 });
    expect(store.waiting().map((e) => e.type)).toEqual(['CustomerCreated', 'BillCreated']);
    // They stay on the list until the cloud's own list has them, not only until the cloud has the message.
    store.settle([{ key: store.waiting()[0].key, status: 'applied' }]);
    expect(store.ownCustomers()).toHaveLength(1);
    store.kadanSeen(store.arrivedKadan());
    expect(store.ownCustomers()).toHaveLength(0);
    expect(store.waiting()[0].body).toMatchObject({ customer: { id: 's', name: 'Selvi' } });
    const text = (id: string, lang: 'ta' | 'en') => receiptRows(store.document(id) as never, lang).map((r) => (r.kind === 'text' ? r.text : r.kind === 'pair' ? `${r.left.join(' ')} ${r.right}` : '')).join('\n');
    expect(text(saved.id, 'en')).toMatch(/Customer: Selvi\nKadan owed in all [\d,.]+/);
    expect(text(saved.id, 'ta')).toContain('செல்வி');
    const recipient = { name: 'Selvi', address: 'Karur', state: 'Tamil Nadu', stateCode: '33' };
    const back = { billId: saved.id, lines: [{ lineNo: 1, qtyMilli: 1_000 }], mode: 'kadan' as const, reason: 'Sour', restock: true, recipient };
    store.takeBack(back, DAY);
    expect(store.ownKadan().get('s')).toBe(0);
    // A bill that was on no account cannot be given back onto one.
    const cash = store.commit({ ...sale, payments: [{ mode: 'cash', amountPaise: grand }] });
    expect(() => store.takeBack({ ...back, billId: cash.id }, DAY)).toThrow(ReturnRefused);
    expect(store.faults()).toEqual([]);
    store.close();
  });

  it('gives a receipt for a payment, and a cash payment is in the drawer', () => {
    const store = open();
    store.openShift(10_000, null);
    const paid = store.receiveKadan({ customer: { ...selvi, owedPaise: 25_000 }, amountPaise: 50_000, mode: 'cash' }, DAY, new Date(), { by: { id: 'a', name: 'Anbu' } });
    store.receiveKadan({ customer: { ...selvi, owedPaise: -5_000 }, amountPaise: 30_000, mode: 'upi' }, DAY);
    expect(paid.number).toBe('RNR2/27/000001');
    const text = (id?: string) => receiptRows(store.document(id) as never, 'en').map((r) => (r.kind === 'text' ? r.text : r.kind === 'pair' ? `${r.left.join(' ')} ${r.right}` : '')).join('\n');
    for (const part of ['PAYMENT RECEIPT', 'Receipt no: RNR2/27/000001', 'Customer: Selvi', 'Received (Cash) Rs 500.00', 'Kadan owed in all 250.00']) expect(text(paid.id)).toContain(part);
    expect(text()).toContain('Advance with the shop 50.00');
    store.receiptPrinted(paid.id);
    expect(text(paid.id)).toContain('COPY');
    expect(store.closeShift(60_000, null, null)).toMatchObject({ report: { receivedPaise: 80_000, cashReceivedPaise: 50_000, reason: null } });
    expect(store.faults()).toEqual([]);
    store.close();
    const db = new DatabaseSync(path.join(dir, 'counter.db'));
    expect(() => db.exec('UPDATE kadan_receipt SET amount = 1')).toThrow(/final/);
    db.close();
  });

  it('opens a store made before there was kadan', () => {
    const before = open();
    before.commit(bill(seeded(2), 1));
    before.close();
    const db = new DatabaseSync(path.join(dir, 'counter.db'));
    db.exec('DROP TABLE kadan_print; DROP TABLE kadan_receipt; DROP TABLE kadan_own; ALTER TABLE bill DROP COLUMN customer');
    db.close();
    const store = open();
    expect([store.bill()?.customer, store.faults()]).toEqual([null, []]);
    store.close();
  });

  it('finds people by the start of a name in either writing, or by digits, and says who is over their limit', () => {
    const all = [{ name: 'Tamil Selvi', nameTa: 'தமிழ்ச்செல்வி', phone: '9876543210' }, { name: 'Selvi', nameTa: 'செல்வி', phone: null }, { name: 'Mani', nameTa: null, phone: '9000098765' }, { name: 'Anselm', nameTa: null, phone: null }];
    const names = (text: string) => findCustomers(all, text, 9).map((c) => c.name);
    expect([names('sel'), names('செ'), names('98765'), names('+91 98765 4'), names('zz'), findCustomers(all, '', 2).length]).toEqual([['Selvi', 'Tamil Selvi', 'Anselm'], ['Selvi', 'Tamil Selvi'], ['Tamil Selvi', 'Mani'], ['Tamil Selvi'], [], 2]);
    expect([overLimit(null, 1e9, 1), overLimit(100, 50, 50), overLimit(100, 50, 51), overLimit(0, 0, 1), overLimit(100, 500, -10)]).toEqual([false, false, true, true, false]);
  });
});
