import { describe, expect, it } from 'vitest';
import { CHALLAN_NO_MAX, onItsWay, planReceipt, transferDocNo, transferValue } from './transfer';

describe('a transfer between branches (AC-INV-010)', () => {
  it('carries a number of at most sixteen characters: T, the branch, the year, the sequence (CGST Rule 55)', () => {
    expect(transferDocNo('MUR', '2026-27', 1)).toBe('TMUR/27/000001');
    expect(transferDocNo('KK', '2026-27', 42)).toBe('TKK/27/000042');
    expect(transferDocNo('B02', '2027-28', 999999)).toBe('TB02/28/999999');
    // A seventh digit still fits; the limit is the Rule's, not the format's.
    expect(transferDocNo('MUR', '2026-27', 1234567)).toBe('TMUR/27/1234567');
    expect(transferDocNo('MUR', '2026-27', 1234567).length).toBeLessThanOrEqual(CHALLAN_NO_MAX);
    expect(() => transferDocNo('MUR', '2026-27', 123456789)).toThrow(/longer than 16/);
    expect(() => transferDocNo('MURU', '2026-27', 1)).toThrow(/prefix/);
    expect(() => transferDocNo('mur', '2026-27', 1)).toThrow(/prefix/);
    expect(() => transferDocNo('MUR', '2026', 1)).toThrow(/financial year/);
    expect(() => transferDocNo('MUR', '2026-27', 0)).toThrow(/starts at 1/);
    expect(() => transferDocNo('MUR', '2026-27', 1.5)).toThrow(/starts at 1/);
  });

  const sent = [
    { lineId: 'rice', qtySent: 10, decimals: 3 },
    { lineId: 'soap', qtySent: 12, decimals: 0 },
  ];

  it('is received line by line: what arrived, and what was short', () => {
    expect(planReceipt(sent, [{ lineId: 'rice', qtyReceived: 10 }, { lineId: 'soap', qtyReceived: 12 }])).toEqual({
      lines: [{ lineId: 'rice', received: 10, short: 0 }, { lineId: 'soap', received: 12, short: 0 }],
      errors: [],
      short: false,
    });
    expect(planReceipt(sent, [{ lineId: 'rice', qtyReceived: 9.5 }, { lineId: 'soap', qtyReceived: 0 }])).toEqual({
      lines: [{ lineId: 'rice', received: 9.5, short: 0.5 }, { lineId: 'soap', received: 0, short: 12 }],
      errors: [],
      short: true,
    });
    // No binary noise in what is short.
    expect(planReceipt([{ lineId: 'a', qtySent: 0.3, decimals: 3 }], [{ lineId: 'a', qtyReceived: 0.1 }]).lines).toEqual([{ lineId: 'a', received: 0.1, short: 0.2 }]);
  });

  it('assumes nothing: every line is answered once, with a quantity that could have arrived', () => {
    const faults = (answered: Array<{ lineId: string; qtyReceived: unknown }>) => planReceipt(sent, answered).errors.map((e) => `${e.lineId}:${e.fault}`);
    expect(faults([{ lineId: 'rice', qtyReceived: 10 }])).toEqual(['soap:missing']);
    expect(faults([])).toEqual(['rice:missing', 'soap:missing']);
    expect(faults([{ lineId: 'rice', qtyReceived: 10 }, { lineId: 'soap', qtyReceived: 12 }, { lineId: 'tea', qtyReceived: 1 }])).toEqual(['tea:unknown']);
    expect(faults([{ lineId: 'rice', qtyReceived: 10 }, { lineId: 'rice', qtyReceived: 9 }, { lineId: 'soap', qtyReceived: 12 }])).toEqual(['rice:twice']);
    // More than was sent cannot arrive; the difference is put right at the source by an entry of its own.
    expect(faults([{ lineId: 'rice', qtyReceived: 10.001 }, { lineId: 'soap', qtyReceived: 12 }])).toEqual(['rice:more']);
    expect(faults([{ lineId: 'rice', qtyReceived: -1 }, { lineId: 'soap', qtyReceived: 12 }])).toEqual(['rice:number']);
    expect(faults([{ lineId: 'rice', qtyReceived: '10' }, { lineId: 'soap', qtyReceived: null }])).toEqual(['rice:number', 'soap:number']);
    expect(faults([{ lineId: 'rice', qtyReceived: 9.5555 }, { lineId: 'soap', qtyReceived: 11.5 }])).toEqual(['rice:decimals', 'soap:decimals']);
    // A receipt with a fault plans nothing for that line.
    expect(planReceipt(sent, [{ lineId: 'rice', qtyReceived: 11 }, { lineId: 'soap', qtyReceived: 12 }]).lines).toEqual([{ lineId: 'soap', received: 12, short: 0 }]);
  });

  it('is on its way from the moment it is sent until it is received or cancelled', () => {
    expect(onItsWay('in_transit', 10)).toBe(10);
    expect(onItsWay('received', 10)).toBe(0);
    expect(onItsWay('cancelled', 10)).toBe(0);
  });

  it('is worth what its items cost; an item without a cost price is counted apart, in no sum', () => {
    expect(transferValue([{ qty: 10, costPrice: 52.5 }, { qty: 12, costPrice: 20 }])).toEqual({ value: 765, unvalued: 0 });
    expect(transferValue([{ qty: 10, costPrice: 52.5 }, { qty: 3, costPrice: null }])).toEqual({ value: 525, unvalued: 1 });
    expect(transferValue([{ qty: 0.333, costPrice: 99.99 }])).toEqual({ value: 33.3, unvalued: 0 });
    expect(transferValue([])).toEqual({ value: 0, unvalued: 0 });
  });
});
