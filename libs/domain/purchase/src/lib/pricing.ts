/**
 * The arithmetic of a purchase (WSO-038, ADR-015), as pure functions shared by
 * the API and its tests. No tax rate lives here: the rate of an item on the
 * day of the bill comes from the schedule in the database. Money is worked in
 * integer paise so that totals never drift by a paisa.
 */
import { splitGst, taxableFromInclusive, toPaise, toRupees } from '@webshopify-one/tax';

export type GstScheme = 'regular' | 'composition' | 'unregistered';
export type TaxTreatment = 'gst' | 'none';

/** India's financial year of a calendar date (YYYY-MM-DD), April to March, written "2026-27". */
export function financialYear(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`date must be YYYY-MM-DD, got ${date}`);
  const year = Number(match[1]);
  const start = Number(match[2]) >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** A bill carries tax lines when the supplier is a regular GST taxpayer; a composition or unregistered supplier's bill has none. */
export function defaultTaxTreatment(supplierScheme: GstScheme): TaxTreatment {
  return supplierScheme === 'regular' ? 'gst' : 'none';
}

export interface LineInput {
  qty: number;
  /** Price of one unit as the supplier's bill states it. */
  unitCost: number;
  /** Rupees taken off the line. */
  discount: number;
  ratePercent: number;
  cessPercent: number;
}

export interface BillTerms {
  taxTreatment: TaxTreatment;
  /** The bill's prices already contain the tax. */
  pricesIncludeTax: boolean;
  /** Supplier and branch are in different States: IGST instead of CGST and SGST. */
  interState: boolean;
}

export interface LineAmounts {
  /** Quantity times price, before the discount. */
  gross: number;
  discount: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  lineTotal: number;
}

export type LineError = 'qty' | 'unitCost' | 'discount';

/** The amounts of one purchase line, or the field that makes it impossible. */
export function priceLine(line: LineInput, terms: BillTerms): LineAmounts | { error: LineError } {
  if (!Number.isFinite(line.qty) || line.qty <= 0) return { error: 'qty' };
  if (!Number.isFinite(line.unitCost) || line.unitCost < 0) return { error: 'unitCost' };
  const grossPaise = Math.round(line.qty * line.unitCost * 100 + Number.EPSILON);
  const discountPaise = toPaise(line.discount);
  if (!Number.isFinite(line.discount) || discountPaise < 0 || discountPaise > grossPaise) return { error: 'discount' };
  const netPaise = grossPaise - discountPaise;
  const base = { gross: toRupees(grossPaise), discount: toRupees(discountPaise) };
  if (terms.taxTreatment === 'none') {
    return { ...base, taxableValue: toRupees(netPaise), cgst: 0, sgst: 0, igst: 0, cess: 0, lineTotal: toRupees(netPaise) };
  }
  if (!terms.pricesIncludeTax) {
    const split = splitGst(toRupees(netPaise), line.ratePercent, line.cessPercent, terms.interState);
    return { ...base, taxableValue: split.taxableValue, cgst: split.cgst, sgst: split.sgst, igst: split.igst, cess: split.cess, lineTotal: split.total };
  }
  // The price holds the tax: what was paid is fixed, and the taxable value is what is left after the tax.
  const split = splitGst(taxableFromInclusive(toRupees(netPaise), line.ratePercent, line.cessPercent), line.ratePercent, line.cessPercent, terms.interState);
  const taxPaise = toPaise(split.cgst) + toPaise(split.sgst) + toPaise(split.igst) + toPaise(split.cess);
  return { ...base, taxableValue: toRupees(netPaise - taxPaise), cgst: split.cgst, sgst: split.sgst, igst: split.igst, cess: split.cess, lineTotal: toRupees(netPaise) };
}

export interface BillTotals {
  grossValue: number;
  discountTotal: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  roundOff: number;
  grandTotal: number;
}

