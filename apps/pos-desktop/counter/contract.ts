import type { CounterGap, CounterPerson, Sheet } from '@webshopify-one/contracts';
import type { ClockFault } from './clock';
import type { Lang } from '@webshopify-one/i18n';
import type { ReceiptRow } from '@webshopify-one/pos/receipt-row';
import type { BillLine, BillProblem, Off, Payment, TaxMode } from '@webshopify-one/pos/bill';
import type { KadanCustomer, KadanProblem, KadanReceipt } from '@webshopify-one/pos/kadan';
import type { RefundMode, ReturnProblem, ReturnedLine } from '@webshopify-one/pos/credit';
import type { OpenShift, ShiftReport } from '@webshopify-one/pos/shift';

/**
 * What the billing window may ask of the counter, and nothing else. The window never says a price: it names items and
 * quantities, and the counter's own store says what they cost.
 */
export interface Item {
  variantId: string;
  name: string;
  nameTa: string | null;
  unit: string;
  hsnCode: string | null;
  pricePaise: number;
  mrpPaise: number | null;
  ratePercent: number;
  cessPercent: number;
}

export interface Line {
  variantId: string;
  qtyMilli: number;
  /** The discount on this line. */
  off?: Off | null;
}

/** A bill that was put aside. */
export interface Held {
  id: string;
  at: string;
  lines: number;
  totalPaise: number;
  /** Whose it is: the buyer, or else the first item. */
  who: { name: string; nameTa: string | null };
}

/** Someone who may stand here. The window is never told anything about their PIN. */
export type Person = Pick<CounterPerson, 'id' | 'name' | 'role'>;
/** `wait`: too many wrong ones. `form`: that is no PIN at all, and not counted. `gone`: nobody here by that name any more. */
export type PinAnswer = 'ok' | 'wrong' | 'wait' | 'form' | 'gone';
/** What came of a PIN; `until`: when the next one is taken. */
export interface PinResult {
  answer: PinAnswer;
  until: string | null;
}

/** Who buys, where the bill says so. */
export interface Buyer {
  name: string;
  address: string;
  /** Of a buyer registered under GST. */
  gstin?: string | null;
  /** The State the goods go to, by code; none: the shop's own. Without a GSTIN it is the State of the address. */
  stateCode?: string | null;
}

/** The shop this counter belongs to. */
export interface AccountState {
  shop: string;
  branch: string;
  counter: string;
  items: number;
  /** Items that cannot be sold, because their tax class has no rate today. */
  withoutRate: number;
  gaps: CounterGap[];
  /** What keeps taxed goods from being billed to a buyer with a GSTIN: the shop needs e-invoices, or the owner has not said whether. */
  toBusinesses: 'E_INVOICE' | 'TURNOVER' | null;
  /** Bills the cloud did not take. They are safe here, and a person has to look at them. */
  refused: number;
  /** When everything was last brought up to date; null: not yet. */
  last: string | null;
  /** The owner removed this counter: it makes no more bills and keeps those it has. */
  removed: boolean;
  /** Where bills that wait for the cloud are written a second time, and whether that worked. */
  copy: { folder: string; ok: boolean } | null;
  /** `cutOff`: removed. `unknown`: the cloud does not know this counter, and does not say why. `waiting`: changes are there and the open bill holds them up. */
  line: 'ok' | 'offline' | 'waiting' | 'cutOff' | 'unknown';
}

export type JoinResult = 'ok' | 'joined' | 'code' | 'offline' | 'bill' | 'here' | 'unsent';

export interface CounterState {
  /** Null: no shop's counter, made-up goods. */
  account: AccountState | null;
  /** What is wrong with the PC's clock; null: nothing worth saying. */
  clock: ClockFault | null;
  counter: string;
  roundToRupee: boolean;
  /** The State of the shop, by name and code. */
  state: string;
  stateCode: string;
  /** Only a regular taxpayer may supply another State. */
  taxMode: TaxMode;
  /** Is there a printer to send receipts to? */
  printer: boolean;
  /** Bills saved here and not yet in the cloud. */
  waiting: number;
  /** The bill that was being made when the counter went off. */
  draft: Array<{ item: Item; qtyMilli: number; off: Off | null }>;
  buyer: Buyer | null;
  /** The discount on the whole of the bill being made. */
  whole: Off | null;
  /** The most the shop lets its counter take off, in percent. */
  discountPercent: number;
  /** How many bills are aside. */
  held: number;
  /** Up to what discount the bill being made was allowed by a manager, in percent; 0: not at all. */
  allowedPercent: number;
  /** On whose account the bill being made is to be. */
  customer: KadanCustomer | null;
  people: Person[];
  /** Who has unlocked the counter; null: nobody, or it asks nobody. */
  who: Person | null;
  /** It asks for a PIN before it makes a bill. */
  locked: boolean;
  /** After so many minutes without a touch it locks itself. */
  lockMinutes: number;
  /** Since when the shift is open; null: none is. */
  shiftSince: string | null;
  /** The owner wants no bill without an open shift. */
  shiftRequired: boolean;
  /** Can it find items by voice? */
  voice: boolean;
}

