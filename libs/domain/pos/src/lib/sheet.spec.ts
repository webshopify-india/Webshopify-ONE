import { TEST_SHOP, bill, lineOf, product, seeded } from '../testing/shop';
import { billTotals, billTypeFor, discounted, type Shop, type TaxMode } from './bill';
import { creditOf, type CreditTotals } from './credit';
import { figure, receiptRows } from './receipt';
import { sheetOf } from './sheet';
import type { KeptBill, KeptCredit } from './store';

const KERALA = { state: 'Kerala', stateCode: '32' };
const firm = { name: 'Kochi Traders', address: '1, Market Road, Kochi', ...KERALA, gstin: '32AAAFA1234A1ZN' };
function kept(random: () => number, taxMode: TaxMode, inter: boolean): KeptBill {
  const shop: Shop = { ...TEST_SHOP, taxMode, gstin: taxMode === 'unregistered' ? null : TEST_SHOP.gstin };
  const plain = bill(random, 1 + Math.floor(random() * 30)).lines.map((l) => ({ ...l, ratePercent: taxMode === 'regular' ? l.ratePercent : 0, cessPercent: taxMode === 'regular' && random() < 0.2 && l.ratePercent > 0 ? 12 : 0 }));
  const lines = discounted(plain, plain.map(() => (random() < 0.3 ? { percent: 500 } : null)), null);
  const totals = billTotals(lines, true, inter);
  return { id: 'X', number: 'INR2/27/000417', type: billTypeFor(taxMode, lines), billDate: '2026-12-31', createdAt: '2026-12-31T13:35:00.000Z', recipient: inter ? firm : null, place: inter ? KERALA : null, customer: null, payments: [{ mode: 'cash', amountPaise: totals.grandPaise }], shop, printed: 0, ...totals };
}

describe('a bill on A4', () => {
  it('says what the receipt says: total, value, tax by rate, for every kind of shop and State', () => {
    const random = seeded(61);
    for (let i = 0; i < 300; i++) {
      const mode = (['regular', 'regular', 'composition', 'unregistered'] as const)[i % 4];
      const b = kept(random, mode, i % 4 === 1);
      const [sheet, receipt] = [sheetOf(b, 'en'), receiptRows(b, 'en')];
      const pair = (label: string) => receipt.flatMap((r) => (r.kind === 'pair' && r.left[0] === label ? [r.right] : []))[0];
      const sum = (label: string) => sheet.sums.find((s) => s.label === label)?.value;
      expect(sum('TOTAL')?.replace('₹', 'Rs ')).toBe(pair('TOTAL'));
      for (const label of ['Taxable value', 'Value of goods without tax', 'CGST + SGST', 'IGST', 'Round-off', 'Discount given in all']) expect(sum(label), `${i} ${label}`).toBe(pair(label));
      const table = receipt.find((r) => r.kind === 'table');
      expect(sheet.taxes?.rows.map((r) => r.map((c) => c.replace(/ \(.*\)$/, '')))).toEqual(table?.kind === 'table' ? table.rows : undefined);
      // Every row has as many cells as there are columns, and the amounts make the total.
      expect(sheet.rows.every((r) => r.length === sheet.columns.length)).toBe(true);
      const amount = (text: string) => Math.round(Number(text.replace(/,/g, '')) * 100);
      expect(sheet.rows.reduce((n, r) => n + amount(r[r.length - 1]), 0) + b.roundOffPaise).toBe(b.grandPaise);
      const all = JSON.stringify(sheet);
      if (mode !== 'regular') expect(all).not.toMatch(/CGST|IGST|Taxable|Reverse/);
    }
  });

  it('carries the particulars of an invoice to a business, and the marks of its three copies', () => {
    const b = { ...kept(seeded(2), 'regular', true), type: 'I' as const };
    const s = sheetOf(b, 'en');
    expect(s).toMatchObject({ title: 'TAX INVOICE', number: 'INR2/27/000417', test: 'TEST - NOT A BILL', above: null, fileName: 'INR2-27-000417', copies: ['ORIGINAL FOR RECIPIENT', 'DUPLICATE FOR TRANSPORTER', 'TRIPLICATE FOR SUPPLIER'], buyer: { name: 'Kochi Traders', lines: ['1, Market Road, Kochi', 'State: Kerala (32)', 'GSTIN: 32AAAFA1234A1ZN'] } });
    expect(s.shop.lines).toEqual(expect.arrayContaining(['State: Tamil Nadu (33)', 'GSTIN: 33AAAAA0000A1Z0']));
    expect(s.facts).toEqual([{ label: 'Number', value: b.number }, { label: 'Date', value: '31-12-2026 19:05' }, { label: 'Place of supply', value: 'Kerala (32)' }]);
    expect(s.columns.map((c) => c.text)).toEqual(expect.arrayContaining(['HSN', 'Quantity', 'Taxable value', 'GST']));
    expect([s.notes, s.sign]).toEqual([['Prices include the tax.', 'Reverse charge: No'], 'For Test Shop, signature:']);
    const ta = sheetOf(b, 'ta');
    expect([ta.title, ta.shop.name, ta.rows[0][1]]).toEqual([expect.stringContaining('TAX INVOICE'), 'சோதனைக் கடை', b.lines[0].nameTa]);
    expect(sheetOf(kept(seeded(3), 'composition', false), 'en')).toMatchObject({ title: 'BILL OF SUPPLY', above: expect.stringContaining('not eligible to collect tax') });
    expect(sheetOf(kept(seeded(3), 'unregistered', false), 'en')).toMatchObject({ title: 'CASH MEMO', sign: null, copies: [], taxes: null });
  });

  it('shows a credit note with its bill and reason', () => {
    const sold = billTotals([{ ...lineOf(product(2), 2_000), pricePaise: 11_800, mrpPaise: null, ratePercent: 18 }], true, true);
    const note: KeptCredit = { id: 'Y', number: 'CNR2/27/000001', type: 'C', billDate: '2026-12-31', createdAt: '2026-12-31T13:35:00.000Z', against: { id: 'X', number: 'INR2/27/000417', billDate: '2026-12-30' }, mode: 'upi', reason: 'Leaked', restock: true, recipient: firm, place: KERALA, shop: TEST_SHOP, printed: 0, ...(creditOf(sold, [], [{ lineNo: 1, qtyMilli: 1_000 }]) as CreditTotals) };
    const s = sheetOf(note, 'en');
    expect(s).toMatchObject({ title: 'CREDIT NOTE', copies: [], payments: [{ label: 'Given back: UPI', value: '118.00' }] });
    expect(s.facts).toEqual(expect.arrayContaining([{ label: 'For bill', value: 'INR2/27/000417, 30-12-2026' }, { label: 'Reason', value: 'Leaked' }]));
    expect(s.sums).toEqual(expect.arrayContaining([{ label: 'IGST', value: figure(1_800) }]));
  });
});
