import type { Payment } from './bill';

/**
 * A shift is what happens to one cash drawer between two counts (ADR-033, AC-POS-012). What should be in it is worked out
 * here and nowhere else: what was there, what bills and customers' payments brought in cash, what went back for returned goods, and what was put in or taken out by hand.
 */
export interface Person {
  id: string;
  name: string;
}

/** Money put into the drawer (above zero) or taken out (below), with the reason. */
export interface CashMove {
  at: string;
  by: Person | null;
  amountPaise: number;
  reason: string;
}

export interface OpenShift {
  id: string;
  openedAt: string;
  openedBy: Person | null;
  openingPaise: number;
  moves: CashMove[];
}

export interface ShiftReport extends OpenShift {
  closedAt: string;
  closedBy: Person | null;
  bills: number;
  salesPaise: number;
  /** How the bills were paid; `unverifiedPaise`: UPI on the shop's printed QR, which nobody has seen in the bank yet. */
  byMode: Array<{ mode: Payment['mode']; amountPaise: number; unverifiedPaise: number }>;
  /** Credit notes of the shift, what they came to, and how much of it left the drawer. A shift closed before there were any has none. */
  returns?: number;
  returnsPaise?: number;
  cashReturnsPaise?: number;
  /** Paid on accounts of customers during the shift, and how much of it in cash. */
  receivedPaise?: number;
  cashReceivedPaise?: number;
  expectedPaise: number;
  countedPaise: number;
  /** What was counted before the counter said what it expected: a later count may have been made to fit. */
  firstCountPaise: number;
  /** Why they differ; null where they do not. */
  reason: string | null;
}

export const cashOf = (byMode: ShiftReport['byMode']) => byMode.find((m) => m.mode === 'cash')?.amountPaise ?? 0;
export const movedPaise = (moves: readonly CashMove[]) => moves.reduce((n, m) => n + m.amountPaise, 0);
export const expectedPaise = (r: Pick<ShiftReport, 'openingPaise' | 'byMode' | 'moves' | 'cashReturnsPaise' | 'cashReceivedPaise'>) => r.openingPaise + cashOf(r.byMode) + movedPaise(r.moves) - (r.cashReturnsPaise ?? 0) + (r.cashReceivedPaise ?? 0);
