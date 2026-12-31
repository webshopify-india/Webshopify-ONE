import { bill, seeded } from '../testing/shop';
import { billNumber, billProblems, billTotals, billTypeFor, discounted, tooMuchOff, type Off, documentProblems, financialYear, isWords, oneLine, priceBillLine, taxAsked, type BillLineInput } from './bill';

const line = (over: Partial<BillLineInput> = {}): BillLineInput => ({ variantId: 'V1', name: 'Soap', nameTa: null, unit: 'PCS', hsnCode: '3401', qtyMilli: 1000, pricePaise: 10_500, mrpPaise: 10_500, discountPaise: 0, ratePercent: 5, cessPercent: 0, ...over });

const HOME = { stateCode: '33', taxMode: 'regular' } as const;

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

describe('the document the law asks for', () => {
  const free = line({ ratePercent: 0 });
  it('goes by the shop and by the goods', () => {
    expect([[line()], [free], [line(), free]].map((lines) => billTypeFor('regular', lines))).toEqual(['I', 'B', 'M']);
    expect([[line()], [free]].map((lines) => billTypeFor('composition', lines))).toEqual(['B', 'B']);
    expect(billTypeFor('unregistered', [line()])).toBe('S');
    // Tax by cess alone is tax.
    expect(billTypeFor('regular', [line({ ratePercent: 0, cessPercent: 12 })])).toBe('I');
  });
  it('asks for no tax where none may be collected, and refuses such a document that shows it', () => {
    expect([taxAsked('composition', line()).ratePercent, taxAsked('unregistered', line({ cessPercent: 5 })).cessPercent, taxAsked('regular', line()).ratePercent]).toEqual([0, 0, 5]);
    expect((['I', 'M', 'B', 'S'] as const).map((type) => documentProblems(type, [line()], null, HOME))).toEqual([[], [], ['TAX'], ['TAX']]);
  });
  it('names the buyer from fifty thousand rupees of taxable value on, not counting goods without tax', () => {
    const costing = (pricePaise: number) => line({ pricePaise, mrpPaise: null });
    const buyer = { name: 'A', address: 'B', state: 'Tamil Nadu', stateCode: '33' };
    // 52,500.00 at 5% is a value of 50,000.00.
    expect(documentProblems('I', [costing(5_250_000)], null, HOME)).toEqual(['RECIPIENT']);
    expect(documentProblems('I', [costing(5_249_998)], null, HOME)).toEqual([]);
    expect(documentProblems('I', [costing(5_250_000)], buyer, HOME)).toEqual([]);
    expect(documentProblems('I', [costing(5_250_000)], { ...buyer, address: ' ' }, HOME)).toEqual(['RECIPIENT']);
    expect(documentProblems('M', [costing(5_249_998), { ...free, pricePaise: 9_000_000, mrpPaise: null }], null, HOME)).toEqual([]);
  });
  it('asks IGST for goods to another State: the same price, one tax and not two, and the parts add up', () => {
    expect(priceBillLine(line({ pricePaise: 11_800, mrpPaise: null, ratePercent: 18, cessPercent: 0 }), true)).toMatchObject({ taxablePaise: 10_000, cgstPaise: 0, sgstPaise: 0, igstPaise: 1_800, totalPaise: 11_800 });
    const random = seeded(60);
    for (let i = 0; i < 2_000; i++) {
      const lines = bill(random, 1 + (i % 6)).lines.map((l) => ({ ...l, cessPercent: i % 5 === 0 ? 12 : 0 }));
      const [home, away] = [billTotals(lines, true), billTotals(lines, true, true)];
      expect([away.grandPaise, away.cgstPaise, away.sgstPaise, home.igstPaise]).toEqual([home.grandPaise, 0, 0, 0]);
      expect(away.taxablePaise + away.igstPaise + away.cessPaise + away.roundOffPaise).toBe(away.grandPaise);
      for (const l of away.lines) expect(Math.abs(l.igstPaise - (l.totalPaise * l.ratePercent) / (100 + l.ratePercent + l.cessPercent))).toBeLessThanOrEqual(0.5000001);
    }
  });
  it('supplies a buyer without registration in the State of their address, and a registered one where the goods go', () => {
    const [kerala, tamilNadu] = [{ state: 'Kerala', stateCode: '32' }, { state: 'Tamil Nadu', stateCode: '33' }];
    const problems = (recipient: object | null, place: typeof kerala | null, shop: Parameters<typeof documentProblems>[3] = HOME, lines = [line()]) => documentProblems('I', lines, recipient as never, shop, place);
    const plain = { name: 'A', address: 'B' };
    const firm = { ...plain, ...kerala, gstin: '32AAAFA1234A1ZN' };
    // Without registration: address and place are one.
    expect([problems({ ...plain, ...kerala }, kerala), problems({ ...plain, ...kerala }, null), problems({ ...plain, ...tamilNadu }, kerala), problems(null, kerala)]).toEqual([[], ['OTHER_STATE'], ['OTHER_STATE'], ['OTHER_STATE']]);
    // Registered in Kerala: the goods go there, or stay here; the shop's own State is no other one.
    expect([problems(firm, kerala), problems(firm, null), problems(firm, tamilNadu)]).toEqual([[], [], ['OTHER_STATE']]);
    // Only a regular taxpayer supplies another State.
    for (const taxMode of ['composition', 'unregistered'] as const) expect(documentProblems('B', [line({ ratePercent: 0 })], firm, { ...HOME, taxMode }, kerala)).toEqual(['OTHER_STATE']);
    expect([problems({ ...firm, gstin: '32AAAFA1234A1Z' }, kerala), problems({ ...firm, gstin: '29AAAFA1234A1ZN' }, kerala), problems({ ...firm, address: '' }, kerala)]).toEqual([['GSTIN'], ['GSTIN'], ['RECIPIENT']]);
    // A business claims its credit by HSN; goods without tax need none.
    expect([problems(firm, kerala, HOME, [line({ hsnCode: null })]), problems(firm, kerala, HOME, [line({ hsnCode: null, ratePercent: 0 }), line()]), problems({ ...plain, ...tamilNadu }, null, HOME, [line({ hsnCode: null })])]).toEqual([['HSN'], [], []]);
  });
  it('bills no buyer of another State as one of its own, however small the bill', () => {
    const buyer = { name: 'A', address: 'B', state: 'Kerala', stateCode: '32' };
    expect(documentProblems('I', [line()], buyer, HOME)).toEqual(['OTHER_STATE']);
    expect(documentProblems('I', [line()], buyer, { ...HOME, stateCode: '32' })).toEqual([]);
  });
  it('knows words from a barcode, and keeps them on one line', () => {
    expect([' K.  Buyer\n', 'a\u001b@b'].map(oneLine)).toEqual(['K. Buyer', 'a @b']);
    expect(['முருகன்', '2, Other Street', '8901030895494', '', ' ', 'a'.repeat(201)].map(isWords)).toEqual([true, true, false, false, false, false]);
  });
  it('takes no less cash than the amount, and change for cash only', () => {
    const pay = (over: object) => billProblems([line()], [{ mode: 'cash', amountPaise: 10_500, ...over }], true, '2026-12-31');
    expect([pay({ tenderedPaise: 50_000 }), pay({ tenderedPaise: 10_499 }), pay({ mode: 'card', tenderedPaise: 50_000 }), pay({ tenderedPaise: 1.5 })]).toEqual([[], ['PAYMENT'], ['PAYMENT'], ['PAYMENT']]);
  });
});

