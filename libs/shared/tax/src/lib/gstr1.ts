/**
 * What a shop sold in a period, in the tables of FORM GSTR-1 (rule 59(4) of the CGST Rules and the GST portal's own
 * manual, read 2026-12-31; RC-106). Pure: documents in, tables out, all in paise. Credit notes count with a minus where
 * the form asks for net figures, and stand by themselves where it lists them.
 */
export interface OutLine {
  hsnCode: string | null;
  unit: string;
  qtyMilli: number;
  ratePercent: number;
  /** At 0%: exempt by notification, and not merely nil rated. */
  exempt: boolean;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  totalPaise: number;
}

export interface OutDoc {
  number: string;
  /** YYYY-MM-DD. */
  date: string;
  gstin: string | null;
  buyer: string | null;
  /** The State the goods went to, where that is not the shop's own. */
  place: string | null;
  grandPaise: number;
  /** For a credit note: the bill it lowers. */
  against: { number: string; date: string; grandPaise: number } | null;
  lines: readonly OutLine[];
}

export interface TaxSums {
  taxablePaise: number;
  igstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  cessPaise: number;
}
export interface DocRow extends TaxSums {
  gstin: string | null;
  buyer: string | null;
  number: string;
  date: string;
  valuePaise: number;
  place: string;
  ratePercent: number;
  against: { number: string; date: string } | null;
}
export interface PlaceRow extends TaxSums { place: string; interState: boolean; ratePercent: number }
export interface NilRow { interState: boolean; registered: boolean; nilPaise: number; exemptPaise: number }
export interface HsnRow extends TaxSums { registered: boolean; hsnCode: string | null; uqc: string; ratePercent: number; qtyMilli: number; valuePaise: number }

export interface Gstr1 {
  b2b: DocRow[];
  b2cl: DocRow[];
  b2cs: PlaceRow[];
  cdnr: DocRow[];
  cdnur: DocRow[];
  nil: NilRow[];
  hsn: HsnRow[];
}

/** Above this value a sale to another State is listed bill by bill also where the buyer has no GSTIN: rule 59(4)(a)(ii). */
const LARGE: ReadonlyArray<{ from: string; abovePaise: number }> = [
  { from: '2024-08-01', abovePaise: 1_00_000_00 },
  { from: '2017-07-01', abovePaise: 2_50_000_00 },
];
export const largeAbovePaise = (date: string): number => (LARGE.find((l) => l.from <= date) ?? LARGE[LARGE.length - 1]).abovePaise;

/** Our units in the codes the portals take (einvoice1.gst.gov.in/Others/MasterCodes); whatever a shop named itself is OTH. */
const UQC: Readonly<Record<string, string>> = { PCS: 'PCS', KG: 'KGS', G: 'GMS', L: 'LTR', ML: 'MLT', PKT: 'PAC', BOX: 'BOX', DOZ: 'DOZ', M: 'MTR', BAG: 'BAG' };
export const uqcOf = (unit: string): string => UQC[unit.toUpperCase()] ?? 'OTH';

const zero = (): TaxSums => ({ taxablePaise: 0, igstPaise: 0, cgstPaise: 0, sgstPaise: 0, cessPaise: 0 });
function add(to: TaxSums, l: TaxSums, sign: 1 | -1): void {
  to.taxablePaise += sign * l.taxablePaise;
  to.igstPaise += sign * l.igstPaise;
  to.cgstPaise += sign * l.cgstPaise;
  to.sgstPaise += sign * l.sgstPaise;
  to.cessPaise += sign * l.cessPaise;
}
const by = <T>(...keys: Array<(row: T) => string | number>) => (a: T, b: T) => {
  for (const k of keys) { const x = k(a), y = k(b); if (x !== y) return x < y ? -1 : 1; }
  return 0;
};
function entry<T>(map: Map<string, T>, key: string, make: () => T): T {
  let found = map.get(key);
  if (!found) map.set(key, (found = make()));
  return found;
}

export function gstr1(docs: readonly OutDoc[], shopState: string): Gstr1 {
  const out: Gstr1 = { b2b: [], b2cl: [], b2cs: [], cdnr: [], cdnur: [], nil: [], hsn: [] };
  const places = new Map<string, PlaceRow>(), nils = new Map<string, NilRow>(), hsns = new Map<string, HsnRow>();

  for (const d of docs) {
    const sign = d.against ? -1 : 1;
    const registered = d.gstin !== null, interState = d.place !== null, place = d.place ?? shopState;
    // A credit note goes where the bill it lowers went.
    const bill = d.against ?? d;
    const large = !registered && interState && bill.grandPaise > largeAbovePaise(bill.date);
    const listed = registered ? (d.against ? out.cdnr : out.b2b) : large ? (d.against ? out.cdnur : out.b2cl) : null;
    const rates = new Map<string, DocRow>();

    for (const l of d.lines) {
      if (l.ratePercent === 0) {
        const n = entry(nils, `${interState}|${registered}`, () => ({ interState, registered, nilPaise: 0, exemptPaise: 0 }));
        n[l.exempt ? 'exemptPaise' : 'nilPaise'] += sign * l.taxablePaise;
      } else if (listed) {
        add(entry(rates, `${l.ratePercent}`, () => ({ gstin: d.gstin, buyer: d.buyer, number: d.number, date: d.date, valuePaise: d.grandPaise, place, ratePercent: l.ratePercent, against: d.against && { number: d.against.number, date: d.against.date }, ...zero() })), l, 1);
      } else {
        add(entry(places, `${place}|${l.ratePercent}`, () => ({ place, interState, ratePercent: l.ratePercent, ...zero() })), l, sign);
      }
      const uqc = uqcOf(l.unit);
      const h = entry(hsns, `${registered}|${l.hsnCode}|${uqc}|${l.ratePercent}`, () => ({ registered, hsnCode: l.hsnCode, uqc, ratePercent: l.ratePercent, qtyMilli: 0, valuePaise: 0, ...zero() }));
      add(h, l, sign);
      h.qtyMilli += sign * l.qtyMilli;
      h.valuePaise += sign * l.totalPaise;
    }
    listed?.push(...[...rates.values()].sort(by((r) => r.ratePercent)));
  }

  const order = by<DocRow>((r) => r.gstin ?? '', (r) => r.date, (r) => r.number, (r) => r.ratePercent);
  for (const t of [out.b2b, out.b2cl, out.cdnr, out.cdnur]) t.sort(order);
  out.b2cs = [...places.values()].sort(by((r) => (r.interState ? 1 : 0), (r) => r.place, (r) => r.ratePercent));
  out.nil = [...nils.values()].sort(by((r) => (r.interState ? 0 : 1), (r) => (r.registered ? 0 : 1)));
  out.hsn = [...hsns.values()].sort(by((r) => (r.registered ? 0 : 1), (r) => r.hsnCode ?? '', (r) => r.ratePercent, (r) => r.uqc));
  return out;
}
