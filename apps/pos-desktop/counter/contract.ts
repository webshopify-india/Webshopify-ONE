import type { CounterGap } from '@webshopify-one/contracts';
import type { ClockFault } from './clock';
import type { Lang } from '@webshopify-one/i18n';
import type { ReceiptRow } from '@webshopify-one/pos/receipt-row';
import type { BillProblem, Payment } from '@webshopify-one/pos/bill';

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
}

/** Who buys, where the bill says so. The State is the shop's own: the counter bills no other yet. */
export interface Buyer {
  name: string;
  address: string;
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
  /** The State of the shop, by name. */
  state: string;
  /** Is there a printer to send receipts to? */
  printer: boolean;
  /** Bills saved here and not yet in the cloud. */
  waiting: number;
  /** The bill that was being made when the counter went off. */
  draft: Array<{ item: Item; qtyMilli: number }>;
  buyer: Buyer | null;
}

export type SaveResult = { ok: true; id: string; number: string; grandPaise: number; waiting: number } | { ok: false; problems: Array<BillProblem | 'ITEM_GONE' | 'NOT_SAVED' | 'SHOP_GAPS' | 'REMOVED' | 'CLOCK'> };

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
  draft(lines: Line[], buyer: Buyer | null): Promise<void>;
  save(lines: Line[], payments: Payment[], buyer: Buyer | null): Promise<SaveResult>;
  /** The receipt of a bill, of the last one if none is named; null when there is none. */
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

export const CHANNELS = ['state', 'scan', 'search', 'draft', 'save', 'receipt', 'print', 'setup', 'usePrinter', 'testPage', 'printTest', 'join', 'refresh', 'copyTo', 'dateIsRight'] as const satisfies ReadonlyArray<keyof CounterBridge>;
