import { bill, seeded } from '../testing/shop';
import { billNumber, billProblems, billTotals, financialYear, priceBillLine, type BillLineInput } from './bill';

const line = (over: Partial<BillLineInput> = {}): BillLineInput => ({ variantId: 'V1', name: 'Soap', hsnCode: '3401', qtyMilli: 1000, pricePaise: 10_500, mrpPaise: 10_500, discountPaise: 0, ratePercent: 5, cessPercent: 0, ...over });

describe('a line from its tax-inclusive price', () => {
  it('gives the tax inside the price', () => {
    // 105.00 at 5%: 100.00 and twice 2.50.
    expect(priceBillLine(line())).toMatchObject({ taxablePaise: 10_000, cgstPaise: 250, sgstPaise: 250, totalPaise: 10_500 });
    // 99.00 at 18%: 83.898..., half of 18% is 7.5508: 7.55 twice, and 83.90 is left.
    expect(priceBillLine(line({ pricePaise: 9_900, ratePercent: 18 }))).toMatchObject({ taxablePaise: 8_390, cgstPaise: 755, sgstPaise: 755, totalPaise: 9_900 });
    // 1.250 kg at 62.50 is 78.125: 78.13. Nothing at nought percent.
    expect(priceBillLine(line({ qtyMilli: 1250, pricePaise: 6_250, mrpPaise: null, ratePercent: 0 }))).toMatchObject({ taxablePaise: 7_813, cgstPaise: 0, totalPaise: 7_813 });
    // Two at 50.00 less 10.00 with 40% and 12% cess: 90.00 of 152 parts; 59.2105 is the base, 11.84 twice, cess 7.11.
    expect(priceBillLine(line({ qtyMilli: 2000, pricePaise: 5_000, discountPaise: 1_000, ratePercent: 40, cessPercent: 12 }))).toMatchObject({ cgstPaise: 1_184, sgstPaise: 1_184, cessPaise: 711, taxablePaise: 5_921, totalPaise: 9_000 });
  });

  it('always adds up to what is paid', () => {
    const random = seeded(7);
    for (let i = 0; i < 2000; i++) {
      const t = billTotals(bill(random, 1 + (i % 12)).lines, i % 2 === 0);
      expect(t.taxablePaise + t.cgstPaise + t.sgstPaise + t.cessPaise + t.roundOffPaise).toBe(t.grandPaise);
      expect(Math.abs(t.roundOffPaise)).toBeLessThanOrEqual(50);
      if (i % 2 === 0) expect(t.grandPaise % 100).toBe(0);
    }
  });
});

describe('what stops a bill', () => {
  const check = (lines: BillLineInput[], amount: number, date = '2026-12-30') => billProblems(lines, [{ mode: 'cash', amountPaise: amount }], true, date);
  it('is said by name', () => {
    expect(check([line()], 10_500)).toEqual([]);
    expect(check([], 1)).toEqual(['NO_LINES']);
    expect(check([line({ qtyMilli: 0 })], 1)).toEqual(['QTY']);
    expect(check([line({ qtyMilli: 0.5 })], 1)).toEqual(['QTY']);
    expect(check([line({ pricePaise: 10_501 })], 10_501)).toEqual(['ABOVE_MRP']);
    expect(check([line({ mrpPaise: null, pricePaise: 99_900 })], 99_900)).toEqual([]);
    expect(check([line({ discountPaise: 10_501 })], 1)).toEqual(['DISCOUNT']);
    expect(check([line()], 10_400)).toEqual(['PAYMENT_TOTAL']);
    expect(check([line()], -1)).toEqual(['PAYMENT']);
    expect(check([line()], 10_500, '30-12-2026')).toEqual(['DATE']);
  });
});

describe('the number of a bill', () => {
  it('has the financial year of its date and at most sixteen characters', () => {
    expect([financialYear('2027-03-31'), financialYear('2027-04-01'), financialYear('2026-12-30'), financialYear('2099-04-01')]).toEqual(['27', '28', '27', '00']);
    expect(billNumber('I', 'VNR', '2', '28', 417)).toBe('IVNR2/28/000417');
    expect(billNumber('I', 'VNR', '12', '28', 999_999)).toHaveLength(16);
    for (const [branch, counter, n] of [['V', '1', 1], ['VNRX', '1', 1], ['VN', '123', 1], ['vn', '1', 1], ['VN', '1', 0], ['VN', '1', 1_000_000]] as const) expect(() => billNumber('I', branch, counter, '28', n)).toThrow();
  });
});
