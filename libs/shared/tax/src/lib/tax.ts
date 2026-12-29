/**
 * GST arithmetic shared by the API, the POS and reports. Pure functions, no
 * rates inside: the schedule lives in the database (tax.tax_class and
 * tax.tax_rate, effective-dated; Database-Design §tax). Money is handled in
 * paise as integers so totals never drift by a paisa.
 */

export interface TaxRateRow {
  taxClassCode: string;
  ratePercent: number;
  cessPercent: number;
  /** YYYY-MM-DD, inclusive. */
  effectiveFrom: string;
  /** YYYY-MM-DD, inclusive; null means open-ended. */
  effectiveTo: string | null;
}

/** The rate row of a tax class in force on a calendar date (YYYY-MM-DD), or undefined when none covers it. */
export function rateOn(rows: readonly TaxRateRow[], taxClassCode: string, date: string): TaxRateRow | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`date must be YYYY-MM-DD, got ${date}`);
  return rows
    .filter((r) => r.taxClassCode === taxClassCode && r.effectiveFrom <= date && (r.effectiveTo === null || date <= r.effectiveTo))
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
}

/** Rupees to integer paise, rounding half up at the third decimal. */
export function toPaise(rupees: number): number {
  return Math.round((rupees + Number.EPSILON) * 100);
}

/** Integer paise to rupees with two decimals. */
export function toRupees(paise: number): number {
  return paise / 100;
}

/** Round rupees to the paisa, half up, without binary drift (1.005 → 1.01). */
export function roundMoney(rupees: number): number {
  return toRupees(toPaise(rupees));
}

export interface GstSplit {
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  total: number;
}

/**
 * Split GST on a taxable value. Intra-state supplies carry CGST and SGST at
 * half the rate each; inter-state supplies carry IGST at the full rate. Each
 * component is rounded to the paisa; CGST and SGST are rounded separately,
 * as invoices show them separately (CGST Act s.170 rounds the tax payable).
 */
export function splitGst(taxableValue: number, ratePercent: number, cessPercent: number, interState: boolean): GstSplit {
  const taxablePaise = toPaise(taxableValue);
  const cess = Math.round((taxablePaise * cessPercent) / 100);
  if (interState) {
    const igst = Math.round((taxablePaise * ratePercent) / 100);
    return { taxableValue: toRupees(taxablePaise), cgst: 0, sgst: 0, igst: toRupees(igst), cess: toRupees(cess), total: toRupees(taxablePaise + igst + cess) };
  }
  const half = Math.round((taxablePaise * ratePercent) / 200);
  return { taxableValue: toRupees(taxablePaise), cgst: toRupees(half), sgst: toRupees(half), igst: 0, cess: toRupees(cess), total: toRupees(taxablePaise + half * 2 + cess) };
}

/**
 * Indian shelf prices are tax-inclusive (MRP). The taxable value of an
 * inclusive price: price × 100 / (100 + rate + cess), rounded to the paisa.
 */
export function taxableFromInclusive(inclusivePrice: number, ratePercent: number, cessPercent = 0): number {
  const paise = toPaise(inclusivePrice);
  return toRupees(Math.round((paise * 100) / (100 + ratePercent + cessPercent)));
}

/** HSN codes on invoices are 4, 6 or 8 digits (RC-031; Notification 78/2020). */
export function isValidHsn(code: string): boolean {
  return /^(\d{4}|\d{6}|\d{8})$/.test(code);
}

/** Digits of HSN required on invoices by aggregate turnover in the previous year (RC-031): 4 up to ₹5 crore, 6 above. */
export function hsnDigitsForTurnover(turnoverRupees: number): 4 | 6 {
  return turnoverRupees > 5_00_00_000 ? 6 : 4;
}
