import { isGstin, stateName } from '@webshopify-one/tax';
import type { CreditNote } from '@webshopify-one/pos/credit';
import type { BillCustomer, KadanReceipt, NewCustomer } from '@webshopify-one/pos/kadan';
import { expectedPaise, type ShiftReport } from '@webshopify-one/pos/shift';
import { isCalendarDay } from '@webshopify-one/inventory';
import { billNumber, financialYear, type BillLine, type BillTotals, type BillType, type Payment, type Place, type Recipient, type Shop } from '@webshopify-one/pos/bill';

/** A bill as a counter sends it (`CounterStore.commit`). */
export interface SentBill extends BillTotals {
  id: string;
  number: string;
  type: BillType;
  billDate: string;
  createdAt: string;
  payments: Payment[];
  recipient: Recipient | null;
  /** The other State the goods go to. */
  place?: Place | null;
  shop: Shop;
  /** Who made it, and who allowed more than the counter may give; by name and membership. */
  by?: unknown;
  approvedBy?: unknown;
  shiftId?: unknown;
  /** On whose account it is; there where a part of it is kadan. */
  customer?: BillCustomer;
}

/** A person as the counter names them; null for anything else. A bill is not refused for it. */
export function personOf(v: unknown): { id: string; name: string } | null {
  const p = object(v) ? v : null;
  return p && UUID.test(String(p['id'])) && text(p['name'], 200) ? { id: String(p['id']), name: String(p['name']) } : null;
}