describe('a discount', () => {
  const line = (over: Partial<BillLineInput> = {}): BillLineInput => ({ variantId: 'v', name: 'A', nameTa: null, unit: 'PCS', hsnCode: null, qtyMilli: 1000, pricePaise: 10_500, mrpPaise: null, discountPaise: 0, ratePercent: 5, cessPercent: 0, ...over });
  const cuts = (lines: BillLineInput[], offs: Array<Off | null>, whole: Off | null) => discounted(lines, offs, whole).map((l) => l.discountPaise);

  it('is taken from a line as a part or an amount, and never more than the line', () => {
    expect(cuts([line(), line(), line(), line()], [{ percent: 1_000 }, { paise: 500 }, { paise: 99_999 }, null], null)).toEqual([1_050, 500, 10_500, 0]);
    // It lowers the value and the tax with it: 94.50 at 5% is 90.00 and twice 2.25.
    expect(billTotals(discounted([line()], [{ percent: 1_000 }], null), false)).toMatchObject({ taxablePaise: 9_000, cgstPaise: 225, sgstPaise: 225, grandPaise: 9_450 });
  });

  it('on the whole bill is shared by what is left of each line, to the paisa', () => {
    expect(cuts([line({ pricePaise: 100 }), line({ pricePaise: 100 }), line({ pricePaise: 100 })], [null, null, null], { paise: 100 })).toEqual([34, 33, 33]);
    expect(cuts([line({ pricePaise: 10_000 }), line({ pricePaise: 10_000 })], [{ percent: 5_000 }, null], { percent: 1_000 })).toEqual([5_500, 1_000]);
    expect(cuts([line({ pricePaise: 0 }), line({ pricePaise: 7 })], [null, null], { paise: 50 })).toEqual([0, 7]);
    const random = seeded(5);
    for (let i = 0; i < 3_000; i++) {
      const lines = Array.from({ length: 1 + Math.floor(random() * 30) }, () => line({ qtyMilli: 1 + Math.floor(random() * 9_000), pricePaise: Math.floor(random() * 5_000_000), ratePercent: [0, 5, 18, 40][Math.floor(random() * 4)] }));
      const offs = lines.map((): Off | null => (random() < 0.7 ? null : random() < 0.5 ? { percent: Math.floor(random() * 10_001) } : { paise: Math.floor(random() * 100_000) }));
      const whole: Off = random() < 0.5 ? { percent: Math.floor(random() * 10_001) } : { paise: Math.floor(random() * 1_000_000) };
      const own = discounted(lines, offs, null);
      const all = discounted(lines, offs, whole);
      const left = billTotals(own, false).grandPaise;
      const want = 'percent' in whole ? Math.round((left * whole.percent) / 10_000) : Math.min(whole.paise, left);
      const totals = billTotals(all, false);
      expect(left - totals.grandPaise).toBe(want);
      expect(totals.lines.every((l) => l.totalPaise >= 0 && l.taxablePaise + l.cgstPaise + l.sgstPaise + l.cessPaise === l.totalPaise)).toBe(true);
      // No line gives up more than a paisa beside its share.
      all.forEach((l, k) => expect(Math.abs(l.discountPaise - own[k].discountPaise - (left ? (want * (Math.round((l.qtyMilli * l.pricePaise) / 1000) - own[k].discountPaise)) / left : 0))).toBeLessThan(1.001));
    }
  });

  it('stays within what the shop allows, on a line and altogether', () => {
    const two = [line({ pricePaise: 10_000 }), line({ pricePaise: 30_000 })];
    const above = (offs: Array<Off | null>, whole: Off | null, limit: number) => tooMuchOff(two, offs, whole, limit);
    expect([above([{ percent: 1_000 }, null], null, 10), above([{ percent: 1_001 }, null], null, 10), above([{ paise: 1_000 }, null], null, 10), above([{ paise: 1_001 }, null], null, 10)]).toEqual([false, true, false, true]);
    expect([above([null, null], { percent: 1_000 }, 10), above([null, null], { paise: 4_001 }, 10), above([{ percent: 1_000 }, null], { percent: 1_000 }, 10)]).toEqual([false, true, true]);
    expect([above([null, null], null, 0), above([{ paise: 1 }, null], null, 0)]).toEqual([false, true]);
    // Half a paisa of rounding is nobody's fault.
    expect(tooMuchOff([line({ pricePaise: 5 })], [{ percent: 1_000 }], null, 10)).toBe(false);
  });
});
