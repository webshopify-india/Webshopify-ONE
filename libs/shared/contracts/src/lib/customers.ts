/** The shop's customers and what they owe (ADR-035). Amounts are rupees. */
export type KadanType = 'opening' | 'sale' | 'receipt' | 'return' | 'adjustment';
export const RECEIPT_MODES = ['cash', 'upi', 'card', 'bank', 'cheque'] as const;
export type ReceiptMode = (typeof RECEIPT_MODES)[number];

export interface Customer {
  id: string;
  /** Empty once the personal details were removed. */
  name: string;
  nameTa: string | null;
  /** Ten digits. */
  phone: string | null;
  address: string | null;
  gstin: string | null;
  /** The most they may owe; null: no limit was set. */
  limit: number | null;
  language: 'ta' | 'en';
  marketingConsentAt: string | null;
  erased: boolean;
  /** What they owe; below zero the shop holds an advance. */
  balance: number;
  /** The day of the last payment; null: there was none. */
  lastPaidOn: string | null;
}

export interface CustomerList {
  customers: Customer[];
  /** There are more: ask again from here. */
  next: number | null;
  /** Of all customers, not only those shown. */
  owing: { customers: number; amount: number };
}

export interface KadanEntry {
  id: string;
  date: string;
  type: KadanType;
  amount: number;
  /** What was owed after it. */
  balance: number;
  mode: ReceiptMode | null;
  note: string | null;
  by: string | null;
  approvedBy: string | null;
  /** The bill or credit note behind it. */
  refType: string | null;
  refId: string | null;
  refNumber: string | null;
}

export interface Statement {
  customer: Customer;
  from: string;
  to: string;
  /** Owed on the morning of the first day, and in the evening of the last. */
  before: number;
  after: number;
  entries: KadanEntry[];
}
