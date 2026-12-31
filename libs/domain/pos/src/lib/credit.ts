import { isWords, type BillLine, type BillTotals, type Payment, type Place, type Recipient } from './bill';

/**
 * Goods that come back (ADR-034, AC-POS-006). The bill stays as it is; a credit note says what came back, for what bill,
 * and what the buyer gets for it. Money is in whole paise, quantities in thousandths.
 */
export interface ReturnedLine {
  /** The line of the bill, counted from 1. */
  lineNo: number;
  qtyMilli: number;
}

export type CreditLine = BillLine & { lineNo: number };
export type CreditTotals = Omit<BillTotals, 'lines'> & { lines: CreditLine[] };
/** How the money goes back; `kadan`: not as money, the customer of the bill owes less. */
export type RefundMode = Payment['mode'];

export interface CreditNote extends CreditTotals {
  id: string;
  number: string;
  type: 'C';
  billDate: string;
  createdAt: string;
  against: { id: string; number: string; billDate: string };
  mode: RefundMode;
  reason: string;
  /** False: the goods cannot be sold again. */
  restock: boolean;
  recipient: Recipient | null;
  /** The other State the bill's goods were supplied in; null: the shop's own. */
  place: Place | null;
}

export type ReturnProblem = 'CUSTOMER' | 'BILL_GONE' | 'NOTHING' | 'QTY' | 'REASON' | 'RECIPIENT' | 'TOO_LATE';

/** What came back before, by line of the bill. */
export function returnedByLine(before: readonly ReturnedLine[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const l of before) out.set(l.lineNo, (out.get(l.lineNo) ?? 0) + l.qtyMilli);
  return out;
}

const PARTS = ['taxablePaise', 'cgstPaise', 'sgstPaise', 'igstPaise', 'cessPaise'] as const;

/**
 * What is given back for some lines of a bill, after what came back before. Each amount is the line's own share up to now
 * less its share up to then, so that all returns of a bill together are the bill to the paisa, in whatever pieces they
 * come. The rounding to the rupee goes the same way.
 */
export function creditOf(bill: Pick<BillTotals, 'lines' | 'grandPaise'>, before: readonly ReturnedLine[], wanted: readonly ReturnedLine[]): CreditTotals | ReturnProblem {
  if (wanted.length === 0) return 'NOTHING';
  if (new Set(wanted.map((w) => w.lineNo)).size !== wanted.length) return 'QTY';
  const was = returnedByLine(before);
  /** The share of a line's amount that belongs to so much of it. */
  const share = (amount: number, qty: number, of: number) => Number((BigInt(amount) * BigInt(qty) * BigInt(2) + BigInt(of)) / (BigInt(of) * BigInt(2)));
  const lines: CreditLine[] = [];
  for (const { lineNo, qtyMilli } of [...wanted].sort((a, b) => a.lineNo - b.lineNo)) {
    const sold = bill.lines[lineNo - 1];
    const from = was.get(lineNo) ?? 0;
    if (!sold || !Number.isSafeInteger(qtyMilli) || qtyMilli <= 0 || from + qtyMilli > sold.qtyMilli) return 'QTY';
    const part = (amount: number) => share(amount, from + qtyMilli, sold.qtyMilli) - share(amount, from, sold.qtyMilli);
    const [taxablePaise, cgstPaise, sgstPaise, igstPaise, cessPaise] = PARTS.map((k) => part(sold[k]));
    lines.push({ ...sold, lineNo, qtyMilli, discountPaise: 0, taxablePaise, cgstPaise, sgstPaise, igstPaise, cessPaise, totalPaise: taxablePaise + cgstPaise + sgstPaise + igstPaise + cessPaise });
  }
  const sum = (key: (typeof PARTS)[number] | 'totalPaise') => lines.reduce((n, l) => n + l[key], 0);
  const total = sum('totalPaise');
  // A bill in whole rupees is given back in whole rupees.
  const rounded = (paise: number) => (bill.grandPaise % 100 === 0 ? Math.round(paise / 100) * 100 : paise);
  const earlier = bill.lines.reduce((n, l, i) => n + PARTS.reduce((m, k) => m + share(l[k], was.get(i + 1) ?? 0, l.qtyMilli), 0), 0);
  const grandPaise = rounded(earlier + total) - rounded(earlier);
  if (grandPaise <= 0) return 'NOTHING';
  return { lines, taxablePaise: sum('taxablePaise'), cgstPaise: sum('cgstPaise'), sgstPaise: sum('sgstPaise'), igstPaise: sum('igstPaise'), cessPaise: sum('cessPaise'), roundOffPaise: grandPaise - total, grandPaise };
}

/** The last day on which the tax of a bill can be taken back: 30 November after the end of its financial year (CGST Act, section 34(2)). */
export function lastCreditDay(billDate: string): string {
  const [year, month] = billDate.split('-').map(Number);
  return `${month >= 4 ? year + 1 : year}-11-30`;
}

/** What keeps a credit note from being made. A registered shop names the buyer on each, whatever the amount (CGST Rules, 53(1A)(e) and (f)). */
export function returnProblem(bill: { billDate: string; lines: readonly BillLine[] }, on: string, registered: boolean, recipient: Recipient | null, reason: string): ReturnProblem | null {
  if (on > lastCreditDay(bill.billDate) && bill.lines.some((l) => l.ratePercent > 0 || l.cessPercent > 0)) return 'TOO_LATE';
  if (!isWords(reason)) return 'REASON';
  if (registered && !(recipient && [recipient.name, recipient.address].every(isWords))) return 'RECIPIENT';
  return null;
}