/** A bill's totals: the sums of its lines, and the grand total after the supplier's round-off. */
export function billTotals(lines: readonly LineAmounts[], roundOff = 0): BillTotals {
  const sum = (pick: (l: LineAmounts) => number) => lines.reduce((paise, l) => paise + toPaise(pick(l)), 0);
  const taxable = sum((l) => l.taxableValue);
  const cgst = sum((l) => l.cgst);
  const sgst = sum((l) => l.sgst);
  const igst = sum((l) => l.igst);
  const cess = sum((l) => l.cess);
  const round = toPaise(roundOff);
  return {
    grossValue: toRupees(sum((l) => l.gross)),
    discountTotal: toRupees(sum((l) => l.discount)),
    taxableValue: toRupees(taxable),
    cgst: toRupees(cgst),
    sgst: toRupees(sgst),
    igst: toRupees(igst),
    cess: toRupees(cess),
    roundOff: toRupees(round),
    grandTotal: toRupees(sum((l) => l.lineTotal) + round),
  };
}

/**
 * What one unit cost the shop (ADR-015). A regular GST taxpayer can take
 * credit for the tax on a tax invoice, so its stock is valued without that
 * tax. A composition taxpayer cannot take input credit (Compliance-Requirements
 * §1.3) and an unregistered shop is outside GST: for both, the tax is part of
 * the cost. Rounded to four decimals, as unit prices are stored.
 */
export function stockUnitCost(amounts: LineAmounts, qty: number, shopScheme: GstScheme): number {
  const value = shopScheme === 'regular' ? amounts.taxableValue : amounts.lineTotal;
  return Math.round((value / qty) * 10000 + Number.EPSILON) / 10000;
}

export interface Returnable {
  qty: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  lineTotal: number;
}

export type ReturnAmounts = Omit<Returnable, 'qty'>;

/**
 * The amounts of sending `qty` of a received line back. Each amount is the
 * line's own, in proportion to the quantity; the last piece to go takes
 * whatever is left, so that a line returned in several parts adds up to the
 * line exactly.
 */
export function planReturn(line: Returnable, returnedSoFar: Returnable, qty: number): ReturnAmounts | { error: 'qty' } {
  const left = Math.round((line.qty - returnedSoFar.qty) * 1000) / 1000;
  if (!Number.isFinite(qty) || qty <= 0 || qty > left + 1e-9) return { error: 'qty' };
  const last = Math.abs(qty - left) < 1e-9;
  const part = (whole: number, gone: number): number => {
    if (last) return toRupees(toPaise(whole) - toPaise(gone));
    return toRupees(Math.round((toPaise(whole) * qty) / line.qty));
  };
  const amounts = {
    taxableValue: part(line.taxableValue, returnedSoFar.taxableValue),
    cgst: part(line.cgst, returnedSoFar.cgst),
    sgst: part(line.sgst, returnedSoFar.sgst),
    igst: part(line.igst, returnedSoFar.igst),
    cess: part(line.cess, returnedSoFar.cess),
  };
  const lineTotal = last
    ? toRupees(toPaise(line.lineTotal) - toPaise(returnedSoFar.lineTotal))
    : toRupees(toPaise(amounts.taxableValue) + toPaise(amounts.cgst) + toPaise(amounts.sgst) + toPaise(amounts.igst) + toPaise(amounts.cess));
  return { ...amounts, lineTotal };
}

export type LedgerEntryType = 'opening' | 'bill' | 'payment' | 'return' | 'cancellation' | 'adjustment';

/**
 * The signed amount a ledger row carries: a bill adds to what the shop owes;
 * a payment, a return and the cancellation of a bill take from it. Opening
 * balances and adjustments are signed by the person who enters them.
 */
export function ledgerAmount(type: LedgerEntryType, amount: number): number {
  if (type === 'bill') return Math.abs(amount);
  if (type === 'payment' || type === 'return' || type === 'cancellation') return -Math.abs(amount);
  return amount;
}

/** What the shop owes a supplier: the sum of the supplier's ledger rows (AC-PUR-003). Negative means the supplier holds an advance. */
export function supplierDues(entries: ReadonlyArray<{ amount: number }>): number {
  return toRupees(entries.reduce((paise, e) => paise + toPaise(e.amount), 0));
}
