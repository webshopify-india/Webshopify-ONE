/** What the stock, batch and expiry screens read from the API (WSO-026, WSO-039). */

export interface Branch {
  id: string;
  name: string;
  nameTa: string | null;
}

export interface UnitView {
  code: string;
  name: string;
  nameTa: string | null;
  decimals: number;
}

export interface Level {
  variantId: string;
  productId: string;
  name: string;
  nameTa: string | null;
  sku: string;
  unit: UnitView;
  onHand: number;
  onHandText: string;
  reorderLevel: number | null;
  low: boolean;
  negative: boolean;
  /** The shop keeps this item by batch: every entry names its batch. */
  trackBatches: boolean;
  /** Batches of the item that show stock. */
  batches: number;
  /** Of the on-hand, what sits in batches past their date, and in batches near it. */
  expiredOnHand: number;
  expiringOnHand: number;
  /** Sent from another branch and not yet received here. */
  incoming: number;
  incomingText: string;
}

export interface Movement {
  id: string;
  reason: string;
  qtyDelta: number;
  qtyText: string;
  note: string | null;
  batchNo: string | null;
  /** The number of the stock count that posted this row, when one did. */
  countNo: number | null;
  /** The number of the transfer this row belongs to, when it does. */
  transferNo: string | null;
  by: string | null;
  createdAt: string;
}

export type ExpiryState = 'no_date' | 'expired' | 'expiring' | 'fresh';

export interface BatchRow {
  batchId: string;
  batchNo: string;
  mfgDate: string | null;
  expiryDate: string | null;
  mrp: number | null;
  costPrice: number | null;
  onHand: number;
  onHandText: string;
  state: ExpiryState;
  /** Days to the expiry date: 0 on the day, negative once it has passed, null without a date. */
  daysLeft: number | null;
}

/** One item's stock divided by batch, first-expiring first. */
export interface BatchesView {
  variantId: string;
  trackBatches: boolean;
  today: string;
  alertDays: number;
  onHand: number;
  onHandText: string;
  /** What the item holds beyond its batches; below zero when more has left than the batches account for. */
  withoutBatch: number;
  withoutBatchText: string;
  batches: BatchRow[];
}

export interface ExpiryRow {
  batchId: string;
  batchNo: string;
  variantId: string;
  productId: string;
  name: string;
  nameTa: string | null;
  sku: string;
  unit: UnitView;
  expiryDate: string;
  daysLeft: number;
  state: 'expired' | 'expiring';
  onHand: number;
  onHandText: string;
  costPrice: number | null;
  /** On-hand at what the batch cost; null when the cost is not known. */
  value: number | null;
}

interface ExpirySide {
  batches: number;
  value: number;
  unvalued: number;
}

export interface ExpiryView {
  today: string;
  /** The shop's setting: how many days ahead a batch counts as near its expiry. */
  alertDays: number;
  /** How far ahead this list looks. */
  withinDays: number;
  expired: ExpirySide;
  expiring: ExpirySide;
  rows: ExpiryRow[];
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

/** Where a batch stands, in words: "Expired 3 days ago", "Expires today", "Expires in 5 days". */
export function expiryWords(t: Translate, daysLeft: number | null): string {
  if (daysLeft === null) return t('expiry.noDate');
  if (daysLeft < -1) return t('expiry.ago.many', { days: -daysLeft });
  if (daysLeft === -1) return t('expiry.ago.one');
  if (daysLeft === 0) return t('expiry.today');
  if (daysLeft === 1) return t('expiry.in.one');
  return t('expiry.in.many', { days: daysLeft });
}

/** "1 day" or "30 days". */
export function daysWords(t: Translate, days: number): string {
  return days === 1 ? t('expiry.day.one') : t('expiry.day.many', { days });
}
