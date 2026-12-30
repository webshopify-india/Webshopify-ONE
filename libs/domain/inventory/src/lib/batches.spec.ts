import { describe, expect, it } from 'vitest';
import { addDays, daysUntil, expiryState, fefoOrder, isCalendarDay, planFefo, todayInIndia, withoutBatch, type BatchOnHand } from './batches';

const batch = (batchId: string, expiryDate: string | null, onHand: number, createdAt = '2027-01-01T00:00:00Z'): BatchOnHand => ({ batchId, expiryDate, onHand, createdAt });

describe('expiry of a batch', () => {
  it('counts whole days: 0 on the expiry date, negative once it has passed, across months and leap days', () => {
    expect(daysUntil('2027-03-10', '2027-03-10')).toBe(0);
    expect(daysUntil('2027-03-11', '2027-03-10')).toBe(1);
    expect(daysUntil('2027-03-09', '2027-03-10')).toBe(-1);
    expect(daysUntil('2027-03-01', '2027-02-28')).toBe(1);
    expect(daysUntil('2028-03-01', '2028-02-28')).toBe(2); // 2028 is a leap year
    expect(daysUntil('2028-01-01', '2027-01-01')).toBe(365);
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
  });

  it('may be sold on its expiry date and is expired from the next day', () => {
    expect(expiryState('2027-03-10', '2027-03-10', 30)).toEqual({ state: 'expiring', daysLeft: 0 });
    expect(expiryState('2027-03-10', '2027-03-11', 30)).toEqual({ state: 'expired', daysLeft: -1 });
  });

  it('is "expiring" within the shop’s number of days, "fresh" beyond it, and has no state without a date', () => {
    expect(expiryState('2027-04-09', '2027-03-10', 30)).toEqual({ state: 'expiring', daysLeft: 30 });
    expect(expiryState('2027-04-10', '2027-03-10', 30)).toEqual({ state: 'fresh', daysLeft: 31 });
    expect(expiryState('2027-04-10', '2027-03-10', 60)).toEqual({ state: 'expiring', daysLeft: 31 });
    expect(expiryState(null, '2027-03-10', 30)).toEqual({ state: 'no_date', daysLeft: null });
  });

  it('takes today from India’s calendar, not the server’s', () => {
    expect(todayInIndia(new Date('2027-03-10T18:29:59Z'))).toBe('2027-03-10'); // 23:59 in India
    expect(todayInIndia(new Date('2027-03-10T18:30:00Z'))).toBe('2027-03-11'); // midnight in India, still the 10th in UTC
    expect(todayInIndia()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('accepts only real calendar days', () => {
    expect(isCalendarDay('2027-02-28')).toBe(true);
    expect(isCalendarDay('2028-02-29')).toBe(true);
    expect(isCalendarDay('2027-02-29')).toBe(false);
    expect(isCalendarDay('2027-13-01')).toBe(false);
    expect(isCalendarDay('27-01-01')).toBe(false);
    expect(isCalendarDay('2027-1-1')).toBe(false);
    expect(isCalendarDay(20270101)).toBe(false);
    expect(isCalendarDay(null)).toBe(false);
  });
});

describe('first-expiring first (AC-INV-004)', () => {
  it('orders batches by expiry date, then batches without a date by arrival, and never by chance', () => {
    const order = fefoOrder([
      batch('d', null, 5, '2027-01-03T00:00:00Z'),
      batch('b', '2027-06-30', 5),
      batch('c', null, 5, '2027-01-02T00:00:00Z'),
      batch('a', '2027-03-31', 5),
      batch('f', '2027-06-30', 5, '2026-12-01T00:00:00Z'), // same date as b, arrived earlier
      batch('e', '2027-06-30', 5), // same date and arrival as b: the id decides
    ]).map((b) => b.batchId);
    expect(order).toEqual(['a', 'f', 'b', 'e', 'c', 'd']);
  });

  it('takes from the earliest expiry first and spills into the next batch', () => {
    const plan = planFefo({ batches: [batch('late', '2027-09-30', 10), batch('early', '2027-04-15', 4)], withoutBatch: 0, qty: 6, today: '2027-03-10' });
    expect(plan).toEqual({ take: [{ batchId: 'early', qty: 4 }, { batchId: 'late', qty: 2 }], fromWithoutBatch: 0, short: 0, expired: [] });
  });

  it('never suggests an expired batch, and reports it with what it still shows', () => {
    const plan = planFefo({ batches: [batch('gone', '2027-03-09', 7), batch('today', '2027-03-10', 2), batch('next', '2027-05-01', 10)], withoutBatch: 0, qty: 5, today: '2027-03-10' });
    expect(plan.take).toEqual([{ batchId: 'today', qty: 2 }, { batchId: 'next', qty: 3 }]);
    expect(plan.expired).toEqual([{ batchId: 'gone', onHand: 7 }]);
    expect(plan.short).toBe(0);
  });

  it('reports every expired batch even when the first good batch covers the quantity', () => {
    const plan = planFefo({ batches: [batch('good', '2027-05-01', 10), batch('old-1', '2027-01-31', 1), batch('old-2', '2027-02-28', 2)], withoutBatch: 0, qty: 1, today: '2027-03-10' });
    expect(plan.take).toEqual([{ batchId: 'good', qty: 1 }]);
    expect(plan.expired.map((e) => e.batchId)).toEqual(['old-1', 'old-2']);
  });

  it('goes on to stock without a batch, and says what nothing covers', () => {
    const plan = planFefo({ batches: [batch('a', '2027-05-01', 3)], withoutBatch: 4, qty: 10, today: '2027-03-10' });
    expect(plan).toEqual({ take: [{ batchId: 'a', qty: 3 }], fromWithoutBatch: 4, short: 3, expired: [] });
  });

  it('is short by what only expired stock could cover', () => {
    const plan = planFefo({ batches: [batch('gone', '2027-03-01', 20)], withoutBatch: 0, qty: 5, today: '2027-03-10' });
    expect(plan).toEqual({ take: [], fromWithoutBatch: 0, short: 5, expired: [{ batchId: 'gone', onHand: 20 }] });
  });

  it('gives nothing from a batch whose figure is zero or below, nor from a negative figure without a batch', () => {
    const plan = planFefo({ batches: [batch('minus', '2027-04-01', -3), batch('zero', '2027-04-02', 0), batch('ok', '2027-04-03', 2)], withoutBatch: -5, qty: 3, today: '2027-03-10' });
    expect(plan).toEqual({ take: [{ batchId: 'ok', qty: 2 }], fromWithoutBatch: 0, short: 1, expired: [] });
  });

  it('keeps three decimals for goods sold by weight', () => {
    const plan = planFefo({ batches: [batch('a', '2027-05-01', 0.35), batch('b', '2027-06-01', 1.2)], withoutBatch: 0.1, qty: 1.7, today: '2027-03-10' });
    expect(plan).toEqual({ take: [{ batchId: 'a', qty: 0.35 }, { batchId: 'b', qty: 1.2 }], fromWithoutBatch: 0.1, short: 0.05, expired: [] });
  });

  it('refuses a quantity that is not more than zero', () => {
    expect(() => planFefo({ batches: [], withoutBatch: 0, qty: 0, today: '2027-03-10' })).toThrow(RangeError);
    expect(() => planFefo({ batches: [], withoutBatch: 0, qty: Number.NaN, today: '2027-03-10' })).toThrow(RangeError);
  });

  it('always accounts for the whole quantity: what is taken, what comes without a batch and what is short add up', () => {
    let seed = 20270310;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let round = 0; round < 500; round++) {
      const batches = Array.from({ length: Math.floor(random() * 6) }, (_, i) =>
        batch(`b${i}`, random() < 0.2 ? null : addDays('2027-03-10', Math.floor(random() * 120) - 30), Math.round((random() * 40 - 8) * 1000) / 1000, `2027-01-0${1 + Math.floor(random() * 9)}T00:00:00Z`),
      );
      const loose = Math.round((random() * 20 - 5) * 1000) / 1000;
      const qty = Math.round((random() * 60 + 0.001) * 1000) / 1000;
      const plan = planFefo({ batches, withoutBatch: loose, qty, today: '2027-03-10' });
      const taken = plan.take.reduce((sum, t) => sum + t.qty, 0);
      expect(Math.abs(taken + plan.fromWithoutBatch + plan.short - qty)).toBeLessThan(1e-9 * 1000);
      for (const t of plan.take) {
        const from = batches.find((b) => b.batchId === t.batchId) as BatchOnHand;
        expect(t.qty).toBeGreaterThan(0);
        expect(t.qty).toBeLessThanOrEqual(from.onHand);
        expect(!from.expiryDate || from.expiryDate >= '2027-03-10').toBe(true);
      }
      expect(plan.fromWithoutBatch).toBeLessThanOrEqual(Math.max(loose, 0));
      expect(plan.short).toBeGreaterThanOrEqual(0);
      // Nothing is left short while a good batch or stock without a batch still has something to give.
      if (plan.short > 0) {
        const used = new Map(plan.take.map((t) => [t.batchId, t.qty]));
        for (const b of batches) if (b.onHand > 0 && (!b.expiryDate || b.expiryDate >= '2027-03-10')) expect(used.get(b.batchId)).toBe(b.onHand);
        expect(plan.fromWithoutBatch).toBe(Math.max(loose, 0));
      }
    }
  });
});

describe('stock without a batch', () => {
  it('is what the item holds beyond its batches, above or below zero', () => {
    expect(withoutBatch(25, [10, 15])).toBe(0);
    expect(withoutBatch(25, [10])).toBe(15);
    expect(withoutBatch(25, [])).toBe(25);
    expect(withoutBatch(5, [4, 4])).toBe(-3);
    expect(withoutBatch(1.3, [0.1, 0.2])).toBe(1);
  });
});