const ULID = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DIGITS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** The same 128 bits in the writing the database has a type for. */
export function uuidOf(ulid: string): string {
  let n = 0n;
  for (const c of ulid) n = n * 32n + BigInt(DIGITS.indexOf(c));
  const hex = n.toString(16).padStart(32, '0');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

/** And back into the writing of the counters. */
export function ulidOf(uuid: string): string {
  let n = BigInt(`0x${uuid.replace(/-/g, '')}`), out = '';
  for (let i = 0; i < 26; i++, n /= 32n) out = DIGITS[Number(n % 32n)] + out;
  return out;
}

/** Text the database can hold: it has no place for a zero character or half of a pair. */
const text = (v: unknown, most: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= most && !v.includes('\0') && !/\p{Surrogate}/u.test(v);
const maybe = (v: unknown, most: number) => v === null || text(v, most);
const whole = (v: unknown, least = 0): v is number => Number.isSafeInteger(v) && (v as number) >= least && (v as number) < 1e12;
const percent = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 500;
const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const moment = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) && !Number.isNaN(Date.parse(v));
const signed = (v: unknown): v is number => Number.isSafeInteger(v) && Math.abs(v as number) < 1e12;
export const isUlid = (v: unknown): v is string => typeof v === 'string' && ULID.test(v);

const line = (l: unknown): l is BillLine =>
  object(l) && UUID.test(String(l['variantId'])) && text(l['name'], 500) && maybe(l['nameTa'], 500) && text(l['unit'], 20) && maybe(l['hsnCode'], 8) &&
  // A counter of before IGST says nothing of it.
  (l['igstPaise'] === undefined || whole(l['igstPaise'])) &&
  whole(l['qtyMilli'], 1) && ['pricePaise', 'discountPaise', 'taxablePaise', 'cgstPaise', 'sgstPaise', 'cessPaise', 'totalPaise'].every((k) => whole(l[k])) && (l['mrpPaise'] === null || whole(l['mrpPaise'])) && percent(l['ratePercent']) && percent(l['cessPercent']);
const payment = (p: unknown): p is Payment => object(p) && ['cash', 'upi', 'card', 'kadan'].includes(String(p['mode'])) && whole(p['amountPaise'], 1) && (p['tenderedPaise'] === undefined || whole(p['tenderedPaise'], p['amountPaise'] as number));

const isRecipient = (r: unknown): r is Recipient | null => r === null || (object(r) && ['name', 'address', 'state', 'stateCode'].every((k) => text(r[k], 200)) && (r['gstin'] === undefined || isGstin(String(r['gstin']))));
const isPlace = (p: unknown) => p === undefined || p === null || (object(p) && stateName(String(p['stateCode'])) !== null);
const igstOf = (x: { igstPaise?: number }) => x.igstPaise ?? 0;
const isShop = (shop: unknown): shop is Shop => object(shop) && text(shop['name'], 300) && typeof shop['address'] === 'string' && text(JSON.stringify(shop), 4_000) && !/\\u0000|\\ud[89a-f]/i.test(JSON.stringify(shop));

const isCustomer = (c: unknown): c is BillCustomer => object(c) && UUID.test(String(c['id'])) && text(c['name'], 160) && maybe(c['nameTa'], 160);

/** Is it a bill at all? Not whether we like it: the counter has printed it, and the buyer has it in hand. */
export function isBill(body: unknown): body is SentBill {
  if (!object(body)) return false;
  const { lines, payments, recipient, shop } = body;
  return (
    ULID.test(String(body['id'])) && ['I', 'B', 'M', 'S'].includes(String(body['type'])) && text(body['number'], 16) && isCalendarDay(body['billDate']) && moment(body['createdAt']) &&
    ['taxablePaise', 'cgstPaise', 'sgstPaise', 'cessPaise', 'grandPaise'].every((k) => whole(body[k])) && (body['igstPaise'] === undefined || whole(body['igstPaise'])) && isPlace(body['place']) && Number.isSafeInteger(body['roundOffPaise']) &&
    Array.isArray(lines) && lines.length > 0 && lines.length <= 1_000 && lines.every(line) && Array.isArray(payments) && payments.length <= 20 && payments.every(payment) &&
    (body['customer'] === undefined ? payments.every((p) => p.mode !== 'kadan') : isCustomer(body['customer'])) &&
    isRecipient(recipient) && isShop(shop)
  );
}

/** Do its parts make the whole? A bill that does not was damaged on its way or by its disk. The database looks once more (migration 0017). */
export function addsUp(b: SentBill): boolean {
  const sum = (key: 'taxablePaise' | 'cgstPaise' | 'sgstPaise' | 'cessPaise' | 'totalPaise') => b.lines.reduce((n, l) => n + l[key], 0);
  const inter = (b.place ?? null) !== null;
  return (
    // One tax or the other two, by where the goods go.
    b.lines.every((l) => (inter ? l.cgstPaise === 0 && l.sgstPaise === 0 : igstOf(l) === 0)) && b.lines.reduce((n, l) => n + igstOf(l), 0) === igstOf(b) && (!inter || b.place?.stateCode !== b.shop.stateCode) &&
    b.lines.every((l) => l.taxablePaise + l.cgstPaise + l.sgstPaise + igstOf(l) + l.cessPaise === l.totalPaise && l.totalPaise === Math.round((l.qtyMilli * l.pricePaise) / 1000) - l.discountPaise) &&
    (['taxablePaise', 'cgstPaise', 'sgstPaise', 'cessPaise'] as const).every((k) => sum(k) === b[k]) &&
    Math.abs(b.roundOffPaise) <= 50 && sum('totalPaise') + b.roundOffPaise === b.grandPaise && b.payments.reduce((n, p) => n + p.amountPaise, 0) === b.grandPaise
  );
}

/** The place of a bill in the series of this very counter; null when its number is of no series here. */
export function sequenceOf(b: Pick<SentBill, 'number' | 'billDate'> & { type: BillType | 'C' }, branch: string, counter: string): number | null {
  const sequence = Number(/\/(\d{6})$/.exec(b.number)?.[1] ?? 0);
  return sequence > 0 && billNumber(b.type, branch, counter, financialYear(b.billDate), sequence) === b.number ? sequence : null;
}

/** A closed shift as a counter sends it (`CounterStore.closeShift`). */
export function isShift(body: unknown): body is ShiftReport {
  if (!object(body)) return false;
  const { moves, byMode, reason } = body;
  return (
    // A counter of before the returns or before kadan says nothing of them.
    ['returns', 'returnsPaise', 'cashReturnsPaise', 'receivedPaise', 'cashReceivedPaise'].every((k) => body[k] === undefined || whole(body[k])) && ((body['returns'] as number | undefined) ?? 0) < 1e9 &&
    isUlid(body['id']) && moment(body['openedAt']) && moment(body['closedAt']) && ['openingPaise', 'bills', 'salesPaise', 'countedPaise', 'firstCountPaise'].every((k) => whole(body[k])) && (body['bills'] as number) < 1e9 && signed(body['expectedPaise']) &&
    maybe(reason, 200) && Array.isArray(moves) && moves.length <= 1_000 && moves.every((m) => object(m) && moment(m['at']) && signed(m['amountPaise']) && m['amountPaise'] !== 0 && text(m['reason'], 200)) &&
    Array.isArray(byMode) && byMode.length <= 4 && new Set(byMode.map((m) => (object(m) ? m['mode'] : null))).size === byMode.length && byMode.every((m) => object(m) && ['cash', 'upi', 'card', 'kadan'].includes(String(m['mode'])) && whole(m['amountPaise']) && whole(m['unverifiedPaise']))
  );
}

/** What was there, what came in and what went out make what is expected; and a difference has its reason. */
export const shiftAddsUp = (s: ShiftReport): boolean => expectedPaise(s) === s.expectedPaise && s.byMode.reduce((n, m) => n + m.amountPaise, 0) === s.salesPaise && (s.countedPaise === s.expectedPaise || s.reason !== null);

/** A credit note as a counter sends it (`CounterStore.takeBack`). What it comes to is worked out again from the bill it is for. */
export type SentCredit = CreditNote & { shop: Shop; by?: unknown; approvedBy?: unknown; shiftId?: unknown };
export function isCredit(body: unknown): body is SentCredit {
  if (!object(body)) return false;
  const { lines, against } = body;
  return (
    isUlid(body['id']) && body['type'] === 'C' && text(body['number'], 16) && isCalendarDay(body['billDate']) && moment(body['createdAt']) && object(against) && isUlid(against['id']) && ['cash', 'upi', 'card', 'kadan'].includes(String(body['mode'])) && text(body['reason'], 200) &&
    typeof body['restock'] === 'boolean' && ['taxablePaise', 'cgstPaise', 'sgstPaise', 'cessPaise', 'grandPaise'].every((k) => whole(body[k])) && (body['igstPaise'] === undefined || whole(body['igstPaise'])) && isPlace(body['place']) && Number.isSafeInteger(body['roundOffPaise']) && isRecipient(body['recipient']) && isShop(body['shop']) &&
    Array.isArray(lines) && lines.length > 0 && lines.length <= 1_000 && lines.every((l) => line(l) && whole((l as unknown as Record<string, unknown>)['lineNo'], 1))
  );
}

/** Someone a counter wrote down (`CounterStore.addCustomer`). */
export function isNewCustomer(body: unknown): body is NewCustomer {
  if (!object(body) || !isUlid(body['id'])) return false;
  const c = body['customer'];
  return isCustomer(c) && object(c) && (c['phone'] === null || /^[6-9]\d{9}$/.test(String(c['phone']))) && maybe(c['address'], 300) && (c['limitPaise'] === null || whole(c['limitPaise']));
}

/** Money on an account (`CounterStore.receiveKadan`). */
export function isReceipt(body: unknown): body is KadanReceipt & { by?: unknown } {
  return object(body) && isUlid(body['id']) && body['type'] === 'R' && text(body['number'], 16) && isCalendarDay(body['billDate']) && moment(body['createdAt']) && isCustomer(body['customer']) && whole(body['amountPaise'], 1) && ['cash', 'upi', 'card'].includes(String(body['mode']));
}
