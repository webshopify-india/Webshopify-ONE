import type { ExpenseCategory } from './day-book';

/** A simple profit and loss of a month (ADR-041). Amounts are rupees, without the GST a registered shop passes on. */
export interface ProfitFigures {
  /** Less returns. */
  sales: number;
  /** What the goods sold had cost when they were sold, less those that came back. */
  cost: number;
  gross: number;
  /** Goods written off, at cost. */
  writtenOff: number;
  expenses: number;
  profit: number;
}
export interface ProfitItem { variantId: string; name: string; nameTa: string | null; unit: string; qty: number; sales: number; cost: number; gross: number }

export interface ProfitReport {
  month: string;
  branchId: string | null;
  now: ProfitFigures;
  /** The month before. */
  before: ProfitFigures;
  expenses: Array<{ category: ExpenseCategory; amount: number }>;
  /** Those that brought the most. */
  best: ProfitItem[];
  /** Sold for less than they cost. */
  losing: ProfitItem[];
  /** Goods sold without a cost price: their whole price counts as profit here. */
  unknown: { sales: number; items: Array<{ variantId: string; name: string; nameTa: string | null }> };
  /** What counts and corrections of the stock found more (+) or less (−), at cost. Not in the profit. */
  stockFound: number;
  silent: string[];
  testBills: number;
}