/** What was heard, and the items whose names come near it. */
export interface Heard {
  said: string;
  items: Item[];
}

/** An item on a key of its own; null: it is not sold any more, and the key keeps its place. */
export interface QuickKey {
  variantId: string;
  item: Item | null;
}
/** Two rows of ten: Alt with a figure, and Alt and Shift with one. */
export const QUICK_KEYS = 20;

export interface FoundBill {
  id: string;
  number: string;
  createdAt: string;
  grandPaise: number;
  buyer: string | null;
}
/** A bill of another counter, and since when that one has not been heard of, if it is a while. */
export interface FoundElsewhere extends FoundBill {
  counter: string;
  silentSince: string | null;
}
export type ElsewhereResult = { ok: true; found: FoundElsewhere[] } | { ok: false; problem: 'OFFLINE' };
/** A saved bill, for goods that come back: its lines as sold, and how much of each came back already. */
export interface SoldBill extends Omit<FoundBill, 'buyer'> {
  lines: BillLine[];
  returned: ReturnedLine[];
  buyer: Buyer | null;
  /** The bill was on somebody's account: what comes back can lower it. */
  onAccount: { id: string; name: string; nameTa: string | null } | null;
  /** A registered shop names the buyer on every credit note. */
  buyerNeeded: boolean;
  /** Where another counter made it. */
  elsewhere: Pick<FoundElsewhere, 'counter' | 'silentSince'> | null;
}
export interface GiveBack {
  billId: string;
  lines: ReturnedLine[];
  mode: RefundMode;
  reason: string;
  restock: boolean;
  buyer: Buyer | null;
}
/** `PIN`: the approver's PIN was not right. `APPROVER`: a manager has to allow it and none was named. */
export type GiveBackResult =
  | { ok: true; id: string; number: string; grandPaise: number }
  | { ok: false; problem: ReturnProblem | 'LOCKED' | 'CLOCK' | 'REMOVED' | 'SHOP_GAPS' | 'NO_SHIFT' | 'NOT_SAVED' | 'APPROVER' | 'OFFLINE' | 'E_INVOICE' | 'TURNOVER' }
  | { ok: false; problem: 'PIN'; pin: PinResult };

/** A payment on an account. */
export interface AccountPayment {
  customerId: string;
  amountPaise: number;
  mode: KadanReceipt['mode'];
}
export type AccountResult = { ok: true; id: string; number: string; owedPaise: number } | { ok: false; problem: 'CUSTOMER' | 'LOCKED' | 'CLOCK' | 'REMOVED' | 'SHOP_GAPS' | 'NO_SHIFT' | 'NOT_SAVED' };
/** `PHONE`: no mobile number. `TAKEN`: the number is that customer's. */
export type AddResult = { ok: true; customer: KadanCustomer } | { ok: false; problem: 'NAME' | 'PHONE' | 'LOCKED' } | { ok: false; problem: 'TAKEN'; customer: KadanCustomer };

/** What the page may know. What the drawer should hold is told only after it was counted. */
export interface ShiftView {
  open: OpenShift | null;
  last: ShiftReport | null;
}
/** `DIFFERS`: it is not closed; a reason is wanted. `STATE`: a shift is open already, or none is. */
export type ShiftResult = { ok: true } | { ok: false; problem: 'LOCKED' | 'CLOCK' | 'STATE' | 'REASON' } | { ok: false; problem: 'DIFFERS'; expectedPaise: number };

export type SaveResult = { ok: true; id: string; number: string; grandPaise: number; waiting: number } | { ok: false; problems: Array<BillProblem | 'ITEM_GONE' | 'E_INVOICE' | 'TURNOVER' | 'NOT_SAVED' | 'SHOP_GAPS' | 'REMOVED' | 'CLOCK' | 'DISCOUNT_LIMIT' | 'LOCKED' | 'NO_SHIFT' | KadanProblem> };

/** A saved bill's receipt. `rows` are there only when the printer cannot write them and the window has to draw them. */
export interface ReceiptJob {
  billId: string;
  number: string;
  dots: number;
  rows: ReceiptRow[] | null;
}

/** Where receipts go: `queue:<name in Windows>`, `tcp:<address>`, or null for no printer; and the paper in it. */
export interface PrinterChoice {
  address: string | null;
  paper: 80 | 58;
}

export interface Setup {
  printer: PrinterChoice;
  /** The printers installed in Windows; null where there is no Windows or it does not say. */
  installed: string[] | null;
}

