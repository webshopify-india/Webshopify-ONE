/**
 * Stock counts (F-INV-008, AC-INV-007, ADR-018): what a counted part posts to
 * the ledger, when a count has gone out of date, and what a whole count comes
 * to. Pure, shared by the API and later the counter.
 *
 * A line of a count is one part of an item: the item as a whole, one of its
 * batches, or its stock without a batch. It keeps what was found (`countedQty`)
 * and what the records said of that part at that moment (`bookQty`). The
 * difference is fixed then, so sales made while the count goes on do not
 * distort it: posting a difference of -2 is right whether the shop has sold
 * three more since or none.
 */
import { roundQty } from './adjustment';

export type CountPart = 'item' | 'batch' | 'none';
export const COUNT_PARTS: readonly CountPart[] = ['item', 'batch', 'none'] as const;
export type CountStatus = 'open' | 'posted' | 'cancelled';

/** What a counted part posts: what was found, less what the records said at that moment. */
export function countDifference(countedQty: number, bookQty: number): number {
  return roundQty(countedQty - bookQty);
}

/** Entries that put the records right by hand, as opposed to goods that really came or went. */
export const CORRECTION_REASONS = ['opening', 'adjustment', 'wastage', 'count'] as const;
const CORRECTIONS: ReadonlySet<string> = new Set(CORRECTION_REASONS);

/**
 * Does a ledger row written after a part was counted make that count out of date?
 *
 * A correction by hand does: the difference was worked out against a figure
 * that has since been put right another way, and posting it would correct the
 * same thing twice. A purchase taken back as entered by mistake does too (a
 * `purchase` row that takes stock out, ADR-015): the goods it stood for were
 * never on the shelf. Goods that really came or went after the count (a
 * purchase, a return to the supplier, a sale, a transfer) do not: they moved
 * the shelf and the records alike. Nor does what was short of a transfer on
 * arrival, though it is written off as wastage: those goods never reached the
 * shelf, and the same receipt brought them into the records (ADR-020).
 */
export function outdatesCount(movement: { reason: string; qtyDelta: number; refType?: string | null }): boolean {
  if (movement.refType === 'transfer_line') return false;
  return CORRECTIONS.has(movement.reason) || (movement.reason === 'purchase' && movement.qtyDelta < 0);
}

/**
 * Has a part been corrected by hand since it was counted? A line remembers how
 * many such rows the ledger held for its part at that moment (`seenThen`); the
 * ledger only grows, so more of them now means the count is out of date. A
 * number of rows and not a time, because the clocks of two entries can cross.
 */
export function countIsOutdated(seenThen: number, seenNow: number): boolean {
  return seenNow > seenThen;
}

export interface CountedLine {
  variantId: string;
  countedQty: number;
  bookQty: number;
}

/** What posting would do to each item's on-hand: the sum of the differences of its lines. */
export function differenceByItem(lines: readonly CountedLine[]): Map<string, number> {
  const byItem = new Map<string, number>();
  for (const line of lines) byItem.set(line.variantId, roundQty((byItem.get(line.variantId) ?? 0) + countDifference(line.countedQty, line.bookQty)));
  return byItem;
}

/**
 * Items that posting would take below zero, given what is on hand now. This
 * happens when more has left since the count than the count found: either the
 * count or what was recorded after it is wrong. A shop that blocks negative
 * stock recounts these before it can post.
 */
export function belowZeroAfterPosting(lines: readonly CountedLine[], onHandNow: ReadonlyMap<string, number>): Array<{ variantId: string; onHand: number; after: number }> {
  const out: Array<{ variantId: string; onHand: number; after: number }> = [];
  for (const [variantId, difference] of differenceByItem(lines)) {
    const onHand = onHandNow.get(variantId) ?? 0;
    const after = roundQty(onHand + difference);
    if (after < 0) out.push({ variantId, onHand, after });
  }
  return out;
}

export interface CountSummary {
  /** Parts written down. */
  counted: number;
  /** Parts where what was found differs from the records. */
  differences: number;
  /** Of those, parts with more on the shelf than the records said, and with less. */
  more: number;
  less: number;
  /** The differences at what the items cost, in rupees: what was found extra, and what is missing. */
  valueMore: number;
  valueLess: number;
  /** Differing parts whose item has no cost price: they are in neither value. */
  unvalued: number;
}

const rupees = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** What a count comes to, for the person who reviews it before posting. */
export function summariseCount(lines: ReadonlyArray<{ countedQty: number; bookQty: number; costPrice: number | null }>): CountSummary {
  const summary: CountSummary = { counted: lines.length, differences: 0, more: 0, less: 0, valueMore: 0, valueLess: 0, unvalued: 0 };
  for (const line of lines) {
    const difference = countDifference(line.countedQty, line.bookQty);
    if (difference === 0) continue;
    summary.differences += 1;
    if (difference > 0) summary.more += 1;
    else summary.less += 1;
    if (line.costPrice === null) summary.unvalued += 1;
    else if (difference > 0) summary.valueMore = rupees(summary.valueMore + difference * line.costPrice);
    else summary.valueLess = rupees(summary.valueLess - difference * line.costPrice);
  }
  return summary;
}
