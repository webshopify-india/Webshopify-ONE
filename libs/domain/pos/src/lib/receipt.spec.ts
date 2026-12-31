import { TEST_SHOP, lineOf, product } from '../testing/shop';
import { readPrinter } from '../testing/printer';
import { billTotals, billTypeFor, taxAsked, type Shop } from './bill';
import { PAPER, printPicture, printText, textLines, wrap } from './escpos';
import { figure, isPlain, receiptRows, testRows } from './receipt';
import type { KeptBill } from './store';

const shopOf = (over: Partial<Shop> = {}): Shop => ({ ...TEST_SHOP, ...over });

/** Oil at 18% (item 2 of the made-up goods is 18), soap at 5%, sugar at 5%, rice without tax. */
function kept(over: Partial<KeptBill> = {}, items = [2, 13, 5], shop = shopOf()): KeptBill {
  const lines = items.map((i, n) => taxAsked(shop.taxMode, lineOf(product(i), product(i).unit === 'KG' ? 1250 : 1000 * (n + 1))));
  const totals = billTotals(lines, true);
  return {
    id: 'X', number: 'INR2/27/000417', type: billTypeFor(shop.taxMode, lines), billDate: '2026-12-31', createdAt: '2026-12-31T13:35:00.000Z', recipient: null, place: null, customer: null,
    payments: [{ mode: 'cash', amountPaise: totals.grandPaise, tenderedPaise: totals.grandPaise + 5000 }], shop, printed: 0, ...totals, ...over,
  };
}
const read = (bill: KeptBill, paper: 58 | 80 = 80) => readPrinter(printText(receiptRows(bill, 'en'), { paper, openDrawer: false }), PAPER[paper].columns).lines.map((l) => l.text);
const all = (lines: string[]) => lines.join('\n').replace(/\s+/g, ' ');

describe('what a receipt says', () => {
  it('carries every particular of a tax invoice (rule 46)', () => {
    const b = kept();
    expect(b.type).toBe('I');
    for (const paper of [58, 80] as const) {
      const text = all(read(b, paper));
      // (a) who sells, (b) number, (c) date in India, (g) HSN, (h) and (i) goods, quantity and unit, (l) rate, (p) reverse charge, (q) signature; the FSSAI number.
      for (const part of ['Test Shop', 'Test Nagar', 'GSTIN: 33AAAAA0000A1Z0', 'State: Tamil Nadu (33)', 'INR2/27/000417', '31-12-2026 19:05', 'HSN 1006', product(13).name, '2 pcs x 134.47', 'GST 18%', 'GST 5%', 'CGST 2.5% + SGST 2.5%', 'Reverse charge: No', 'signature:', 'FSSAI: 00000000000000', 'TAX INVOICE', 'ORIGINAL FOR RECIPIENT']) expect(text, `${paper} ${part}`).toContain(part);
      // (j), (k), (m): values and tax, also apart for each rate.
      for (const paise of [b.taxablePaise, b.cgstPaise + b.sgstPaise, b.grandPaise, ...b.lines.map((l) => l.totalPaise), b.lines[0].cgstPaise, b.lines[1].taxablePaise + b.lines[2].taxablePaise]) expect(text, `${paper} ${paise}`).toContain(figure(paise));
      expect(text).toContain('Change 50.00');
    }
  });

  it('is an invoice-cum-bill of supply for mixed goods, with the value of those without tax', () => {
    const b = kept({}, [13, 0]);
    const text = all(read(b));
    expect(text).toContain('INVOICE-CUM-BILL OF SUPPLY');
    expect(text).toContain(`Value of goods without tax ${figure(b.lines[1].totalPaise)}`);
    expect(text).toContain(`Taxable value ${figure(b.lines[0].taxablePaise)}`);
  });

  it('shows no tax and says why under composition, and names no GST number without registration', () => {
    const composition = read(kept({}, [2, 13], shopOf({ taxMode: 'composition' })));
    expect(all(composition.slice(0, 3))).toContain('composition taxable person, not eligible to collect tax on supplies');
    expect(all(composition)).toContain('BILL OF SUPPLY');
    expect(all(composition)).toContain('GSTIN');
    const memo = all(read(kept({}, [2, 13], shopOf({ taxMode: 'unregistered', gstin: null }))));
    expect(memo).toContain('CASH MEMO');
    expect(memo).not.toContain('GSTIN');
    for (const text of [all(composition), memo]) expect(text).not.toMatch(/CGST|GST \d|INVOICE|Taxable|Reverse/);
  });

  it('is marked a copy from the second time on, and always as a test where the shop is none', () => {
    expect(all(read(kept()))).toContain('TEST - NOT A BILL');
    expect(all(read(kept({ shop: shopOf({ test: undefined }) })))).not.toContain('TEST -');
    const again = read(kept({ printed: 1 }));
    expect(again.some((l) => l.trim() === 'COPY')).toBe(true);
    expect(all(again)).not.toContain('ORIGINAL');
  });

  it('names the buyer where there is one, and shows a discount and cess', () => {
    const lines = [{ ...lineOf(product(13), 1000), discountPaise: 447, cessPercent: 12 }];
    const text = all(read(kept({ ...billTotals(lines, true), recipient: { name: 'K. Buyer', address: '2, Other Street', state: 'Tamil Nadu', stateCode: '33' } })));
    for (const part of ['Buyer: K. Buyer', '2, Other Street', 'State: Tamil Nadu (33)', '134.47', 'Discount -4.47', '+ Cess 12%']) expect(text).toContain(part);
  });

  it('names a registered buyer, the State the goods go to, and IGST alone; and UTGST in a Union territory', () => {
    const lines = [{ ...lineOf(product(2), 1000), pricePaise: 11_800, mrpPaise: null, ratePercent: 18 }];
    const firm = { name: 'Kochi Traders', address: '1, Market Road, Kochi', state: 'Kerala', stateCode: '32', gstin: '32AAAFA1234A1ZN' };
    for (const paper of [58, 80] as const) {
      const text = all(read(kept({ ...billTotals(lines, true, true), recipient: firm, place: { state: 'Kerala', stateCode: '32' } }), paper));
      for (const part of ['Buyer: Kochi Traders', 'GSTIN: 32AAAFA1234A1ZN', 'Place of supply: Kerala (32)', '18% 100.00 18.00', 'IGST 18%', 'IGST 18.00', 'HSN 1006']) expect(text, `${paper} ${part}`).toContain(part);
      expect(text).not.toMatch(/CGST|SGST/);
    }
    const ladakh = all(read(kept({}, [2], shopOf({ state: 'Ladakh', stateCode: '38' }))));
    expect(ladakh).toMatch(/CGST UTGST.*CGST 9% \+ UTGST 9%.*CGST \+ UTGST/);
    expect(ladakh).not.toContain('SGST 9%');
  });

  it('says the same in Tamil, with the item in Tamil and the document named as the rules do', () => {
    const rows = receiptRows(kept(), 'ta');
    const text = rows.map((r) => (r.kind === 'text' ? r.text : r.kind === 'pair' ? `${r.left.join(' ')} ${r.right}` : '')).join('\n');
    for (const part of ['சோதனைக் கடை', String(product(13).nameTa), 'TAX INVOICE', 'ORIGINAL FOR RECIPIENT', ' எண் x ', 'மொத்தம்', 'GSTIN']) expect(text).toContain(part);
    expect(rows).toHaveLength(receiptRows(kept(), 'en').length);
    expect([isPlain(rows), isPlain(receiptRows(kept(), 'en'))]).toEqual([false, true]);
    expect(() => printText(rows, { paper: 80, openDrawer: false })).toThrow();
  });
});

