/**
 * Batches and expiry (F-INV-005, AC-INV-004, ADR-017): when a batch counts as
 * expired or near its date, the order batches are used in, and which batches
 * a quantity should come from. Pure, shared by the API and later the counter,
 * which has to answer the same questions with no connection.
 *
 * Dates are calendar days as `YYYY-MM-DD`, in the shop's own time (India).
 * A batch may be sold on its expiry date and counts as expired from the next day.
 */
import { roundQty } from './adjustment';

export type ExpiryState = 'no_date' | 'expired' | 'expiring' | 'fresh';

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar day written `YYYY-MM-DD` (2027-02-30 is not one). */
export function isCalendarDay(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = DAY.exec(value);
  if (!m) return false;
  const at = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return at.getUTCFullYear() === Number(m[1]) && at.getUTCMonth() === Number(m[2]) - 1 && at.getUTCDate() === Number(m[3]);
}

function dayNumber(day: string): number {
  const m = DAY.exec(day);
  if (!m) throw new RangeError(`Not a day: ${day}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000;
}

/** Today's date on the shop's calendar. The shops are in India, whatever clock the server or the device keeps. */
export function todayInIndia(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
}

/** Whole days from `today` to `expiryDate`: 0 on the expiry date itself, negative once it has passed. */
export function daysUntil(expiryDate: string, today: string): number {
  return Math.round(dayNumber(expiryDate) - dayNumber(today));
}

/** The day `days` after `day` (before it when negative). */
export function addDays(day: string, days: number): string {
  return new Date((dayNumber(day) + days) * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Where a batch stands today. `alertDays` is how far ahead the shop wants to
 * be told (its setting `inventory.expiry_alert_days`): a batch that expires
 * today or within that many days is "expiring".
 */
export function expiryState(expiryDate: string | null, today: string, alertDays: number): { state: ExpiryState; daysLeft: number | null } {
  if (!expiryDate) return { state: 'no_date', daysLeft: null };
  const daysLeft = daysUntil(expiryDate, today);
  if (daysLeft < 0) return { state: 'expired', daysLeft };
  return { state: daysLeft <= alertDays ? 'expiring' : 'fresh', daysLeft };
}

export interface BatchOnHand {
  batchId: string;
  expiryDate: string | null;
  /** When the batch was first recorded; decides between batches that have no date. */
  createdAt: Date | string;
  onHand: number;
}

/**
 * First-expiring first: batches with a date in the order of that date, then
 * batches without one in the order they arrived. Equal dates fall back to
 * arrival, and equal arrival to the id, so the order never depends on chance.
 */
export function fefoOrder<T extends Omit<BatchOnHand, 'onHand'>>(batches: readonly T[]): T[] {
  const arrived = (b: T) => new Date(b.createdAt).getTime();
  return [...batches].sort((a, b) => {
    if (a.expiryDate && b.expiryDate && a.expiryDate !== b.expiryDate) return a.expiryDate < b.expiryDate ? -1 : 1;
    if (Boolean(a.expiryDate) !== Boolean(b.expiryDate)) return a.expiryDate ? -1 : 1;
    return arrived(a) - arrived(b) || (a.batchId < b.batchId ? -1 : a.batchId > b.batchId ? 1 : 0);
  });
}

export interface FefoPlan {
  /** Which batches the quantity should come from, first-expiring first. */
  take: Array<{ batchId: string; qty: number }>;
  /** The part that comes from stock recorded without a batch. */
  fromWithoutBatch: number;
  /** The part nothing on record covers. Whether it may still be sold is the shop's negative-stock setting, decided on the item as a whole. */
  short: number;
  /** Batches past their date that still show stock: never suggested, always reported. */
  expired: Array<{ batchId: string; onHand: number }>;
}

/**
 * Which batches should `qty` of an item come from (AC-INV-004)?
 *
 * Batches past their date are never suggested and are reported instead. A
 * batch gives at most what it shows; a figure at or below zero gives nothing.
 * After the batches comes stock without a batch, and what is then still
 * missing is reported as `short`.
 */
export function planFefo(input: { batches: readonly BatchOnHand[]; withoutBatch: number; qty: number; today: string }): FefoPlan {
  if (!Number.isFinite(input.qty) || input.qty <= 0) throw new RangeError('qty must be more than zero');
  let remaining = roundQty(input.qty);
  const plan: FefoPlan = { take: [], fromWithoutBatch: 0, short: 0, expired: [] };
  for (const b of fefoOrder(input.batches)) {
    if (b.onHand <= 0) continue;
    if (b.expiryDate && b.expiryDate < input.today) {
      plan.expired.push({ batchId: b.batchId, onHand: b.onHand });
      continue;
    }
    if (remaining <= 0) continue;
    const qty = roundQty(Math.min(b.onHand, remaining));
    plan.take.push({ batchId: b.batchId, qty });
    remaining = roundQty(remaining - qty);
  }
  plan.fromWithoutBatch = roundQty(Math.min(Math.max(input.withoutBatch, 0), remaining));
  plan.short = roundQty(remaining - plan.fromWithoutBatch);
  return plan;
}

/**
 * What an item holds beyond its batches: its on-hand less the figures of all
 * its batches. Usually zero for an item kept by batch; above zero when stock
 * came in without a batch; below zero when more has left than the batches
 * account for. Either way it is the item's figure that is right, and a count
 * by batch brings the split back in line.
 */
export function withoutBatch(itemOnHand: number, batchFigures: readonly number[]): number {
  return roundQty(batchFigures.reduce((left, figure) => left - figure, itemOnHand));
}
