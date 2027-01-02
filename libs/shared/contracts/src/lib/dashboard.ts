import type { PayMode } from './sales';

/** The owner's first page in one answer (ADR-048). A part the caller may not see is null. Amounts are rupees. */
export interface Dashboard {
  day: string;
  /** When these figures were worked out. */
  at: string;
  /** The shop has sold something: the first steps are behind it. */
  started: boolean;
  sales: DashboardSales | null;
  stock: { /** At or below the level the shop set. */ low: number; negative: number; /** The emptiest of the low ones first. */ items: Array<{ variantId: string; name: string; nameTa: string | null; unit: string; onHand: number; reorderLevel: number }> } | null;
  /** What all customers together owe, at whichever branch. */
  kadan: { customers: number; amount: number } | null;
  /** Orders of the website that wait for the shop's answer, and those taken and not yet fetched. */
  orders: { waiting: number; taken: number } | null;
  /** Complaints from the website that are not answered. */
  complaints: number | null;
}

export interface DashboardSales {
  bills: number;
  amount: number;
  /** Given back today, and not taken off `amount`. */
  returned: { notes: number; amount: number };
  byMode: Array<{ mode: PayMode; amount: number }>;
  /** The same weekday a week ago, up to this time of day; null: nothing was sold that day. */
  weekAgo: number | null;
  /** What sold for the most today, less what came back. */
  top: Array<{ variantId: string; name: string; nameTa: string | null; unit: string; qty: number; amount: number }>;
  /** Counters not heard of for a while: what they sold since is not in here. */
  silent: Array<{ code: string; lastHeardAt: string | null }>;
}
