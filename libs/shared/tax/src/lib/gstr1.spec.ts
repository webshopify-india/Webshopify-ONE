import { gstr1, largeAbovePaise, uqcOf, type OutDoc, type OutLine, type TaxSums } from './gstr1';

const line = (taxable: number, ratePercent: number, interState: boolean, over: Partial<OutLine> = {}): OutLine => {
  const half = Math.round((taxable * ratePercent) / 200), igstPaise = interState ? half * 2 : 0, own = interState ? 0 : half;
  return { hsnCode: '1512', unit: 'PCS', qtyMilli: 1_000, ratePercent, exempt: false, taxablePaise: taxable, cgstPaise: own, sgstPaise: own, igstPaise, cessPaise: 0, totalPaise: taxable + igstPaise + own * 2, ...over };
};
const doc = (number: string, lines: OutLine[], over: Partial<OutDoc> = {}): OutDoc => ({ number, date: '2026-12-10', gstin: null, buyer: null, place: null, grandPaise: lines.reduce((n, l) => n + l.totalPaise, 0), against: null, lines, ...over });
const backOf = (d: OutDoc, number: string, lines: OutLine[]): OutDoc => doc(number, lines, { gstin: d.gstin, place: d.place, against: { number: d.number, date: d.date, grandPaise: d.grandPaise } });
const LAKH = 1_00_000_00;

describe('the tables of GSTR-1', () => {
  it('lists a bill to a business once per rate, and leaves its goods at 0% to table 8', () => {
    const t = gstr1([doc('A', [line(10_000, 18, false), line(5_000, 5, false), line(2_000, 18, false), line(700, 0, false), line(300, 0, false, { exempt: true })], { gstin: '33AAAAA0000A1Z0', buyer: 'X' })], '33');
    expect(t.b2b.map((r) => [r.number, r.ratePercent, r.taxablePaise, r.cgstPaise, r.sgstPaise, r.place])).toEqual([['A', 5, 5_000, 125, 125, '33'], ['A', 18, 12_000, 1_080, 1_080, '33']]);
    expect(t.nil).toEqual([{ interState: false, registered: true, nilPaise: 700, exemptPaise: 300 }]);
    expect([t.b2cs, t.b2cl, t.cdnr, t.cdnur]).toEqual([[], [], [], []]);
  });

  it('lists a sale to another State by itself only above one lakh, tax included, and before August 2024 above two and a half', () => {
    const at = (grandPaise: number, date = '2026-12-10') => gstr1([doc('A', [line(1_000, 18, true)], { place: '32', grandPaise, date })], '33');
    expect([at(LAKH).b2cl.length, at(LAKH).b2cs.length, at(LAKH + 1).b2cl.length, at(LAKH + 1).b2cs.length]).toEqual([0, 1, 1, 0]);
    expect([largeAbovePaise('2024-07-31'), largeAbovePaise('2024-08-01')]).toEqual([2.5 * LAKH, LAKH]);
    // Within the State it is never listed, however large.
    expect(gstr1([doc('A', [line(5 * LAKH, 18, false)])], '33').b2cl).toEqual([]);
  });

  it('takes a return off table 7, and lists it where its bill was listed', () => {
    const small = doc('S', [line(10_000, 18, false)]), firm = doc('F', [line(10_000, 18, false)], { gstin: '33AAAAA0000A1Z0' }), large = doc('L', [line(LAKH, 18, true)], { place: '32' });
    const t = gstr1([small, firm, large, backOf(small, 'C1', [line(4_000, 18, false)]), backOf(firm, 'C2', [line(1_000, 18, false)]), backOf(large, 'C3', [line(2_000, 18, true)])], '33');
    expect(t.b2cs).toEqual([{ place: '33', interState: false, ratePercent: 18, taxablePaise: 6_000, igstPaise: 0, cgstPaise: 540, sgstPaise: 540, cessPaise: 0 }]);
    expect(t.cdnr.map((r) => [r.number, r.taxablePaise, r.against?.number])).toEqual([['C2', 1_000, 'F']]);
    expect(t.cdnur.map((r) => [r.number, r.taxablePaise, r.against?.number])).toEqual([['C3', 2_000, 'L']]);
  });

  it('writes our units in the codes of the portal, and OTH for what a shop named itself', () => {
    expect(['KG', 'pcs', 'L', 'PKT', 'ROLL'].map(uqcOf)).toEqual(['KGS', 'PCS', 'LTR', 'PAC', 'OTH']);
  });

  it('adds up as the portal compares: table 12 with tables 4, 5, 7, 8 and 9B, for buyers with and without a GSTIN (300 random months)', () => {
    let seed = 7;
    const pick = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
    const plus = (rows: readonly TaxSums[]) => rows.reduce((n, r) => n.map((v, i) => v + [r.taxablePaise, r.igstPaise, r.cgstPaise, r.sgstPaise][i]), [0, 0, 0, 0]);
    for (let month = 0; month < 300; month++) {
      const docs: OutDoc[] = [];
      for (let i = 0; i < 1 + pick(12); i++) {
        const inter = pick(3) === 0, lines = Array.from({ length: 1 + pick(4) }, () => line(1 + pick(pick(4) === 0 ? 2 * LAKH : 90_000), [0, 5, 18, 40][pick(4)], inter, { hsnCode: [null, '1512', '0902'][pick(3)], unit: ['KG', 'PCS', 'X'][pick(3)], exempt: pick(2) === 0 }));
        const d = doc(`B${i}`, lines, { gstin: pick(3) === 0 ? '32AAAFA1234A1ZN' : null, place: inter ? '32' : null });
        docs.push(d);
        if (pick(3) === 0) docs.push(backOf(d, `C${i}`, lines.slice(0, 1)));
      }
      const t = gstr1(docs, '33');
      const nil = (registered: boolean) => t.nil.filter((n) => n.registered === registered).reduce((n, r) => n + r.nilPaise + r.exemptPaise, 0);
      const net = (sold: TaxSums[], back: TaxSums[], zero: number) => plus(sold).map((v, i) => v - plus(back)[i] + (i === 0 ? zero : 0));
      expect(plus(t.hsn.filter((h) => h.registered))).toEqual(net(t.b2b, t.cdnr, nil(true)));
      expect(plus(t.hsn.filter((h) => !h.registered))).toEqual(net([...t.b2cl, ...t.b2cs], t.cdnur, nil(false)));
      const signed = docs.flatMap((d) => d.lines.map((l) => (d.against ? -1 : 1) * l.totalPaise)).reduce((a, b) => a + b, 0);
      expect(t.hsn.reduce((n, h) => n + h.valuePaise, 0)).toBe(signed);
    }
  });
});
