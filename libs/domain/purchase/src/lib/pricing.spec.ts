import { describe, expect, it } from 'vitest';
import { toPaise } from '@webshopify-one/tax';
import { billTotals, defaultTaxTreatment, financialYear, ledgerAmount, planReturn, priceLine, stockUnitCost, supplierDues, type BillTerms, type LineAmounts, type Returnable } from './pricing';

const intra: BillTerms = { taxTreatment: 'gst', pricesIncludeTax: false, interState: false };
const paise = (n: number) => toPaise(n);

/** A small repeatable random source, so a failure can be run again. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('financialYear', () => {
  it('runs from April to March', () => {
    expect(financialYear('2026-12-30')).toBe('2026-27');
    expect(financialYear('2027-03-31')).toBe('2026-27');
    expect(financialYear('2027-04-01')).toBe('2027-28');
    expect(financialYear('2000-01-15')).toBe('1999-00');
    expect(() => financialYear('30-12-2026')).toThrow();
  });
});

describe('priceLine', () => {
  it('adds tax on top of a price that does not hold it, split in two within the State', () => {
    const line = priceLine({ qty: 10, unitCost: 52.5, discount: 0, ratePercent: 5, cessPercent: 0 }, intra);
    expect(line).toEqual({ gross: 525, discount: 0, taxableValue: 525, cgst: 13.13, sgst: 13.13, igst: 0, cess: 0, lineTotal: 551.26 });
  });

  it('charges IGST at the full rate when the supplier is in another State', () => {
    const line = priceLine({ qty: 4, unitCost: 250, discount: 100, ratePercent: 18, cessPercent: 0 }, { ...intra, interState: true });
    expect(line).toEqual({ gross: 1000, discount: 100, taxableValue: 900, cgst: 0, sgst: 0, igst: 162, cess: 0, lineTotal: 1062 });
  });

  it('keeps what was paid when the price already holds the tax', () => {
    const line = priceLine({ qty: 3, unitCost: 105, discount: 0, ratePercent: 5, cessPercent: 0 }, { ...intra, pricesIncludeTax: true }) as LineAmounts;
    expect(line.lineTotal).toBe(315);
    expect(line.taxableValue).toBe(300);
    expect(line.cgst + line.sgst).toBe(15);
  });

  it('has no tax lines for a bill of supply or an unregistered supplier', () => {
    const line = priceLine({ qty: 2.5, unitCost: 40, discount: 0, ratePercent: 18, cessPercent: 12 }, { taxTreatment: 'none', pricesIncludeTax: false, interState: true });
    expect(line).toEqual({ gross: 100, discount: 0, taxableValue: 100, cgst: 0, sgst: 0, igst: 0, cess: 0, lineTotal: 100 });
  });

  it('names the field that cannot be right', () => {
    expect(priceLine({ qty: 0, unitCost: 10, discount: 0, ratePercent: 5, cessPercent: 0 }, intra)).toEqual({ error: 'qty' });
    expect(priceLine({ qty: 1, unitCost: -1, discount: 0, ratePercent: 5, cessPercent: 0 }, intra)).toEqual({ error: 'unitCost' });
    expect(priceLine({ qty: 1, unitCost: 10, discount: 10.01, ratePercent: 5, cessPercent: 0 }, intra)).toEqual({ error: 'discount' });
  });

  it('always adds up: taxable value plus every tax is the line total, to the paisa', () => {
    const next = random(20261230);
    for (let i = 0; i < 2000; i += 1) {
      const qty = Math.round((0.001 + next() * 500) * 1000) / 1000;
      const unitCost = Math.round(next() * 5000 * 10000) / 10000;
      const gross = qty * unitCost;
      const terms: BillTerms = { taxTreatment: next() < 0.8 ? 'gst' : 'none', pricesIncludeTax: next() < 0.4, interState: next() < 0.3 };
      const line = priceLine({ qty, unitCost, discount: Math.floor(next() * gross * 50) / 100, ratePercent: [0, 5, 18, 40][Math.floor(next() * 4)], cessPercent: next() < 0.1 ? 12 : 0 }, terms);
      if ('error' in line) throw new Error(`case ${i} was refused: ${line.error}`);
      expect(paise(line.taxableValue) + paise(line.cgst) + paise(line.sgst) + paise(line.igst) + paise(line.cess), `case ${i}`).toBe(paise(line.lineTotal));
      expect(paise(line.gross) - paise(line.discount), `case ${i}`).toBe(terms.taxTreatment === 'gst' && !terms.pricesIncludeTax ? paise(line.taxableValue) : paise(line.lineTotal));
      expect(line.taxableValue).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('billTotals', () => {
  it('sums the lines and applies the round-off the supplier wrote', () => {
    const a = priceLine({ qty: 10, unitCost: 52.5, discount: 0, ratePercent: 5, cessPercent: 0 }, intra) as LineAmounts;
    const b = priceLine({ qty: 6, unitCost: 99.99, discount: 9.94, ratePercent: 18, cessPercent: 0 }, intra) as LineAmounts;
    const totals = billTotals([a, b], -0.37);
    expect(totals.taxableValue).toBe(1115);
    expect(totals.cgst).toBe(66.23);
    expect(totals.sgst).toBe(66.23);
    expect(totals.grandTotal).toBe(1247.09);
    expect(paise(totals.taxableValue) + paise(totals.cgst) + paise(totals.sgst) + paise(totals.igst) + paise(totals.cess) + paise(totals.roundOff)).toBe(paise(totals.grandTotal));
  });
});

describe('stockUnitCost', () => {
  const line = priceLine({ qty: 10, unitCost: 100, discount: 0, ratePercent: 18, cessPercent: 0 }, intra) as LineAmounts;

  it('leaves the tax out for a regular taxpayer, who takes credit for it', () => {
    expect(stockUnitCost(line, 10, 'regular')).toBe(100);
  });

  it('counts the tax as cost for a composition or unregistered shop, which cannot take credit', () => {
    expect(stockUnitCost(line, 10, 'composition')).toBe(118);
    expect(stockUnitCost(line, 10, 'unregistered')).toBe(118);
  });

  it('keeps four decimals for small items bought in bulk', () => {
    // 7 at 3.3333 is 23.33 on the bill; one of them cost the shop 3.3329, not 3.33.
    const bulk = priceLine({ qty: 7, unitCost: 3.3333, discount: 0, ratePercent: 5, cessPercent: 0 }, intra) as LineAmounts;
    expect(bulk.taxableValue).toBe(23.33);
    expect(stockUnitCost(bulk, 7, 'regular')).toBe(3.3329);
  });
});

describe('planReturn', () => {
  const line: Returnable = { qty: 3, taxableValue: 100, cgst: 2.5, sgst: 2.5, igst: 0, cess: 0, lineTotal: 105 };
  const none: Returnable = { qty: 0, taxableValue: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, lineTotal: 0 };

  it('takes the line\'s own amounts in proportion', () => {
    expect(planReturn(line, none, 1)).toEqual({ taxableValue: 33.33, cgst: 0.83, sgst: 0.83, igst: 0, cess: 0, lineTotal: 34.99 });
  });

  it('refuses more than is left, and nothing at all', () => {
    expect(planReturn(line, { ...none, qty: 2 }, 1.001)).toEqual({ error: 'qty' });
    expect(planReturn(line, none, 0)).toEqual({ error: 'qty' });
    expect(planReturn(line, none, -1)).toEqual({ error: 'qty' });
  });

  it('adds up to the line exactly, however the return is split', () => {
    const next = random(42);
    for (let i = 0; i < 500; i += 1) {
      const qty = 1 + Math.floor(next() * 40);
      const original = priceLine({ qty, unitCost: Math.round(next() * 90000) / 100, discount: 0, ratePercent: [0, 5, 18, 40][Math.floor(next() * 4)], cessPercent: 0 }, { ...intra, interState: next() < 0.5 }) as LineAmounts;
      const whole: Returnable = { qty, ...original };
      const gone: Returnable = { ...none };
      while (gone.qty < qty) {
        const part = Math.min(qty - gone.qty, 1 + Math.floor(next() * 5));
        const back = planReturn(whole, gone, part);
        if ('error' in back) throw new Error(`case ${i} was refused`);
        gone.qty += part;
        for (const key of ['taxableValue', 'cgst', 'sgst', 'igst', 'cess', 'lineTotal'] as const) gone[key] = (paise(gone[key]) + paise(back[key])) / 100;
      }
      for (const key of ['taxableValue', 'cgst', 'sgst', 'igst', 'cess', 'lineTotal'] as const) expect(paise(gone[key]), `case ${i} ${key}`).toBe(paise(whole[key]));
    }
  });
});

describe('supplier dues (AC-PUR-003)', () => {
  it('signs each kind of entry', () => {
    expect(ledgerAmount('bill', 500)).toBe(500);
    expect(ledgerAmount('payment', 200)).toBe(-200);
    expect(ledgerAmount('return', 50)).toBe(-50);
    expect(ledgerAmount('cancellation', 1104)).toBe(-1104);
    expect(ledgerAmount('adjustment', 450)).toBe(450);
    expect(ledgerAmount('opening', -75)).toBe(-75);
    expect(defaultTaxTreatment('regular')).toBe('gst');
    expect(defaultTaxTreatment('composition')).toBe('none');
    expect(defaultTaxTreatment('unregistered')).toBe('none');
  });

  it('equal bills minus payments and returns, after any sequence of events', () => {
    const next = random(7);
    for (let i = 0; i < 300; i += 1) {
      const entries: Array<{ amount: number }> = [];
      let bills = 0;
      let payments = 0;
      let returns = 0;
      const live: number[] = [];
      const events = 1 + Math.floor(next() * 60);
      for (let e = 0; e < events; e += 1) {
        const amount = Math.round((0.01 + next() * 99999) * 100) / 100;
        const kind = next();
        if (kind < 0.45) {
          bills += paise(amount);
          live.push(amount);
          entries.push({ amount: ledgerAmount('bill', amount) });
        } else if (kind < 0.5 && live.length > 0) {
          // A bill entered by mistake is cancelled: it no longer counts as a bill.
          const cancelled = live.pop() as number;
          bills -= paise(cancelled);
          entries.push({ amount: ledgerAmount('cancellation', cancelled) });
        } else if (kind < 0.85) {
          payments += paise(amount);
          entries.push({ amount: ledgerAmount('payment', amount) });
        } else {
          returns += paise(amount);
          entries.push({ amount: ledgerAmount('return', amount) });
        }
        expect(paise(supplierDues(entries)), `case ${i} after event ${e}`).toBe(bills - payments - returns);
      }
    }
  });
});
