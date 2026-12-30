/**
 * The life of an account (ADR-012). One pure function turns a subscription's
 * dates and the clock into what the account may do. The API, the application
 * and later the billing counter all use it, so they cannot disagree, and
 * nothing has to run at midnight for a demo to end.
 */
export type AccountKind = 'demo' | 'paid';
export type BillingPeriod = 'monthly' | 'annual';
export type AccessState = 'full' | 'grace' | 'read_only';
export type AccessReason = 'ACTIVE' | 'GRACE' | 'DEMO_ENDED' | 'SUBSCRIPTION_LAPSED' | 'NO_SUBSCRIPTION';

export interface SubscriptionDates {
  kind: AccountKind;
  /** The end of the demo or of the paid period. */
  periodEnd: Date | string;
  /** Changes are allowed until this moment: the period end plus any grace days. */
  accessUntil: Date | string;
}

export interface AccountAccess {
  state: AccessState;
  reason: AccessReason;
  /** False only when the account is read-only. */
  canWrite: boolean;
  /** Whole days left in the current state, rounded up; 0 when read-only. */
  daysLeft: number;
}

const DAY_MS = 86_400_000;

function time(value: Date | string): number {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

function daysUntil(end: number, now: number): number {
  return Math.max(1, Math.ceil((end - now) / DAY_MS));
}

export function accountAccess(subscription: SubscriptionDates | null | undefined, now: Date = new Date()): AccountAccess {
  if (!subscription) return { state: 'read_only', reason: 'NO_SUBSCRIPTION', canWrite: false, daysLeft: 0 };
  const end = time(subscription.periodEnd);
  const until = Math.max(time(subscription.accessUntil), end);
  const t = now.getTime();
  if (t <= end) return { state: 'full', reason: 'ACTIVE', canWrite: true, daysLeft: daysUntil(end, t) };
  if (t <= until) return { state: 'grace', reason: 'GRACE', canWrite: true, daysLeft: daysUntil(until, t) };
  return { state: 'read_only', reason: subscription.kind === 'demo' ? 'DEMO_ENDED' : 'SUBSCRIPTION_LAPSED', canWrite: false, daysLeft: 0 };
}

/** A demo runs for a number of days and has no grace. */
export function demoPeriod(start: Date, demoDays: number): { periodEnd: Date; accessUntil: Date } {
  if (!Number.isInteger(demoDays) || demoDays < 1) throw new Error(`demoDays must be a positive whole number, got ${demoDays}`);
  const periodEnd = new Date(start.getTime() + demoDays * DAY_MS);
  return { periodEnd, accessUntil: periodEnd };
}

/** A paid period runs one calendar month or one calendar year, then the plan's grace days. */
export function paidPeriod(start: Date, period: BillingPeriod, graceDays: number): { periodEnd: Date; accessUntil: Date } {
  if (!Number.isInteger(graceDays) || graceDays < 0) throw new Error(`graceDays must be zero or a positive whole number, got ${graceDays}`);
  const periodEnd = addMonths(start, period === 'annual' ? 12 : 1);
  return { periodEnd, accessUntil: new Date(periodEnd.getTime() + graceDays * DAY_MS) };
}

/** The same day of the month `months` later, or that month's last day when it is shorter (31 January + 1 month is the end of February). */
export function addMonths(date: Date, months: number): Date {
  const result = new Date(date.getTime());
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}