describe('what goes to the printer', () => {
  it('fits both papers with long names and large sums, and loses no letter', () => {
    const name = 'Extraordinarily long name of a packet with Incomprehensibilitiesandthensomemorelettersthatneverend 500 g';
    const lines = [{ ...lineOf(product(13), 99_000), name, pricePaise: 4_999_900, mrpPaise: null }, { ...lineOf(product(2), 1000), pricePaise: 123_456_789, mrpPaise: null }];
    const b = kept({ ...billTotals(lines, true) });
    for (const paper of [58, 80] as const) {
      // readPrinter refuses a line wider than the paper.
      const text = read(b, paper).join('').replace(/\s+/g, '');
      expect(text).toContain(name.replace(/\s+/g, ''));
      expect(text).toContain(figure(b.grandPaise));
      for (const l of b.lines) expect(text).toContain(figure(l.taxablePaise));
    }
  });

  it('opens the drawer only when told, cuts once, and breaks lines without losing a word', () => {
    const rows = receiptRows(kept(), 'en');
    expect([true, false].map((openDrawer) => readPrinter(printText(rows, { paper: 80, openDrawer }), 48)).map((p) => [p.drawer, p.cuts])).toEqual([[1, 1], [0, 1]]);
    expect(wrap('one two three', 7)).toEqual(['one two', 'three']);
    expect(wrap('abcdefghij k', 4)).toEqual(['abcd', 'efgh', 'ij k']);
    expect(wrap('', 4)).toEqual(['']);
    expect(textLines([{ kind: 'text', text: 'ab', align: 'centre' }], 6)[0].text).toBe('  ab');
  });

  it('sends a picture whole, in bands', () => {
    for (const paper of [58, 80] as const) {
      const across = PAPER[paper].dots / 8;
      const bits = Uint8Array.from({ length: across * 300 }, (_, i) => (i * 7) % 256);
      const got = readPrinter(printPicture(bits, { paper, openDrawer: true }), 48);
      expect([got.dotsAcross, got.drawer, got.cuts]).toEqual([PAPER[paper].dots, 1, 1]);
      expect(Buffer.from(got.dots).equals(Buffer.from(bits))).toBe(true);
      expect(() => printPicture(bits.subarray(1), { paper, openDrawer: false })).toThrow();
    }
  });
});

describe('the page that tries a printer', () => {
  it('goes out in letters in English, fits both papers from edge to edge, and says that it is no bill', () => {
    expect([isPlain(testRows('en', 80)), isPlain(testRows('ta', 80))]).toEqual([true, false]);
    for (const paper of [58, 80] as const) {
      const lines = readPrinter(printText(testRows('en', paper), { paper, openDrawer: false }), PAPER[paper].columns).lines.map((l) => l.text);
      expect(lines.find((l) => l.startsWith('<<<') && l.endsWith('>>>'))).toHaveLength(PAPER[paper].columns);
      expect(all(lines)).toContain('TEST - NOT A BILL');
    }
  });
});
