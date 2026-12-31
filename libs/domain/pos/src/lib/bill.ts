/** What a bill comes to and how it is numbered. Pure; money is in whole paise, quantities in thousandths of a unit. */

/** Tax invoice, bill of supply, both in one (rule 46A), cash memo of an unregistered shop. */
export type BillType = 'I' | 'B' | 'M' | 'S';

/** How the shop stands under GST. Only a regular taxpayer collects tax (CGST Act, sections 10(4) and 32). */
export type TaxMode = 'regular' | 'composition' | 'unregistered';

/** Who sells, as a bill must say it (rule 46(a), rule 49(a)). Kept with every bill: a bill prints again as it was. */
export interface Shop {
  name: string;
  nameTa: string | null;
  address: string;
  state: string;
  stateCode: string;
  phone: string | null;
  taxMode: TaxMode;
  gstin: string | null;
  fssai: string | null;
  /** Digits of the HSN code to print, by turnover (Notification 78/2020); 0 prints none. */
  hsnDigits: 0 | 4 | 6 | 8;
  /** Not a shop: every receipt says so. */
  test?: boolean;
}

export interface Recipient {
  name: string;
  address: string;
  state: string;
  stateCode: string;
  /** A buyer registered under GST (rules 46(d) and 49(d)). */
  gstin?: string;
}

/** Where goods are supplied, when that is another State than the shop's (IGST Act, sections 7 and 10). */
export interface Place {
  state: string;
  stateCode: string;
}

export interface BillLineInput {
  variantId: string;
  name: string;
  nameTa: string | null;
  unit: string;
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
  /** CGST and SGST within the State, IGST to another one; never both. */
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  totalPaise: number;
}

export interface Payment {
  mode: 'cash' | 'upi' | 'card' | 'kadan';
  amountPaise: number;
  /** Cash handed over, where it was more than the amount; the rest was given back. */
  tenderedPaise?: number;
  /** A UPI payment taken on the shop's own printed QR, not yet seen in the bank (Offline-Sync §9). */
  unverified?: boolean;
}

export type BillProblem = 'NO_LINES' | 'QTY' | 'PRICE' | 'DISCOUNT' | 'ABOVE_MRP' | 'PAYMENT' | 'PAYMENT_TOTAL' | 'DATE' | 'TAX' | 'RECIPIENT' | 'OTHER_STATE' | 'GSTIN' | 'HSN';

export interface BillTotals {
  lines: BillLine[];
  taxablePaise: number;
  /** CGST and SGST within the State, IGST to another one; never both. */
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  roundOffPaise: number;
  grandPaise: number;
}

const whole = (n: number) => Number.isSafeInteger(n);

/**
 * One line from its tax-inclusive price. CGST and SGST are equal to the paisa, as an invoice shows them, and the taxable
 * value is what is left, so that the parts always add up to what the buyer pays.
 */
export function priceBillLine(line: BillLineInput, interState = false): BillLine {
  const totalPaise = Math.round((line.qtyMilli * line.pricePaise) / 1000) - line.discountPaise;
  const base = (totalPaise * 100) / (100 + line.ratePercent + line.cessPercent);
  const igstPaise = interState ? Math.round((base * line.ratePercent) / 100) : 0;
  const half = interState ? 0 : Math.round((base * line.ratePercent) / 200);
  const cessPaise = Math.round((base * line.cessPercent) / 100);
  return { ...line, taxablePaise: totalPaise - 2 * half - igstPaise - cessPaise, cgstPaise: half, sgstPaise: half, igstPaise, cessPaise, totalPaise };
}

export function billTotals(inputs: readonly BillLineInput[], roundToRupee: boolean, interState = false): BillTotals {
  const lines = inputs.map((l) => priceBillLine(l, interState));
  const sum = (key: 'taxablePaise' | 'cgstPaise' | 'sgstPaise' | 'igstPaise' | 'cessPaise' | 'totalPaise') => lines.reduce((n, l) => n + l[key], 0);
  const total = sum('totalPaise');
  const grandPaise = roundToRupee ? Math.round(total / 100) * 100 : total;
  return { lines, taxablePaise: sum('taxablePaise'), cgstPaise: sum('cgstPaise'), sgstPaise: sum('sgstPaise'), igstPaise: sum('igstPaise'), cessPaise: sum('cessPaise'), roundOffPaise: grandPaise - total, grandPaise };
}