export interface CounterBridge {
  state(): Promise<CounterState>;
  scan(code: string): Promise<Item | null>;
  search(text: string): Promise<Item[]>;
  /** Items by a name that was spoken: 16,000 samples a second, a few seconds at most. Nothing of it is kept. Null: it did not work. */
  hear(pcm: Float32Array): Promise<Heard | null>;
  draft(lines: Line[], buyer: Buyer | null, whole: Off | null, customerId?: string | null): Promise<void>;
  /** Kadan goes on the account of the customer named here. `over`: the person has seen that it goes beyond the limit; where there are managers their PIN is asked instead (`allowKadan`). */
  save(lines: Line[], payments: Payment[], buyer: Buyer | null, whole: Off | null, customerId?: string | null, over?: boolean): Promise<SaveResult>;
  /** Put the bill being made aside. */
  hold(lines: Line[], buyer: Buyer | null, whole: Off | null, customerId?: string | null): Promise<void>;
  held(): Promise<Held[]>;
  /** Make this one the bill being made; `state` has it then. False: it is gone, or another one is on the screen. */
  resume(id: string): Promise<boolean>;
  unlock(id: string, pin: string): Promise<PinResult>;
  lock(): Promise<void>;
  /** A manager allows the discounts of this bill, which becomes the one being made. They reach as far as these need, and no further. */
  approve(id: string, pin: string, lines: Line[], buyer: Buyer | null, whole: Off | null, customerId?: string | null): Promise<PinResult>;
  /** A manager allows this customer to owe so much in all, on the bill being made. */
  allowKadan(id: string, pin: string, customerId: string, owedPaise: number): Promise<PinResult>;
  /** Customers by name or number, with what they owe; the first ones for an empty text. */
  findCustomers(text: string): Promise<KadanCustomer[]>;
  addCustomer(name: string, phone: string): Promise<AddResult>;
  /** Money a customer pays on their account. */
  receive(payment: AccountPayment): Promise<AccountResult>;
  shift(): Promise<ShiftView>;
  openShift(cashPaise: number): Promise<ShiftResult>;
  /** Money put into the drawer, or, below zero, taken out. */
  moveCash(amountPaise: number, reason: string): Promise<ShiftResult>;
  /** What was counted. A count that differs is refused once, with what was expected, and taken with a reason. */
  closeShift(countedPaise: number, reason: string | null): Promise<ShiftResult>;
  /** This counter's bills by their number, or a part of it; the latest ones for an empty text. */
  /** The items on keys, at today's prices. */
  quickKeys(): Promise<QuickKey[]>;
  /** What is on the keys from now on, in this order. They belong to this counter and need no line. */
  setQuickKeys(variantIds: string[]): Promise<QuickKey[]>;
  findBills(text: string): Promise<FoundBill[]>;
  soldBill(id: string): Promise<SoldBill | null>;
  /** Bills of the shop's other counters, by at least four signs of the number. Needs the line to the cloud. */
  askElsewhere(text: string): Promise<ElsewhereResult>;
  /** Take goods back. Where the shop has managers, one of them allows it. */
  giveBack(request: GiveBack, approver: { id: string; pin: string } | null): Promise<GiveBackResult>;
  /** A bill or credit note on A4, the last one if none is named; null when there is none, or it is only a payment. */
  sheet(id: string | null, lang: Lang): Promise<Sheet | null>;
  /** Print what the window shows for paper, by the printers of the system. False: it was called off. */
  printPage(): Promise<boolean>;
  /** The same as a PDF, where the person says. */
  savePdf(name: string): Promise<boolean>;
  /** Name and address of a business the shop knows by its GSTIN. */
  business(gstin: string): Promise<{ name: string; address: string } | null>;
  /** The receipt of a bill or a credit note, of the last one if none is named; null when there is none. */
  receipt(billId: string | null, lang: Lang): Promise<ReceiptJob | null>;
  /** Send it: in the printer's own letters, or the picture the window drew. False: it did not go. */
  print(billId: string, lang: Lang, picture: Uint8Array | null): Promise<boolean>;
  /** Become the counter of a shop with the one-time code its owner was shown. */
  join(code: string): Promise<JoinResult>;
  /** Ask the cloud now and not at the next turn. */
  refresh(): Promise<void>;
  /** A person says that the date of this PC is right although a bill bears a later one. */
  dateIsRight(): Promise<void>;
  /** Let the person choose the folder for the second copy, in a window of the system. False: none was chosen, or it cannot be written to. */
  copyTo(): Promise<boolean>;
  setup(): Promise<Setup>;
  /** Keep this printer from now on. False: that is no address of a printer, and nothing has changed. */
  usePrinter(choice: PrinterChoice): Promise<boolean>;
  /** A page that shows whether letters, Tamil and both edges come out; it is no bill and opens no drawer. */
  testPage(lang: Lang): Promise<Pick<ReceiptJob, 'dots' | 'rows'>>;
  printTest(lang: Lang, picture: Uint8Array | null): Promise<boolean>;
}

declare global {
  interface Window {
    counter: CounterBridge;
  }
}

export const CHANNELS = ['state', 'scan', 'search', 'hear', 'draft', 'save', 'receipt', 'print', 'setup', 'usePrinter', 'testPage', 'printTest', 'join', 'refresh', 'copyTo', 'dateIsRight', 'hold', 'held', 'resume', 'unlock', 'lock', 'approve', 'shift', 'openShift', 'moveCash', 'closeShift', 'quickKeys', 'setQuickKeys', 'findBills', 'soldBill', 'askElsewhere', 'giveBack', 'allowKadan', 'findCustomers', 'addCustomer', 'receive', 'sheet', 'printPage', 'savePdf', 'business'] as const satisfies ReadonlyArray<keyof CounterBridge>;
