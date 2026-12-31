import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { COUNTER, TEST_SHOP, bill, lineOf, product, seeded } from '../testing/shop';
import { billTotals, discounted, type BillLineInput, type Off } from './bill';
import { creditOf, lastCreditDay, type CreditTotals, type ReturnedLine } from './credit';
import { receiptRows } from './receipt';
import { CounterStore, ReturnRefused, type NewReturn } from './store';
import { ReferenceCloud } from './sync';

const room = path.resolve(__dirname, '../../../../../tmp');
let dir: string;
beforeEach(() => {
  mkdirSync(room, { recursive: true });
  dir = mkdtempSync(path.join(room, 'pos-credit-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const open = (terminal = COUNTER) => new CounterStore(path.join(dir, 'counter.db'), terminal);
const DAY = '2026-12-31';
/** So much of one item for ₹100 each, without tax. */
const plain = (qtyMilli: number) => ({ type: 'B' as const, billDate: DAY, lines: [{ ...lineOf(product(1), qtyMilli), pricePaise: 10_000, mrpPaise: null, discountPaise: 0, ratePercent: 0, cessPercent: 0 }], payments: [{ mode: 'cash' as const, amountPaise: qtyMilli * 10 }] });
const selvi = { name: 'Selvi', address: '4, Car Street, Karur', state: 'Tamil Nadu', stateCode: '33' };
const back = (billId: string, lines: ReturnedLine[], over: Partial<NewReturn> = {}): NewReturn => ({ billId, lines, mode: 'cash', reason: 'Wrong size', restock: true, recipient: selvi, ...over });

describe('what is given back', () => {
  it('is the bill to the paisa, in whatever pieces it comes back; two thousand bills', () => {
    const random = seeded(57);
    const n = (most: number) => Math.floor(random() * most);
    for (let i = 0; i < 2_000; i++) {
      const plain: BillLineInput[] = bill(random, 1 + n(4)).lines.map((l) => ({ ...l, cessPercent: random() < 0.2 ? 12 : 0 }));
      const offs = plain.map((): Off | null => (random() < 0.3 ? { percent: 1 + n(3_000) } : null));
      const sold = billTotals(discounted(plain, offs, random() < 0.3 ? { percent: 1 + n(1_000) } : null), random() < 0.7, i % 3 === 0);
      const before: ReturnedLine[] = [];
      const sums = { taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, cessPaise: 0, roundOffPaise: 0, grandPaise: 0 };
      for (let guard = 0; guard < 200; guard++) {
        const left = sold.lines.map((l, k) => ({ lineNo: k + 1, qtyMilli: l.qtyMilli - before.filter((b) => b.lineNo === k + 1).reduce((m, b) => m + b.qtyMilli, 0) })).filter((l) => l.qtyMilli > 0);
        if (left.length === 0) break;
        // Some lines, a part of each; at last all that is left.
        const wanted = guard > 4 ? left : left.filter(() => random() < 0.7).map((l) => ({ ...l, qtyMilli: l.qtyMilli <= 1_000 && random() < 0.5 ? l.qtyMilli : 1 + n(l.qtyMilli) }));
        const c = creditOf(sold, before, wanted);
        if (typeof c === 'string') {
          expect(c).toBe('NOTHING');
          continue;
        }
        for (const l of c.lines) expect([l.taxablePaise, l.cgstPaise, l.sgstPaise, l.igstPaise, l.cessPaise].every((p) => p >= 0) && l.cgstPaise === l.sgstPaise && l.taxablePaise + l.cgstPaise + l.sgstPaise + l.igstPaise + l.cessPaise === l.totalPaise).toBe(true);
        expect(c.taxablePaise + c.cgstPaise + c.sgstPaise + c.igstPaise + c.cessPaise + c.roundOffPaise).toBe(c.grandPaise);
        expect(Math.abs(c.roundOffPaise)).toBeLessThanOrEqual(100);
        for (const k of Object.keys(sums) as Array<keyof typeof sums>) sums[k] += c[k];
        before.push(...wanted);
        // Never more than was paid, not in between either.
        expect(sums.grandPaise).toBeLessThanOrEqual(sold.grandPaise);
      }
      const all = before.length > 0 && sold.lines.every((l, k) => before.filter((b) => b.lineNo === k + 1).reduce((m, b) => m + b.qtyMilli, 0) === l.qtyMilli);
      if (all) expect(sums).toEqual({ taxablePaise: sold.taxablePaise, cgstPaise: sold.cgstPaise, sgstPaise: sold.sgstPaise, igstPaise: sold.igstPaise, cessPaise: sold.cessPaise, roundOffPaise: sold.roundOffPaise, grandPaise: sold.grandPaise });
    }
  });

  it('is refused for more than was sold, for no line of the bill, and for nothing', () => {
    const sold = billTotals([lineOf(product(2), 2_000), lineOf(product(3), 1_000)], true);
    for (const wanted of [[{ lineNo: 1, qtyMilli: 2_001 }], [{ lineNo: 3, qtyMilli: 1 }], [{ lineNo: 0, qtyMilli: 1 }], [{ lineNo: 1, qtyMilli: 0 }], [{ lineNo: 1, qtyMilli: -1 }], [{ lineNo: 1, qtyMilli: 1.5 }], [{ lineNo: 1, qtyMilli: 1_000 }, { lineNo: 1, qtyMilli: 1_000 }]]) expect(creditOf(sold, [], wanted), JSON.stringify(wanted)).toBe('QTY');
    expect(creditOf(sold, [{ lineNo: 1, qtyMilli: 1_000 }], [{ lineNo: 1, qtyMilli: 1_001 }])).toBe('QTY');
    expect(creditOf(sold, [], [])).toBe('NOTHING');
    expect((creditOf(sold, [], [{ lineNo: 2, qtyMilli: 1_000 }]) as CreditTotals).lines).toHaveLength(1);
  });

  it('lowers the tax until 30 November after the financial year of the bill', () => {
    expect(['2026-04-01', '2027-03-31', '2027-04-01', '2026-12-31'].map(lastCreditDay)).toEqual(['2027-11-30', '2027-11-30', '2028-11-30', '2027-11-30']);
  });
});

describe('goods that come back to a counter', () => {
  it('get a credit note of its own series; the bill stays, and nothing comes back twice, also after a restart', () => {
    let store = open();
    const saved = store.commit({ ...bill(seeded(1), 1), lines: [lineOf(product(3), 2_000)], payments: [{ mode: 'cash', amountPaise: billTotals([lineOf(product(3), 2_000)], true).grandPaise }] });
    const kept = JSON.stringify(store.bill(saved.id));
    const first = store.takeBack(back(saved.id, [{ lineNo: 1, qtyMilli: 1_000 }]), DAY);
    expect(first).toMatchObject({ number: 'CNR2/27/000001', type: 'C', against: { number: saved.number, billDate: saved.billDate } });
    store.close();
    store = open();
    expect(() => store.takeBack(back(saved.id, [{ lineNo: 1, qtyMilli: 1_001 }]), DAY)).toThrow(ReturnRefused);
    const second = store.takeBack(back(saved.id, [{ lineNo: 1, qtyMilli: 1_000 }]), DAY);
    // The refused one used no number.
    expect(second.number).toBe('CNR2/27/000002');
    expect(first.grandPaise + second.grandPaise).toBe(saved.grandPaise);
    expect(() => store.takeBack(back(saved.id, [{ lineNo: 1, qtyMilli: 1 }]), DAY)).toThrow('QTY');
    expect([JSON.stringify(store.bill(saved.id)), store.faults(), store.document()?.number]).toEqual([kept, [], second.number]);
    expect(store.waiting().map((e) => e.type)).toEqual(['BillCreated', 'CreditNoteCreated', 'CreditNoteCreated']);
    const cloud = new ReferenceCloud();
    expect(cloud.receive(store.waiting()).map((a) => a.status)).toEqual(['applied', 'applied', 'applied']);
    store.close();
    const db = new DatabaseSync(path.join(dir, 'counter.db'));
    for (const text of ['UPDATE credit_note SET grand = 1', 'DELETE FROM credit_line']) expect(() => db.exec(text), text).toThrow(/final/);
    db.close();
  });

  it('need a reason, and at a registered shop the buyer; and come too late for the tax after November', () => {
    const store = open();
    const saved = store.commit({ ...bill(seeded(1), 1), lines: [lineOf(product(3), 1_000)], payments: [{ mode: 'cash', amountPaise: billTotals([lineOf(product(3), 1_000)], true).grandPaise }] });
    const lines = [{ lineNo: 1, qtyMilli: 1_000 }];
    const problem = (r: NewReturn, day = DAY) => { try { return store.takeBack(r, day).number; } catch (e) { return (e as ReturnRefused).problem; } };
    expect([problem(back('nobody', lines)), problem(back(saved.id, lines, { reason: ' 12 ' })), problem(back(saved.id, lines, { recipient: null })), problem(back(saved.id, lines), '2027-12-01')]).toEqual(['BILL_GONE', 'REASON', 'RECIPIENT', 'TOO_LATE']);
    expect(problem(back(saved.id, lines), '2027-11-30')).toBe('CNR2/28/000001');
    store.close();
    rmSync(path.join(dir, 'counter.db'));
    const small = open({ ...COUNTER, shop: { ...TEST_SHOP, taxMode: 'unregistered', gstin: null } });
    const free = [{ ...lineOf(product(3), 1_000), ratePercent: 0 }];
    const memo = small.commit({ type: 'S', billDate: DAY, lines: free, payments: [{ mode: 'cash', amountPaise: billTotals(free, true).grandPaise }] });
    expect(small.takeBack(back(memo.id, lines, { recipient: null }), DAY).number).toBe('CNR2/27/000001');
    small.close();
  });

  it('take cash out of the drawer of the shift in which they came back', () => {
    const store = open();
    const saved = store.commit({ ...bill(seeded(4), 1), lines: [lineOf(product(3), 3_000)], payments: [{ mode: 'cash', amountPaise: billTotals([lineOf(product(3), 3_000)], true).grandPaise }] });
    store.openShift(5_000_00, null);
    const cash = store.takeBack(back(saved.id, [{ lineNo: 1, qtyMilli: 1_000 }]), DAY);
    const upi = store.takeBack(back(saved.id, [{ lineNo: 1, qtyMilli: 1_000 }], { mode: 'upi' }), DAY);
    expect(store.closeShift(5_000_00 - cash.grandPaise, null, null)).toMatchObject({ report: { returns: 2, returnsPaise: cash.grandPaise + upi.grandPaise, cashReturnsPaise: cash.grandPaise, reason: null } });
    expect(store.faults()).toEqual([]);
    store.close();
  });

  it('print what rule 53(1A) asks for', () => {
    const store = open();
    const lines = [{ ...lineOf(product(2), 2_000), pricePaise: 11_800, mrpPaise: null, ratePercent: 18 }];
    const saved = store.commit({ type: 'I', billDate: DAY, lines, payments: [{ mode: 'cash', amountPaise: 23_600 }] });
    const note = store.takeBack(back(saved.id, [{ lineNo: 1, qtyMilli: 1_000 }]), DAY);
    const text = (id: string) => receiptRows(store.document(id) as never, 'en').map((r) => (r.kind === 'text' ? r.text : r.kind === 'pair' ? `${r.left.join(' ')} ${r.right}` : r.kind === 'table' ? r.rows.flat().join(' ') : '')).join('\n');
    const said = text(note.id);
    for (const part of ['GSTIN: 33AAAAA0000A1Z0', 'CREDIT NOTE', 'Credit note no: CNR2/27/000001', 'Date: 31-12-2026', `For bill: ${saved.number} of 31-12-2026`, 'Selvi', '4, Car Street, Karur', 'State: Tamil Nadu (33)', '18% 100.00 9.00 9.00', 'Taxable value 100.00', 'Given back: Cash 118.00', 'Reason: Wrong size', 'signature']) expect(said).toContain(part);
    expect(said).not.toMatch(/ORIGINAL|Thank you|Reverse/);
    store.receiptPrinted(note.id);
    expect(text(note.id)).toContain('COPY');
    expect(store.credit(note.id)?.printed).toBe(1);
    store.close();
  });

  it('from another State give back IGST, and the bill is whole again when the store is opened anew', () => {
    let store = open();
    const lines = [{ ...lineOf(product(2), 3_000), pricePaise: 11_800, mrpPaise: null, ratePercent: 18 }];
    const [kerala, recipient] = [{ state: 'Kerala', stateCode: '32' }, { name: 'Kochi Traders', address: 'Kochi', state: 'Kerala', stateCode: '32', gstin: '32AAAFA1234A1ZN' }];
    const saved = store.commit({ type: 'I', billDate: DAY, lines, payments: [{ mode: 'cash', amountPaise: 35_400 }], recipient, place: kerala });
    expect(saved).toMatchObject({ taxablePaise: 30_000, cgstPaise: 0, igstPaise: 5_400, place: kerala });
    store.close();
    store = open();
    expect(store.bill(saved.id)).toMatchObject({ igstPaise: 5_400, cgstPaise: 0, place: kerala, recipient, lines: [{ igstPaise: 5_400, cgstPaise: 0, sgstPaise: 0 }] });
    expect(store.waiting()[0].body).toMatchObject({ igstPaise: 5_400, place: kerala });
    expect(store.takeBack(back(saved.id, [{ lineNo: 1, qtyMilli: 1_000 }], { recipient }), DAY)).toMatchObject({ taxablePaise: 10_000, igstPaise: 1_800, cgstPaise: 0, grandPaise: 11_800, place: kerala });
    expect(store.faults()).toEqual([]);
    store.close();
  });

  it('of a bill of another counter are taken with the bill as the cloud gave it, and never more than is left of it', () => {
    const other = new CounterStore(path.join(dir, 'other.db'), { ...COUNTER, counter: 'K2' });
    const here = open();
    const made = other.commit(plain(3_000));
    const kept = other.bill(made.id);
    expect(() => here.takeBack(back(made.id, [{ lineNo: 1, qtyMilli: 1_000 }]), DAY)).toThrow('BILL_GONE');
    const note = here.takeBack(back(made.id, [{ lineNo: 1, qtyMilli: 1_000 }]), DAY, new Date(), {}, kept);
    expect(note).toMatchObject({ against: { id: made.id, number: made.number } });
    expect([here.credit(note.id)?.number, here.document()?.number, here.returned(made.id)]).toEqual([note.number, note.number, [{ lineNo: 1, qtyMilli: 1_000 }]]);
    // The cloud tells the first counter, more than once; it tells this one of its own note, too.
    const told = [{ noteId: note.id, billId: made.id, lines: [{ lineNo: 1, qtyMilli: 1_000 }] }];
    for (const store of [other, other, here]) store.heardOfReturns(told);
    expect([other.returned(made.id), here.returned(made.id)]).toEqual([[{ lineNo: 1, qtyMilli: 1_000 }], [{ lineNo: 1, qtyMilli: 1_000 }]]);
    expect(() => other.takeBack(back(made.id, [{ lineNo: 1, qtyMilli: 2_001 }]), DAY)).toThrow('QTY');
    const rest = other.takeBack(back(made.id, [{ lineNo: 1, qtyMilli: 2_000 }]), DAY);
    expect(note.grandPaise + rest.grandPaise).toBe(made.grandPaise);
    expect([other.faults(), here.faults()]).toEqual([[], []]);
    other.close();
    here.close();
  });

  it('stay whole and guarded when a store of before is opened, and may then be of other counters', () => {
    const file = path.join(dir, 'counter.db');
    let store = open();
    const made = store.commit(plain(2_000));
    const note = store.takeBack(back(made.id, [{ lineNo: 1, qtyMilli: 1_000 }]), DAY);
    store.receiptPrinted(note.id);
    store.close();
    // As the table was: tied to a bill of the same store.
    const db = new DatabaseSync(file);
    db.exec('PRAGMA foreign_keys = OFF; BEGIN;');
    const { sql } = db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'credit_note'").get() as { sql: string };
    db.exec(sql.replace('credit_note', 'was').replace('bill_id TEXT NOT NULL', 'bill_id TEXT NOT NULL REFERENCES bill (id)'));
    db.exec('INSERT INTO was SELECT * FROM credit_note; DROP TABLE credit_note; ALTER TABLE was RENAME TO credit_note; COMMIT;');
    expect(db.prepare('PRAGMA foreign_key_list(credit_note)').all()).toHaveLength(2);
    db.close();
    for (let i = 0; i < 2; i++) {
      store = open();
      expect(store.credit(note.id)).toMatchObject({ number: note.number, printed: 1 });
      expect([store.returned(made.id), store.faults(), store.waiting().length]).toEqual([[{ lineNo: 1, qtyMilli: 1_000 }], [], 2]);
      store.close();
    }
    const now = new DatabaseSync(file);
    now.exec('PRAGMA foreign_keys = ON');
    expect(now.prepare('PRAGMA foreign_key_list(credit_note)').all()).toHaveLength(1);
    expect(now.prepare('PRAGMA foreign_key_list(credit_line)').all()).toMatchObject([{ table: 'credit_note' }]);
    expect(() => now.exec('DELETE FROM credit_note')).toThrow('final');
    expect(() => now.exec("UPDATE credit_note SET grand = 1")).toThrow('final');
    now.close();
    store = open();
    expect(store.takeBack(back(made.id, [{ lineNo: 1, qtyMilli: 1_000 }]), DAY).number).toMatch(/000002$/);
    store.close();
  });

  it('are found by the number of their bill', () => {
    const store = open();
    const random = seeded(9);
    for (let i = 0; i < 12; i++) store.commit(bill(random, 1));
    expect(store.findBills('').map((b) => b.number.slice(-2))).toEqual(['12', '11', '10', '09', '08', '07', '06', '05']);
    expect(store.findBills('inr2/27/000003').map((b) => b.number)).toEqual(['INR2/27/000003']);
    expect([store.findBills('000012').length, store.findBills("%'").length, store.findBills('999').length]).toEqual([1, 0, 0]);
    store.close();
  });
});
