import { describe, expect, it } from 'vitest';
import { hsnDigitsForTurnover, isValidHsn, rateOn, roundMoney, splitGst, taxableFromInclusive, toPaise, type TaxRateRow } from './tax';

/** The seeded schedule shape (RC-032: 5, 18, 40 from 2025-09-22; 12 and 28 closed the day before). */
const schedule: TaxRateRow[] = [
  { taxClassCode: 'GST5', ratePercent: 5, cessPercent: 0, effectiveFrom: '2017-07-01', effectiveTo: null },
  { taxClassCode: 'GST12', ratePercent: 12, cessPercent: 0, effectiveFrom: '2017-07-01', effectiveTo: '2025-09-21' },
  { taxClassCode: 'GST18', ratePercent: 18, cessPercent: 0, effectiveFrom: '2017-07-01', effectiveTo: null },
  { taxClassCode: 'GST40', ratePercent: 40, cessPercent: 0, effectiveFrom: '2025-09-22', effectiveTo: null },
];

describe('rateOn', () => {
  it('finds the row in force on a date and none outside its window', () => {
    expect(rateOn(schedule, 'GST40', '2025-09-22')?.ratePercent).toBe(40);
    expect(rateOn(schedule, 'GST40', '2025-09-21')).toBeUndefined();
    expect(rateOn(schedule, 'GST12', '2025-09-21')?.ratePercent).toBe(12);
    expect(rateOn(schedule, 'GST12', '2025-09-22')).toBeUndefined();
    expect(rateOn(schedule, 'GST18', '2027-01-01')?.ratePercent).toBe(18);
    expect(rateOn(schedule, 'NOPE', '2027-01-01')).toBeUndefined();
  });

  it('prefers the latest effective row when windows overlap', () => {
    const rows: TaxRateRow[] = [
      { taxClassCode: 'X', ratePercent: 5, cessPercent: 0, effectiveFrom: '2020-01-01', effectiveTo: null },
      { taxClassCode: 'X', ratePercent: 18, cessPercent: 0, effectiveFrom: '2026-01-01', effectiveTo: null },
    ];
    expect(rateOn(rows, 'X', '2026-06-01')?.ratePercent).toBe(18);
    expect(rateOn(rows, 'X', '2025-06-01')?.ratePercent).toBe(5);
    expect(() => rateOn(rows, 'X', '1/6/2026')).toThrow();
  });
});

describe('money', () => {
  it('rounds half up at the paisa without binary drift', () => {
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(2.675)).toBe(2.68);
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
    expect(toPaise(19.99)).toBe(1999);
  });
});

describe('splitGst', () => {
  it('splits intra-state into equal CGST and SGST and inter-state into IGST', () => {
    expect(splitGst(100, 18, 0, false)).toEqual({ taxableValue: 100, cgst: 9, sgst: 9, igst: 0, cess: 0, total: 118 });
    expect(splitGst(100, 18, 0, true)).toEqual({ taxableValue: 100, cgst: 0, sgst: 0, igst: 18, cess: 0, total: 118 });
  });

  it('rounds each component to the paisa and keeps the total consistent', () => {
    const s = splitGst(33.33, 5, 0, false);
    expect(s.cgst).toBe(0.83); // 0.8333 → 0.83
    expect(s.sgst).toBe(0.83);
    expect(s.total).toBe(34.99);
    const cess = splitGst(1000, 40, 12, true); // demerit goods with cess
    expect(cess.igst).toBe(400);
    expect(cess.cess).toBe(120);
    expect(cess.total).toBe(1520);
  });
});

describe('taxableFromInclusive', () => {
  it('backs the tax out of an MRP', () => {
    expect(taxableFromInclusive(118, 18)).toBe(100);
    expect(taxableFromInclusive(105, 5)).toBe(100);
    expect(taxableFromInclusive(50, 5)).toBe(47.62);
    expect(taxableFromInclusive(100, 0)).toBe(100);
  });
});

describe('HSN', () => {
  it('accepts 4, 6 or 8 digits only', () => {
    expect(isValidHsn('1006')).toBe(true);
    expect(isValidHsn('100630')).toBe(true);
    expect(isValidHsn('10063010')).toBe(true);
    expect(isValidHsn('100')).toBe(false);
    expect(isValidHsn('10063')).toBe(false);
    expect(isValidHsn('1006A')).toBe(false);
  });

  it('requires 4 digits up to five crore turnover and 6 above (RC-031)', () => {
    expect(hsnDigitsForTurnover(4_99_99_999)).toBe(4);
    expect(hsnDigitsForTurnover(5_00_00_000)).toBe(4);
    expect(hsnDigitsForTurnover(5_00_00_001)).toBe(6);
  });
});