// ---- discounts: given with the sale and shown on the bill, so they lower its value (CGST Act, section 15(3)(a)) ----

/** A discount as it was given: hundredths of a percent, or an amount. */
export type Off = { percent: number } | { paise: number };

const grossOf = (l: BillLineInput) => Math.round((l.qtyMilli * l.pricePaise) / 1000);
/** Never more than there is to take it from. */
const offOf = (paise: number, off: Off | null) => (off === null ? 0 : Math.min(paise, 'percent' in off ? Math.round((paise * off.percent) / 10_000) : off.paise));

/**
 * The lines with their discounts in paise: each its own, and its share of the one on the whole bill. That share goes by what
 * is left of the line, so every rate of tax gives up its part, and the shares make the whole to the paisa.
 */
export function discounted(lines: readonly BillLineInput[], offs: ReadonlyArray<Off | null>, whole: Off | null): BillLineInput[] {
  const own = lines.map((l, i) => offOf(grossOf(l), offs[i] ?? null));
  const left = lines.map((l, i) => grossOf(l) - own[i]);
  const sum = left.reduce((a, b) => a + b, 0);
  const cut = offOf(sum, whole);
  if (cut === 0) return lines.map((l, i) => ({ ...l, discountPaise: own[i] }));
  const parts = left.map((x) => ({ share: Number((BigInt(cut) * BigInt(x)) / BigInt(sum)), rest: Number((BigInt(cut) * BigInt(x)) % BigInt(sum)) }));
  let missing = cut - parts.reduce((n, p) => n + p.share, 0);
  for (const p of [...parts].sort((a, b) => b.rest - a.rest)) if (missing > 0) [p.share, missing] = [p.share + 1, missing - 1];
  return lines.map((l, i) => ({ ...l, discountPaise: own[i] + parts[i].share }));
}

/** Is more taken off than the shop lets its counter give? Neither a line of its own nor all together may go beyond. */
export function tooMuchOff(lines: readonly BillLineInput[], offs: ReadonlyArray<Off | null>, whole: Off | null, limitPercent: number): boolean {
  const most = (paise: number) => Math.ceil((paise * limitPercent) / 100);
  if (lines.some((l, i) => offOf(grossOf(l), offs[i] ?? null) > most(grossOf(l)))) return true;
  return discounted(lines, offs, whole).reduce((n, l) => n + l.discountPaise, 0) > most(lines.reduce((n, l) => n + grossOf(l), 0));
}

/** The tax a shop may ask for: none, unless it is a regular taxpayer. */
export function taxAsked<T extends { ratePercent: number; cessPercent: number }>(mode: TaxMode, item: T): T {
  return mode === 'regular' ? item : { ...item, ratePercent: 0, cessPercent: 0 };
}

const taxed = (l: BillLineInput) => l.ratePercent > 0 || l.cessPercent > 0;

/**
 * A document that needs an e-invoice number where the seller's turnover asks for them (rule 48(4)): taxed goods to a buyer
 * with a GSTIN, sold or returned. Goods without tax go on a bill of supply, which needs none.
 */
export const forEInvoice = (recipient: Pick<Recipient, 'gstin'> | null, lines: readonly Pick<BillLineInput, 'ratePercent' | 'cessPercent'>[]): boolean => recipient?.gstin !== undefined && lines.some((l) => l.ratePercent > 0 || l.cessPercent > 0);

/** Which document the law asks for: rules 46, 46A and 49. Goods at a nil rate are exempt supplies (section 2(47)). */
export function billTypeFor(mode: TaxMode, lines: readonly BillLineInput[]): BillType {
  if (mode === 'unregistered') return 'S';
  if (mode === 'composition' || !lines.some(taxed)) return 'B';
  return lines.every(taxed) ? 'I' : 'M';
}

