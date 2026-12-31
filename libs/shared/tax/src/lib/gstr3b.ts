import type { Gstr1, TaxSums } from './gstr1';

/**
 * The summary of FORM GSTR-3B as far as a shop's own books can say it (GST portal manual on GSTR-3B, read 2026-12-31;
 * RC-107). The portal fills the sales side from GSTR-1 and the credit from GSTR-2B: these figures are there to be
 * compared with it. Pure, in paise; a month with more returns than sales is negative here, where the portal writes zero.
 */
export interface InwardDoc extends TaxSums {
  /** The supplier's; without one there is no credit (section 16(2)(a) of the CGST Act). */
  gstin: string | null;
  interState: boolean;
  /** Of the value, what bore no tax: goods at 0%, or a whole bill of supply. */
  untaxedPaise: number;
  /** Goods that went back to the supplier. */
  back: boolean;
}
export interface Gstr3b {
  /** 3.1(a) */
  outward: TaxSums;
  /** 3.1(c) */
  untaxedPaise: number;
  /** 3.2: to buyers without a GSTIN in other States. */
  interState: Array<{ place: string; taxablePaise: number; igstPaise: number }>;
  /** 4(A)(5), before anything that has to be given up. */
  credit: TaxSums;
  /** 5: bought without tax from suppliers with a GSTIN. */
  inwardUntaxed: { interStatePaise: number; intraStatePaise: number };
}

export function gstr3b(sales: Gstr1, inward: readonly InwardDoc[]): Gstr3b {
  const total = (...parts: Array<[1 | -1, readonly TaxSums[]]>): TaxSums => {
    const out: TaxSums = { taxablePaise: 0, igstPaise: 0, cgstPaise: 0, sgstPaise: 0, cessPaise: 0 };
    for (const [sign, rows] of parts) for (const r of rows) for (const k of Object.keys(out) as Array<keyof TaxSums>) out[k] += sign * r[k];
    return out;
  };
  const places = new Map<string, { place: string; taxablePaise: number; igstPaise: number }>();
  const put = (sign: 1 | -1, rows: ReadonlyArray<TaxSums & { place: string }>) => {
    for (const r of rows) {
      const p = places.get(r.place) ?? { place: r.place, taxablePaise: 0, igstPaise: 0 };
      p.taxablePaise += sign * r.taxablePaise;
      p.igstPaise += sign * r.igstPaise;
      places.set(r.place, p);
    }
  };
  put(1, sales.b2cl);
  put(1, sales.b2cs.filter((r) => r.interState));
  put(-1, sales.cdnur);

  const known = inward.filter((d) => d.gstin !== null);
  const taxed = (back: boolean) => known.filter((d) => d.back === back).map((d) => ({ ...d, taxablePaise: d.taxablePaise - d.untaxedPaise }));
  const untaxed = (inter: boolean) => known.filter((d) => d.interState === inter).reduce((n, d) => n + (d.back ? -1 : 1) * d.untaxedPaise, 0);
  return {
    outward: total([1, sales.b2b], [1, sales.b2cl], [1, sales.b2cs], [-1, sales.cdnr], [-1, sales.cdnur]),
    untaxedPaise: sales.nil.reduce((n, r) => n + r.nilPaise + r.exemptPaise, 0),
    interState: [...places.values()].sort((a, b) => (a.place < b.place ? -1 : 1)),
    credit: total([1, taxed(false)], [-1, taxed(true)]),
    inwardUntaxed: { interStatePaise: untaxed(true), intraStatePaise: untaxed(false) },
  };
}
