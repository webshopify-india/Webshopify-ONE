/** What a bill comes to and how it is numbered. Pure; money is in whole paise, quantities in thousandths of a unit. */

/** Tax invoice, bill of supply, both in one (rule 46A), cash memo of an unregistered shop. */
export type BillType = 'I' | 'B' | 'M' | 'S';

export interface BillLineInput {
  variantId: string;
  name: string;
  hsnCode: string | null;
  /** Thousandths of the unit: 1.250 kg is 1250. */
  qtyMilli: number;
  /** Price of one unit, all taxes included. */
  pricePaise: number;
  /** The most one unit may be sold for; null for goods sold loose. */
  mrpPaise: number | null;
  discountPaise: number;
  ratePercent: number;
  cessPercent: number;
}

export interface BillLine extends BillLineInput {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  cessPaise: number;
  totalPaise: number;
}

export interface Payment {
  mode: 'cash' | 'upi' | 'card' | 'kadan';
  amountPaise: number;
  /** A UPI payment taken on the shop's own printed QR, not yet seen in the bank (Offline-Sync §9). */
  unverified?: boolean;
}

export type BillProblem = 'NO_LINES' | 'QTY' | 'PRICE' | 'DISCOUNT' | 'ABOVE_MRP' | 'PAYMENT' | 'PAYMENT_TOTAL' | 'DATE';

export interface BillTotals {
  lines: BillLine[];
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  cessPaise: number;
  roundOffPaise: number;
  grandPaise: number;
}

const whole = (n: number) => Number.isSafeInteger(n);

/**
 * One line from its tax-inclusive price. CGST and SGST are equal to the paisa, as an invoice shows them, and the taxable
 * value is what is left, so that the parts always add up to what the buyer pays.
 */
export function priceBillLine(line: BillLineInput): BillLine {
  const totalPaise = Math.round((line.qtyMilli * line.pricePaise) / 1000) - line.discountPaise;
  const base = (totalPaise * 100) / (100 + line.ratePercent + line.cessPercent);
  const half = Math.round((base * line.ratePercent) / 200);
  const cessPaise = Math.round((base * line.cessPercent) / 100);
  return { ...line, taxablePaise: totalPaise - 2 * half - cessPaise, cgstPaise: half, sgstPaise: half, cessPaise, totalPaise };
}

export function billTotals(inputs: readonly BillLineInput[], roundToRupee: boolean): BillTotals {
  const lines = inputs.map(priceBillLine);
  const sum = (key: 'taxablePaise' | 'cgstPaise' | 'sgstPaise' | 'cessPaise' | 'totalPaise') => lines.reduce((n, l) => n + l[key], 0);
  const total = sum('totalPaise');
  const grandPaise = roundToRupee ? Math.round(total / 100) * 100 : total;
  return { lines, taxablePaise: sum('taxablePaise'), cgstPaise: sum('cgstPaise'), sgstPaise: sum('sgstPaise'), cessPaise: sum('cessPaise'), roundOffPaise: grandPaise - total, grandPaise };
}

/** What stops a bill from being saved; the first of each kind. */
export function billProblems(lines: readonly BillLineInput[], payments: readonly Payment[], roundToRupee: boolean, billDate: string): BillProblem[] {
  const out = new Set<BillProblem>();
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(billDate)) out.add('DATE');
  if (lines.length === 0) out.add('NO_LINES');
  for (const l of lines) {
    if (!whole(l.qtyMilli) || l.qtyMilli <= 0) out.add('QTY');
    if (!whole(l.pricePaise) || l.pricePaise < 0) out.add('PRICE');
    // No retail dealer sells a packed commodity above the price on it (Packaged Commodities Rules, 18(2); AC-POS-016).
    if (l.mrpPaise !== null && l.pricePaise > l.mrpPaise) out.add('ABOVE_MRP');
    if (!whole(l.discountPaise) || l.discountPaise < 0 || l.discountPaise > Math.round((l.qtyMilli * l.pricePaise) / 1000)) out.add('DISCOUNT');
  }
  if (payments.some((p) => !whole(p.amountPaise) || p.amountPaise <= 0)) out.add('PAYMENT');
  if (out.size === 0 && payments.reduce((n, p) => n + p.amountPaise, 0) !== billTotals(lines, roundToRupee).grandPaise) out.add('PAYMENT_TOTAL');
  return [...out];
}

/** The last two digits of the year in which the financial year of a date ends: 31 March 2027 is 27, 1 April 2027 is 28. */
export function financialYear(date: string): string {
  const [year, month] = date.split('-').map(Number);
  return String((month >= 4 ? year + 1 : year) % 100).padStart(2, '0');
}

/** `IVNR2/28/000417`: type, branch and counter, financial year, number. At most sixteen characters (rule 46(b)). */
export function billNumber(type: BillType, branch: string, counter: string, fy: string, sequence: number): string {
  if (!/^[A-Z0-9]{2,3}$/.test(branch) || !/^[A-Z0-9]{1,2}$/.test(counter)) throw new Error(`not a branch and a counter: ${branch} ${counter}`);
  if (!whole(sequence) || sequence < 1 || sequence > 999_999) throw new Error(`no bill number left in this series: ${sequence}`);
  return `${type}${branch}${counter}/${fy}/${String(sequence).padStart(6, '0')}`;
}
