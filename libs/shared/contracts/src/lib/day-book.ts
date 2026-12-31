/** The money of a day at a branch or in the whole shop (ADR-040). Amounts are rupees. */
export const EXPENSE_CATEGORIES = ['rent', 'electricity', 'wages', 'transport', 'packing', 'repairs', 'phone', 'tea', 'fees', 'other'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const MONEY_MODES = ['cash', 'upi', 'card', 'bank', 'cheque', 'other'] as const;
export type MoneyMode = (typeof MONEY_MODES)[number];

export interface DayBookEntry {
  date: string;
  kind: 'sale' | 'return' | 'kadan' | 'supplier' | 'expense';
  mode: MoneyMode;
  /** More than zero: it came in. */
  amount: number;
  /** Bills or credit notes added up in this line. */
  count: number | null;
  counter: string | null;
  /** The customer who paid, or the supplier who was paid. */
  who: string | null;
  note: string | null;
  category: ExpenseCategory | null;
  /** Of an expense. */
  id: string | null;
  /** From the drawer of a counter. */
  fromDrawer: boolean;
  /** Why it was cancelled: it counts no more. */
  cancelled: string | null;
}

/** Money put into or taken from a drawer during a shift that is closed. */
export interface DrawerMove { shiftId: string; line: number; date: string; at: string; counter: string; by: string | null; amount: number; reason: string; /** Said to be no expense. */ setAside: boolean }

export interface DayBook {
  day: string;
  branchId: string | null;
  trade: { sold: number; returned: number; onKadan: number; bought: number; sentBack: number };
  byMode: Array<{ mode: MoneyMode; in: number; out: number }>;
  entries: DayBookEntry[];
  /** Those that became no expense. Not in the sums: nobody has said yet what they were for, or they are none. */
  moves: DrawerMove[];
  /** Payments that name no branch and are in the book of the whole shop only. */
  elsewhere: { count: number; amount: number };
  /** Of the month the day is in, up to its end. */
  month: Array<{ category: ExpenseCategory; amount: number }>;
  silent: string[];
  testBills: number;
}