/** From this taxable value on, a bill names an unregistered buyer, with address and State (rule 46(e)). */
export const RECIPIENT_FROM_PAISE = 50_000_00;

/** Must this bill name its buyer? Goods without tax do not count. */
export function needsRecipient(lines: readonly BillLineInput[]): boolean {
  return lines.filter(taxed).reduce((n, l) => n + priceBillLine(l).taxablePaise, 0) >= RECIPIENT_FROM_PAISE;
}

/** Words on one line, without what a screen or a printer would take for a command. */
export const oneLine = (text: string) => text.normalize('NFC').replace(/[\p{Cc}\s]+/gu, ' ').trim();

/** Can this be a name or an address? It has a letter in it: a barcode scanned into the field has none. */
export const isWords = (text: string) => /\p{L}/u.test(text) && text.length <= 200;

/** Has it the form of a GSTIN? */
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/**
 * What the kind of document forbids or asks for. `place` is there when the goods go to another State:
 *  - a buyer without registration is supplied in the State of the address on the bill (IGST Act, section 10(1)(ca));
 *  - a registered one where the goods' way ends, whoever carries them (section 10(1)(a));
 *  - only a regular taxpayer may supply another State (CGST Act, sections 10(2)(c) and 24(i)).
 */
export function documentProblems(type: BillType, lines: readonly BillLineInput[], recipient: Recipient | null, shop: Pick<Shop, 'stateCode' | 'taxMode'>, place: Place | null = null): BillProblem[] {
  const out: BillProblem[] = [];
  const registered = recipient?.gstin !== undefined;
  if ((type === 'B' || type === 'S') && lines.some(taxed)) out.push('TAX');
  if (place && (place.stateCode === shop.stateCode || shop.taxMode !== 'regular' || !recipient)) out.push('OTHER_STATE');
  else if (recipient && !registered && recipient.stateCode !== (place?.stateCode ?? shop.stateCode)) out.push('OTHER_STATE');
  if (registered && !(GSTIN.test(recipient.gstin ?? '') && recipient.gstin?.slice(0, 2) === recipient.stateCode)) out.push('GSTIN');
  // A business claims its credit by HSN: the code may be left out for buyers without registration only (Notification 78/2020).
  if (registered && shop.taxMode === 'regular' && lines.some((l) => taxed(l) && !/^\d{4,8}$/.test(l.hsnCode ?? ''))) out.push('HSN');
  if ((registered || needsRecipient(lines)) && !(recipient && [recipient.name, recipient.address, recipient.state, recipient.stateCode].every((s) => s.trim()))) out.push('RECIPIENT');
  return out;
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
  if (payments.some((p) => !whole(p.amountPaise) || p.amountPaise <= 0 || (p.tenderedPaise !== undefined && (p.mode !== 'cash' || !whole(p.tenderedPaise) || p.tenderedPaise < p.amountPaise)))) out.add('PAYMENT');
  if (out.size === 0 && payments.reduce((n, p) => n + p.amountPaise, 0) !== billTotals(lines, roundToRupee).grandPaise) out.add('PAYMENT_TOTAL');
  return [...out];
}

/** The last two digits of the year in which the financial year of a date ends: 31 March 2027 is 27, 1 April 2027 is 28. */
export function financialYear(date: string): string {
  const [year, month] = date.split('-').map(Number);
  return String((month >= 4 ? year + 1 : year) % 100).padStart(2, '0');
}

/** `INR2/28/000417`: type, branch and counter, financial year, number. At most sixteen characters (rule 46(b)). */
export function billNumber(type: BillType | 'C' | 'R', branch: string, counter: string, fy: string, sequence: number): string {
  if (!/^[A-Z0-9]{2,3}$/.test(branch) || !/^[A-Z0-9]{1,2}$/.test(counter)) throw new Error(`not a branch and a counter: ${branch} ${counter}`);
  if (!whole(sequence) || sequence < 1 || sequence > 999_999) throw new Error(`no bill number left in this series: ${sequence}`);
  return `${type}${branch}${counter}/${fy}/${String(sequence).padStart(6, '0')}`;
}
