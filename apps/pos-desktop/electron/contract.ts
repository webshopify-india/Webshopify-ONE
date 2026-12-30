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

export interface CounterState {
  counter: string;
  roundToRupee: boolean;
  /** Bills saved here and not yet in the cloud. */
  waiting: number;
  /** The bill that was being made when the counter went off. */
  draft: Array<{ item: Item; qtyMilli: number }>;
}

export type SaveResult = { ok: true; number: string; grandPaise: number; waiting: number } | { ok: false; problems: Array<BillProblem | 'ITEM_GONE' | 'NOT_SAVED'> };

export interface CounterBridge {
  state(): Promise<CounterState>;
  scan(code: string): Promise<Item | null>;
  search(text: string): Promise<Item[]>;
  draft(lines: Line[]): Promise<void>;
  save(lines: Line[], payments: Payment[]): Promise<SaveResult>;
}

declare global {
  interface Window {
    counter: CounterBridge;
  }
}

export const CHANNELS = ['state', 'scan', 'search', 'draft', 'save'] as const satisfies ReadonlyArray<keyof CounterBridge>;
