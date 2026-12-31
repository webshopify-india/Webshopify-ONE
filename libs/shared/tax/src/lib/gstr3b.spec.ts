import { gstr1, type OutDoc, type OutLine } from './gstr1';
import { gstr3b, type InwardDoc } from './gstr3b';

const line = (taxablePaise: number, ratePercent: number, inter: boolean): OutLine => {
  const half = (taxablePaise * ratePercent) / 200;
  return { hsnCode: '1512', unit: 'PCS', qtyMilli: 1_000, ratePercent, exempt: false, taxablePaise, cgstPaise: inter ? 0 : half, sgstPaise: inter ? 0 : half, igstPaise: inter ? half * 2 : 0, cessPaise: 0, totalPaise: taxablePaise + half * 2 };
};
const sale = (number: string, over: Partial<OutDoc>, ...lines: OutLine[]): OutDoc => ({ number, date: '2026-12-10', gstin: null, buyer: null, place: null, grandPaise: lines.reduce((n, l) => n + l.totalPaise, 0), against: null, lines, ...over });
const bought = (taxablePaise: number, tax: number, over: Partial<InwardDoc> = {}): InwardDoc => ({ gstin: '33AABCB1234D1Z9', interState: false, untaxedPaise: 0, back: false, taxablePaise, cgstPaise: tax, sgstPaise: tax, igstPaise: 0, cessPaise: 0, ...over });

describe('the summary of GSTR-3B', () => {
  it('takes the sales from the tables of GSTR-1, less all credit notes, and goods without tax by themselves', () => {
    const firm = sale('A', { gstin: '33AAAAA0000A1Z0' }, line(10_000, 18, false), line(500, 0, false)), small = sale('B', {}, line(20_000, 18, false));
    const s = gstr3b(gstr1([firm, small, sale('C', { gstin: firm.gstin, against: firm }, line(1_000, 18, false)), sale('D', { against: small }, line(2_000, 18, false))], '33'), []);
    expect([s.outward, s.untaxedPaise, s.interState]).toEqual([{ taxablePaise: 27_000, igstPaise: 0, cgstPaise: 2_430, sgstPaise: 2_430, cessPaise: 0 }, 500, []]);
  });

  it('names the sales to buyers without a GSTIN in other States by State, large and small together, less returns', () => {
    const large = sale('L', { place: '32' }, line(2_00_000_00, 18, true));
    const s = gstr3b(gstr1([large, sale('S', { place: '32' }, line(10_000, 18, true)), sale('K', { place: '29' }, line(1_000, 18, true)), sale('F', { place: '32', gstin: '32AAAFA1234A1ZN' }, line(7_000, 18, true)), sale('N', { place: '32', against: large }, line(1_00_000, 18, true))], '33'), []);
    expect(s.interState).toEqual([{ place: '29', taxablePaise: 1_000, igstPaise: 180 }, { place: '32', taxablePaise: 1_99_10_000, igstPaise: 35_83_800 }]);
  });

  it('counts as credit the tax of suppliers with a GSTIN only, less what went back, and keeps goods without tax apart', () => {
    const s = gstr3b(gstr1([], '33'), [
      bought(10_000, 900), bought(5_000, 0, { cgstPaise: 100, sgstPaise: 100, untaxedPaise: 1_000 }), bought(2_000, 180, { back: true }),
      bought(3_000, 0, { igstPaise: 540, interState: true }), bought(4_000, 0, { untaxedPaise: 4_000, interState: true }), bought(9_000, 810, { gstin: null }), bought(500, 0, { untaxedPaise: 500, gstin: null }),
    ]);
    expect(s.credit).toEqual({ taxablePaise: 15_000, igstPaise: 540, cgstPaise: 820, sgstPaise: 820, cessPaise: 0 });
    expect(s.inwardUntaxed).toEqual({ interStatePaise: 4_000, intraStatePaise: 1_000 });
  });
});
