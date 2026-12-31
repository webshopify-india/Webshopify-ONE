import type { DayBookEntry } from '@webshopify-one/contracts';
import { describe, expect, it } from 'vitest';
import { byCategory, byMode } from './day-book';

const entry = (over: Partial<DayBookEntry>): DayBookEntry => ({ date: '2026-12-31', kind: 'sale', mode: 'cash', amount: 0, count: null, counter: null, who: null, note: null, category: null, id: null, fromDrawer: false, cancelled: null, ...over });

describe('the sums of the day book', () => {
  it('keeps what came in apart from what went out, by the way it was paid, without a paisa lost and without cancelled entries', () => {
    const entries = [entry({ amount: 0.1 }), entry({ amount: 0.2 }), entry({ kind: 'return', amount: -0.3 }), entry({ mode: 'upi', amount: 99.99 }), entry({ kind: 'expense', category: 'tea', amount: -40, cancelled: 'Twice' })];
    expect(byMode(entries)).toEqual([{ mode: 'cash', in: 0.3, out: 0.3 }, { mode: 'upi', in: 99.99, out: 0 }]);
  });

  it('adds expenses up by what they were for, the most first', () => {
    const spent = (category: DayBookEntry['category'], amount: number, cancelled: string | null = null) => entry({ kind: 'expense', category, amount: -amount, cancelled });
    expect(byCategory([spent('tea', 20.1), spent('rent', 5000), spent('tea', 20.2), spent('wages', 900, 'Twice'), entry({ kind: 'supplier', amount: -700 })])).toEqual([{ category: 'rent', amount: 5000 }, { category: 'tea', amount: 40.3 }]);
  });
});
