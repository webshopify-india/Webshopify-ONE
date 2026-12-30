/**
 * Transfers between branches (F-INV-011, AC-INV-010, ADR-020): the number a
 * transfer carries, what a receipt comes to, and what a transfer is worth.
 * Pure, shared by the API and later the counter.
 *
 * A transfer takes the goods out of the source branch when it is sent. Until
 * the destination says what arrived they are on their way, in neither branch's
 * stock. On receipt everything that was sent enters the destination's records,
 * and what was short is written off there in the same step: a transfer never
 * makes stock appear or vanish without a row that says why.
 */
import { hasAtMostDecimals, roundQty } from './adjustment';

export type TransferStatus = 'in_transit' | 'received' | 'cancelled';
export const TRANSFER_STATUSES: readonly TransferStatus[] = ['in_transit', 'received', 'cancelled'] as const;

/** Every ledger row a transfer writes points at its line. */
export const TRANSFER_REF = 'transfer_line';

/** CGST Rule 55(1): a delivery challan is "serially numbered not exceeding sixteen characters" (RC-081). */
export const CHALLAN_NO_MAX = 16;

/**
 * The number of a transfer, which is the number of the delivery challan that
 * may travel with the goods: `T`, the source branch's bill prefix, the last
 * two digits of the year in which the financial year ends, and the place in
 * that branch's series for that year. `TMUR/27/000001`.
 */
export function transferDocNo(branchPrefix: string, financialYear: string, sequence: number): string {
  if (!/^[A-Z0-9]{2,3}$/.test(branchPrefix)) throw new Error(`"${branchPrefix}" is not a branch's bill prefix`);
  const year = /^\d{4}-(\d{2})$/.exec(financialYear);
  if (!year) throw new Error(`"${financialYear}" is not a financial year such as 2026-27`);
  if (!Number.isInteger(sequence) || sequence < 1) throw new Error('A sequence starts at 1');
  const docNo = `T${branchPrefix}/${year[1]}/${String(sequence).padStart(6, '0')}`;
  if (docNo.length > CHALLAN_NO_MAX) throw new Error(`${docNo} is longer than ${CHALLAN_NO_MAX} characters`);
  return docNo;
}

export interface SentLine {
  lineId: string;
  qtySent: number;
  /** Decimals the item's unit allows (0 for pieces, 3 for kilograms). */
  decimals: number;
}

export interface ReceivedLine {
  lineId: string;
  received: number;
  /** What was sent and did not arrive. */
  short: number;
}

export type ReceiptFault = 'missing' | 'unknown' | 'twice' | 'number' | 'decimals' | 'more';

export interface ReceiptPlan {
  lines: ReceivedLine[];
  errors: Array<{ lineId: string; fault: ReceiptFault }>;
  /** Less arrived than was sent on at least one line: the receipt has to say why. */
  short: boolean;
}

/**
 * What a receipt comes to. Every line that was sent is answered once, with what
 * arrived of it: zero or more, never more than was sent, in the unit's decimals.
 * Nothing is assumed: a line that is not answered is a fault, not "all arrived".
 */
export function planReceipt(sent: readonly SentLine[], answered: ReadonlyArray<{ lineId: string; qtyReceived: unknown }>): ReceiptPlan {
  const plan: ReceiptPlan = { lines: [], errors: [], short: false };
  const byId = new Map(sent.map((line) => [line.lineId, line]));
  const seen = new Set<string>();
  for (const answer of answered) {
    const line = byId.get(answer.lineId);
    if (!line) {
      plan.errors.push({ lineId: answer.lineId, fault: 'unknown' });
      continue;
    }
    if (seen.has(line.lineId)) {
      plan.errors.push({ lineId: line.lineId, fault: 'twice' });
      continue;
    }
    seen.add(line.lineId);
    const received = typeof answer.qtyReceived === 'number' ? answer.qtyReceived : Number.NaN;
    if (!Number.isFinite(received) || received < 0) {
      plan.errors.push({ lineId: line.lineId, fault: 'number' });
    } else if (!hasAtMostDecimals(received, line.decimals)) {
      plan.errors.push({ lineId: line.lineId, fault: 'decimals' });
    } else if (roundQty(received) > roundQty(line.qtySent)) {
      plan.errors.push({ lineId: line.lineId, fault: 'more' });
    } else {
      const short = roundQty(line.qtySent - received);
      plan.lines.push({ lineId: line.lineId, received: roundQty(received), short });
      if (short > 0) plan.short = true;
    }
  }
  for (const line of sent) if (!seen.has(line.lineId)) plan.errors.push({ lineId: line.lineId, fault: 'missing' });
  return plan;
}

/** What is on its way of a line: all of it while the transfer is, nothing once it is received or cancelled. */
export function onItsWay(status: TransferStatus, qtySent: number): number {
  return status === 'in_transit' ? roundQty(qtySent) : 0;
}

const rupees = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * What a transfer is worth at what its items cost on the day they were sent:
 * the value the challan states. Lines whose item has no cost price are in no
 * sum and are counted apart, so that a total is never shown as if it were whole.
 */
export function transferValue(lines: ReadonlyArray<{ qty: number; costPrice: number | null }>): { value: number; unvalued: number } {
  let value = 0;
  let unvalued = 0;
  for (const line of lines) {
    if (line.costPrice === null) unvalued += 1;
    else value = rupees(value + line.qty * line.costPrice);
  }
  return { value, unvalued };
}
