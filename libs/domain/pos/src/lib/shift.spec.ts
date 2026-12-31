import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { COUNTER, bill, seeded } from '../testing/shop';
import { billTotals, type Payment } from './bill';
import { cashOf, expectedPaise } from './shift';
import { CounterStore } from './store';
import { ReferenceCloud, push } from './sync';

const room = path.resolve(__dirname, '../../../../../tmp');
let dir: string;
beforeEach(() => {
  mkdirSync(room, { recursive: true });
  dir = mkdtempSync(path.join(room, 'pos-shift-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const open = () => new CounterStore(path.join(dir, 'counter.db'), COUNTER);
const [anbu, bala] = [{ id: 'a', name: 'Anbu' }, { id: 'b', name: 'Bala' }];

describe('a shift', () => {
  it('expects what was there, what bills brought in cash, and what was put in or taken out; a hundred of them', () => {
    const store = open();
    const random = seeded(56);
    const n = (most: number) => Math.floor(random() * most);
    for (let i = 0; i < 100; i++) {
      // A bill between two shifts belongs to neither.
      store.commit(bill(random, 1));
      const opening = n(500_000);
      store.openShift(opening, anbu);
      let [cash, all] = [0, 0];
      for (let j = n(6); j > 0; j--) {
        const next = bill(random, 1 + n(4));
        const grand = billTotals(next.lines, COUNTER.roundToRupee).grandPaise;
        // Part cash with change given back, part UPI: only the bill's part of the cash stays in the drawer.
        const part = grand > 200 ? 100 + n(grand - 200) : grand;
        const payments: Payment[] = [{ mode: 'cash', amountPaise: part, tenderedPaise: part + n(10_000) }, ...(grand > part ? [{ mode: 'upi' as const, amountPaise: grand - part, unverified: true }] : [])];
        store.commit({ ...next, payments });
        [cash, all] = [cash + part, all + grand];
      }
      let moved = 0;
      for (let j = n(4); j > 0; j--) {
        const amount = (1 + n(50_000)) * (random() < 0.5 ? -1 : 1);
        expect(store.moveCash(amount, 'Milk', bala)).toBe(true);
        moved += amount;
      }
      const right = opening + cash + moved;
      expect(store.closeShift(right + 1, null, bala)).toEqual({ expectedPaise: right });
      const closed = store.closeShift(right, null, bala);
      if (!closed || !('report' in closed)) throw new Error('not closed');
      expect(closed.report).toMatchObject({ openingPaise: opening, salesPaise: all, expectedPaise: right, countedPaise: right, firstCountPaise: right + 1, reason: null, openedBy: anbu, closedBy: bala });
      expect([cashOf(closed.report.byMode), expectedPaise(closed.report)]).toEqual([cash, right]);
    }
    expect(store.faults()).toEqual([]);
    store.close();
  });

  it('is one at a time, survives a restart, and a difference needs a reason', () => {
    let store = open();
    expect([store.shift(), store.moveCash(100, 'x', null), store.closeShift(0, null, null)]).toEqual([null, false, null]);
    store.openShift(50_000, null);
    expect(() => store.openShift(1, null)).toThrow();
    store.moveCash(-20_000, 'Milk', null);
    store.close();
    store = open();
    expect(store.shift()).toMatchObject({ openingPaise: 50_000, moves: [{ amountPaise: -20_000, reason: 'Milk' }] });
    expect(store.closeShift(29_000, null, null)).toEqual({ expectedPaise: 30_000 });
    expect(store.shift()).not.toBeNull();
    expect(store.closeShift(29_500, 'Change given wrongly', null)).toMatchObject({ report: { firstCountPaise: 29_000, countedPaise: 29_500, expectedPaise: 30_000, reason: 'Change given wrongly' } });
    expect([store.shift(), store.lastShift()?.countedPaise, store.faults()]).toEqual([null, 29_500, []]);
    store.openShift(29_500, null);
    store.close();
    // What is closed or moved stays as it was written.
    const db = new DatabaseSync(path.join(dir, 'counter.db'));
    for (const text of ["UPDATE shift SET report = '{}' WHERE report IS NOT NULL", 'DELETE FROM shift', 'UPDATE cash_move SET amount = 1', 'DELETE FROM cash_move']) expect(() => db.exec(text), text).toThrow(/final|stays/);
    db.close();
  });

  it('goes to the cloud after its bills, once, and again when the cloud has lost it', async () => {
    const store = open();
    const cloud = new ReferenceCloud();
    store.openShift(0, anbu);
    const saved = store.commit(bill(seeded(1), 2));
    store.closeShift(0, 'All of it is in the bank', anbu);
    expect(store.waiting().map((e) => e.type)).toEqual(['BillCreated', 'ShiftClosed']);
    expect(cloud.receive(store.waiting()).map((a) => a.status)).toEqual(['applied', 'applied']);
    await push(store, async (events) => cloud.receive(events));
    expect([...cloud.shifts.keys()]).toEqual([cloud.bills.get(saved.id)?.shiftId]);
    expect(store.lastDone()).toBe([...cloud.shifts.keys()][0]);
    store.sendAgain();
    expect(store.counts().waiting).toBe(2);
    store.close();
  });

  it('opens a store made before there were shifts', () => {
    open().close();
    const db = new DatabaseSync(path.join(dir, 'counter.db'));
    db.exec('DROP INDEX bill_shift; DROP TABLE cash_move; DROP TABLE shift; ALTER TABLE bill DROP COLUMN shift_id');
    db.close();
    const store = open();
    store.commit(bill(seeded(2), 1));
    store.openShift(100, null);
    store.commit(bill(seeded(3), 1));
    expect(store.closeShift(0, 'x', null)).toMatchObject({ report: { bills: 1 } });
    expect(store.faults()).toEqual([]);
    store.close();
  });
});
