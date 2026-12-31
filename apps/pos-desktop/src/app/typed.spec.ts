import { describe, expect, it } from 'vitest';
import { amountPaise, discountText, discountTyped, qtyMilli, qtyText, soldInParts } from './typed';

describe('a quantity as typed', () => {
  it('is read in thousandths, as far as the unit goes', () => {
    expect(['1', '1.25', '.5', '0.005', ' 2 '].map((t) => qtyMilli(t, 'KG'))).toEqual([1000, 1250, 500, 5, 2000]);
    expect(qtyMilli('1.25', 'M')).toBe(1250);
    expect(qtyMilli('12', 'PCS')).toBe(12_000);
  });
  it('is asked again when it is none', () => {
    for (const t of ['', '0', '0.000', '-1', '1,5', '1.', '1.2345', '1e3', 'abc', '8900000000013']) expect(qtyMilli(t, 'KG'), t).toBeNull();
    expect(qtyMilli('2.5', 'PCS')).toBeNull();
    expect(qtyMilli('1.255', 'M')).toBeNull();
  });
  it('is asked only for what is sold in parts, and shown without idle zeros', () => {
    expect(['KG', 'L', 'M', 'PCS', 'BOX', 'G'].filter(soldInParts)).toEqual(['KG', 'L', 'M']);
    expect([1000, 1250, 5].map(qtyText)).toEqual(['1', '1.25', '0.005']);
  });
});

describe('an amount as typed', () => {
  it('is read to the paisa, without the errors of binary fractions', () => {
    expect(['500', '499.5', '499.05', '0.29', '1.15', '9999999.99'].map(amountPaise)).toEqual([50_000, 49_950, 49_905, 29, 115, 999_999_999]);
  });
  it('is asked again when it is none', () => {
    for (const t of ['', '-5', '5.', '.5', '1.005', '1,000', '₹5', '5 0', '8900000000013']) expect(amountPaise(t), t).toBeNull();
  });
});

describe('a discount as typed', () => {
  it('is a part with the sign and an amount without', () => {
    expect(['10%', '2.5 %', '100%', '5', '₹5', '₹ 0.50'].map(discountTyped)).toEqual([{ percent: 1_000 }, { percent: 250 }, { percent: 10_000 }, { paise: 500 }, { paise: 500 }, { paise: 50 }]);
    expect([{ percent: 250 }, { paise: 500 }].map(discountText)).toEqual(['2.5%', '₹5.00']);
  });
  it('is asked again when it is none', () => {
    for (const t of ['', '0', '0%', '101%', '-5', '10 percent', '%', '1.005%', '8900000000013']) expect(discountTyped(t), t).toBeNull();
  });
});
