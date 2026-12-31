import type { CounterAnswer, CounterBills, CounterCustomers, CounterHello, CounterItems, CounterMessage } from '@webshopify-one/contracts';
import type { CounterStore } from './store';

/** What a counter asks of the cloud and tells it. All throw when the line is down. */
export interface Cloud {
  /** `lastBill`: the last one the cloud said it holds. */
  hello(lastBill: string | null): Promise<CounterHello>;
  send(messages: CounterMessage[]): Promise<CounterAnswer[]>;
  items(since: string | null, after: string | null): Promise<CounterItems>;
  /** Null: this cloud knows no customers yet. */
  customers(since: string | null, after: string | null): Promise<CounterCustomers | null>;
  /** Bills of the whole shop with this in their number, the latest first. */
  bills(number: string): Promise<CounterBills>;
}

/**
 * Bring the items up to date. `quiet` says when they may change under the cashier's hands: a price that moved between
 * the scan and the money would make a bill that no longer adds up. False: it stayed busy, and all of it is asked again
 * later. The bookmark moves only at the end, so whatever breaks off in between is repeated and nothing is left out.
 */
export async function pullItems(store: CounterStore, cloud: Cloud, quiet: () => Promise<boolean>): Promise<boolean> {
  const since = store.bookmark();
  let bookmark: string | null = null;
  let after: string | null = null;
  const seen = new Set<string>();
  let whole: boolean;
  do {
    const page: CounterItems = await cloud.items(since, after);
    // The first page's: what changed while the others were on their way comes with the next reading.
    bookmark ??= page.bookmark;
    whole = page.whole;
    if (!(await quiet())) return false;
    store.applyItems(page.items, page.gone);
    if (whole) for (const i of page.items) seen.add(i.variantId);
    after = page.after;
  } while (after !== null);
  // What a whole list does not name is no longer sold.
  if (whole) store.keepOnly(seen);
  store.setBookmark(bookmark);
  return true;
}
