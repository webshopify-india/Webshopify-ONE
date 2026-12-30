/**
 * What the QR code on one of the shop's own labels says (ADR-022).
 *
 * A barcode holds the item's number and nothing more. A QR code has room for
 * what else the label knows, so that one scan gives the counter all of it:
 *
 *     W1*<item>*Q<quantity>*P<price>*B<batch>*E<expiry>*D<packed on>
 *
 * `W1` says "one of our labels, first format"; `<item>` is a barcode the item
 * holds or its SKU; the rest are optional, each at most once, in any order:
 * `Q` the quantity in the item's unit, `P` the price in rupees for that
 * quantity, `B` the batch number, `E` and `D` dates as YYMMDD. A star cannot
 * be part of a barcode or a SKU, so no item's own code is ever taken for a
 * label. Parts with a letter this version does not know are passed over: a
 * later format may add some.
 *
 * A label that says nothing but the item carries the item's code as it is,
 * without `W1`: it then reads exactly as a barcode of that item would.
 *
 * This is the shop's own code, read by the shop's own counter. It is not a GS1
 * barcode and must not be dressed as one.
 */

export const LABEL_TAG = 'W1';
const STAR = '*';
/** What an item's own code may hold: the characters of a barcode or a SKU. */
const ITEM = /^[A-Za-z0-9._/-]{1,40}$/;

export interface LabelFacts {
  /** A barcode the item holds, or its SKU. */
  item: string;
  /** How much of it, in the item's unit, to three decimals at most. */
  quantity?: number;
  /** For how much, in rupees. */
  price?: number;
  batch?: string;
  /** The last day it is sold, as YYYY-MM-DD. */
  expiry?: string;
  /** The day it was packed or weighed, as YYYY-MM-DD. */
  packed?: string;
}

function short(date: string): string | null {
  const m = /^20(\d\d)-(\d\d)-(\d\d)$/.exec(date);
  if (!m) return null;
  const real = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== date ? null : m[1] + m[2] + m[3];
}

function long(yymmdd: string): string | null {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const date = `20${yymmdd.slice(0, 2)}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`;
  return short(date) === null ? null : date;
}

/** Whether a number has no more than so many decimals. */
function fits(value: number, decimals: number): boolean {
  const scaled = value * 10 ** decimals;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

/** The text of a label's QR code, or null when something on it cannot be said. */
export function labelCode(facts: LabelFacts): string | null {
  if (!ITEM.test(facts.item)) return null;
  const parts: string[] = [];
  if (facts.quantity !== undefined) {
    if (!(facts.quantity > 0) || facts.quantity >= 1_000_000 || !fits(facts.quantity, 3)) return null;
    parts.push('Q' + String(Math.round(facts.quantity * 1000) / 1000));
  }
  if (facts.price !== undefined) {
    if (!(facts.price > 0) || facts.price >= 10_000_000 || !fits(facts.price, 2)) return null;
    parts.push('P' + facts.price.toFixed(2));
  }
  if (facts.batch !== undefined) {
    // eslint-disable-next-line no-control-regex
    if (facts.batch.length < 1 || facts.batch.length > 40 || facts.batch.includes(STAR) || /[\u0000-\u001f]/.test(facts.batch) || facts.batch !== facts.batch.trim()) return null;
    parts.push('B' + facts.batch);
  }
  for (const [key, date] of [
    ['E', facts.expiry],
    ['D', facts.packed],
  ] as const) {
    if (date === undefined) continue;
    const yymmdd = short(date);
    if (yymmdd === null) return null;
    parts.push(key + yymmdd);
  }
  return parts.length === 0 ? facts.item : [LABEL_TAG, facts.item, ...parts].join(STAR);
}

/**
 * Read a scanned text as one of the shop's labels: its facts, null when it is
 * not a label at all, or an error when it starts as one and does not hold
 * together (a scan cut short, a label of someone else's making).
 */
export function readLabelCode(text: string): { facts: LabelFacts } | { error: 'LABEL_NOT_READ' } | null {
  if (text !== LABEL_TAG && !text.startsWith(LABEL_TAG + STAR)) return null;
  const [, item, ...rest] = text.split(STAR);
  if (item === undefined || !ITEM.test(item)) return { error: 'LABEL_NOT_READ' };
  const facts: LabelFacts = { item };
  const seen = new Set<string>();
  for (const part of rest) {
    const key = part[0];
    const value = part.slice(1);
    if (key === undefined || value === '') return { error: 'LABEL_NOT_READ' };
    if (seen.has(key)) return { error: 'LABEL_NOT_READ' };
    seen.add(key);
    if (key === 'Q') {
      const quantity = Number(value);
      if (!/^\d{1,6}(\.\d{1,3})?$/.test(value) || !(quantity > 0)) return { error: 'LABEL_NOT_READ' };
      facts.quantity = quantity;
    } else if (key === 'P') {
      const price = Number(value);
      if (!/^\d{1,7}\.\d{2}$/.test(value) || !(price > 0)) return { error: 'LABEL_NOT_READ' };
      facts.price = price;
    } else if (key === 'B') {
      if (value.length > 40) return { error: 'LABEL_NOT_READ' };
      facts.batch = value;
    } else if (key === 'E' || key === 'D') {
      const date = long(value);
      if (date === null) return { error: 'LABEL_NOT_READ' };
      if (key === 'E') facts.expiry = date;
      else facts.packed = date;
    }
    // Any other letter belongs to a later format: passed over.
  }
  return { facts };
}
