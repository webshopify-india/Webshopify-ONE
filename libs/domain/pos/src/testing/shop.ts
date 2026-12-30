import type { BillLineInput, Payment, Shop } from '../lib/bill';
import { billTotals } from '../lib/bill';
import type { CounterProduct, NewBill, Terminal } from '../lib/store';

/** Made-up goods and bills for the tests and the benchmark. The same seed gives the same ones. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** No shop and no real number: the GSTIN is a pattern of As and noughts. */
export const TEST_SHOP: Shop = {
  name: 'Test Shop', nameTa: 'சோதனைக் கடை', address: '1, Test Street, Test Nagar, Chennai 600000', state: 'Tamil Nadu', stateCode: '33', phone: '00000 00000',
  taxMode: 'regular', gstin: '33AAAAA0000A1Z0', fssai: '00000000000000', hsnDigits: 4, test: true,
};
export const COUNTER: Terminal = { branch: 'NR', counter: '2', roundToRupee: true, shop: TEST_SHOP };
const ENGLISH = ['Rice', 'Dal', 'Oil', 'Soap', 'Tea', 'Sugar', 'Salt', 'Biscuit', 'Atta', 'Masala'];
const TAMIL = ['அரிசி', 'பருப்பு', 'எண்ணெய்', 'சோப்பு', 'தேயிலை', 'சர்க்கரை', 'உப்பு', 'பிஸ்கட்', 'கோதுமை மாவு', 'மசாலா'];
const RATES = [0, 5, 18, 40];

export function product(i: number): CounterProduct {
  const price = 500 + ((i * 7919) % 90_000);
  return {
    variantId: `V${String(i).padStart(7, '0')}`, name: `${ENGLISH[i % 10]} brand${i % 997} ${i}`, nameTa: `${TAMIL[i % 10]} வகை${i % 997} ${i}`, hsnCode: '1006', unit: i % 10 < 2 ? 'KG' : 'PCS',
    pricePaise: price, mrpPaise: i % 10 < 2 ? null : price + 100, ratePercent: RATES[i % 4], cessPercent: 0, barcodes: [`89${String(i).padStart(11, '0')}`],
  };
}

export function lineOf(p: CounterProduct, qtyMilli: number): BillLineInput {
  return { variantId: p.variantId, name: p.name, nameTa: p.nameTa, unit: p.unit, hsnCode: p.hsnCode, qtyMilli, pricePaise: p.pricePaise, mrpPaise: p.mrpPaise, discountPaise: 0, ratePercent: p.ratePercent, cessPercent: p.cessPercent };
}

export function bill(random: () => number, lines: number, billDate = '2026-12-30'): NewBill {
  const inputs = Array.from({ length: lines }, () => {
    const p = product(Math.floor(random() * 100_000));
    return lineOf(p, p.unit === 'KG' ? 50 + Math.floor(random() * 5000) : 1000 * (1 + Math.floor(random() * 4)));
  });
  const { grandPaise } = billTotals(inputs, COUNTER.roundToRupee);
  const first = Math.floor(grandPaise / 3);
  const payments: Payment[] = random() < 0.3 && first > 0 ? [{ mode: 'cash', amountPaise: first }, { mode: 'upi', amountPaise: grandPaise - first, unverified: true }] : [{ mode: 'cash', amountPaise: grandPaise }];
  return { type: 'I', billDate, lines: inputs, payments };
}
