/** The shop's bills as the web application reads them (WSO-052). Amounts are rupees. */
export type PayMode = 'cash' | 'upi' | 'card' | 'kadan';

export interface SaleRow {
  id: string;
  number: string;
  billDate: string;
  /** The counter's clock. */
  madeAt: string;
  counter: string;
  items: number;
  grandTotal: number;
  modes: PayMode[];
  buyer: string | null;
  /** Who made it; null where the counter asks nobody. */
  by: string | null;
  /** From a counter that is still a test build: its receipt says that it is no bill. */
  test: boolean;
}

/** A credit note: goods that came back (ADR-034). */
export interface CreditRow {
  id: string;
  number: string;
  madeAt: string;
  counter: string;
  billId: string;
  billNumber: string;
  amount: number;
  mode: PayMode;
  reason: string;
  /** False: the goods could not be sold again. */
  restocked: boolean;
  by: string | null;
  approvedBy: string | null;
  buyer: string | null;
  lines: Array<{ name: string; nameTa: string | null; unit: string; qty: number; lineTotal: number }>;
}

export interface SalesDay {
  day: string;
  /** Null for a search by number, which is of no one day. */
  totals: { bills: number; taxableValue: number; tax: number; cess: number; grandTotal: number; byMode: Array<{ mode: PayMode; amount: number; unverified: number }>; /** Given back that day, and not taken off the other figures. */ returned: { notes: number; amount: number; taxableValue: number; tax: number; cess: number } } | null;
  /** Credit notes of the day, or those that bear the number, the latest first. */
  returns: CreditRow[];
  bills: SaleRow[];
  /** Ask again with this for older ones; null when these are all. */
  before: string | null;
  /** When each counter was last heard of: what it sold since then is not in these figures. */
  counters: Array<{ code: string; name: string; lastHeardAt: string | null }>;
  /** Messages of counters that were not taken, whatever their day. */
  refused: Array<{ key: string; reason: string; counter: string; number: string | null; grandTotal: number | null; receivedAt: string }>;
}

export interface Sale extends Omit<SaleRow, 'buyer' | 'items' | 'modes'> {
  /** Who allowed a discount beyond the counter's. */
  approvedBy: string | null;
  docType: 'I' | 'B' | 'M' | 'S';
  branchId: string;
  receivedAt: string;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  /** The other State the goods went to; null: the shop's own. */
  placeOfSupply: { state: string; stateCode: string } | null;
  cess: number;
  roundOff: number;
  shop: { name: string; nameTa: string | null; address: string; state: string; stateCode: string; gstin: string | null };
  recipient: { name: string; address: string; state: string; stateCode: string; gstin?: string } | null;
  /** On whose account it is. */
  customer: { id: string; name: string; nameTa: string | null } | null;
  /** What came back of it. */
  returns: CreditRow[];
  lines: Array<{ lineNo: number; name: string; nameTa: string | null; unit: string; hsnCode: string | null; qty: number; unitPrice: number; mrp: number | null; discount: number; taxRatePercent: number; cessPercent: number; taxableValue: number; lineTotal: number }>;
  payments: Array<{ mode: PayMode; amount: number; tendered: number | null; unverified: boolean }>;
}

/** What became of the lines of a counter's second copy (ADR-028). */
export interface BroughtIn {
  taken: number;
  /** Bills the cloud had already. */
  known: number;
  refused: number;
  /** Damaged, or not written by the counter it names. */
  unreadable: number;
  /** Of another shop, or made for another cloud. */
  notOurs: number;
}

/** A closed shift of a counter (ADR-033). Amounts are rupees. */
export interface ShiftRow {
  id: string;
  counter: string;
  openedAt: string;
  openedBy: string | null;
  closedAt: string;
  closedBy: string | null;
  bills: number;
  /** How many of them have arrived here. */
  arrived: number;
  sales: number;
  byMode: Array<{ mode: PayMode; amount: number; unverified: number }>;
  opening: number;
  cashSales: number;
  returns: number;
  returnsTotal: number;
  cashReturns: number;
  /** Paid on accounts of customers, and how much of it in cash. */
  received: number;
  cashReceived: number;
  expected: number;
  counted: number;
  /** What was counted before the counter said what it expected. */
  firstCount: number;
  reason: string | null;
  moves: Array<{ at: string; by: string | null; amount: number; reason: string }>;
}

export interface ShiftsDay {
  day: string;
  /** Closed on that day, the latest first. */
  shifts: ShiftRow[];
  /** Bills of that day that belong to no shift: their cash was never counted. */
  outside: { bills: number; cash: number };
}
