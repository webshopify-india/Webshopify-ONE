import { gs1CheckDigit, hasGs1CheckDigit, verifierDigit } from './check-digit';
import { readLabelCode, type LabelFacts } from './label-code';

/**
 * A shop's own barcodes (F-INV-004, AC-INV-003, ADR-021).
 *
 * Numbers a shop makes up for itself are "restricted circulation numbers" in
 * the GS1 General Specifications (Release 26.0, sections 1.2.2.2.1, 2.1.11 and
 * 2.1.12.2): they start with 04 (any company may use it for its own items) or
 * with 02 or 20 to 29 (kept for use inside a country or a company, as the
 * national GS1 office lays down), they are printed as EAN-13 and they mean
 * nothing outside the shop. A number under a real GS1 prefix, such as India's
 * 890, is never made here: it belongs to whoever GS1 licensed it to.
 */

/** Prefixes for an item of fixed measure numbered by the shop. */
export const ITEM_PREFIXES: readonly string[] = ['04', '02', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29'];
/** Prefixes for goods sold by weight or measure, whose barcode carries the weight or the price. */
export const WEIGHED_PREFIXES: readonly string[] = ['02', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29'];

export type WeighedValue = 'weight' | 'price';

export interface BarcodeScheme {
  /** Two digits that start every number the shop gives an item. */
  itemPrefix: string;
  /** Two digits that start a barcode carrying a weight or a price; null while the shop does not use them. */
  weighedPrefix: string | null;
  /** Digits of the item's scale code inside such a barcode: 4, 5 or 6. */
  weighedItemDigits: number;
  /** Whether a verifier digit stands between the scale code and the value. */
  weighedVerifier: boolean;
  /** What the value is: the weight or measure in the item's unit, or the price in rupees. */
  weighedValue: WeighedValue;
  /** Digits after the decimal point in the value. */
  weighedDecimals: number;
}

export const DEFAULT_SCHEME: BarcodeScheme = {
  itemPrefix: '04',
  weighedPrefix: null,
  weighedItemDigits: 5,
  weighedVerifier: false,
  weighedValue: 'weight',
  weighedDecimals: 3,
};

export interface SchemeError {
  field: string;
  message: string;
  code: string;
}

/** Digits left for the weight or the price: ten, less the scale code and the verifier. */
export function valueDigits(scheme: Pick<BarcodeScheme, 'weighedItemDigits' | 'weighedVerifier'>): number {
  return 10 - scheme.weighedItemDigits - (scheme.weighedVerifier ? 1 : 0);
}

/** The largest scale code the scheme has room for. */
export function maxScaleCode(scheme: Pick<BarcodeScheme, 'weighedItemDigits'>): number {
  return 10 ** scheme.weighedItemDigits - 1;
}

/** The largest weight or price one barcode can carry. */
export function maxWeighedValue(scheme: BarcodeScheme): number {
  return (10 ** valueDigits(scheme) - 1) / 10 ** scheme.weighedDecimals;
}

/**
 * Check a scheme as sent by the admin. The four layouts allowed are the ones
 * the GS1 General Specifications recommend (table 2-29): five digits and a
 * verifier before four of value, four and a verifier before five, six before
 * four, five before five.
 */
export function parseScheme(body: Record<string, unknown>): { value: BarcodeScheme; errors: SchemeError[] } {
  const errors: SchemeError[] = [];
  const text = (key: string) => (typeof body[key] === 'string' ? (body[key] as string).trim() : body[key]);

  const itemPrefix = text('itemPrefix');
  if (typeof itemPrefix !== 'string' || !ITEM_PREFIXES.includes(itemPrefix)) {
    errors.push({ field: 'itemPrefix', message: '04, 02 or 20 to 29: the prefixes kept for numbers a shop gives its own items', code: 'PREFIX_NOT_RESTRICTED' });
  }

  const rawWeighed = text('weighedPrefix');
  const weighedPrefix = rawWeighed === null || rawWeighed === undefined || rawWeighed === '' ? null : rawWeighed;
  if (weighedPrefix !== null && (typeof weighedPrefix !== 'string' || !WEIGHED_PREFIXES.includes(weighedPrefix))) {
    errors.push({ field: 'weighedPrefix', message: '02 or 20 to 29, or empty when the shop has no such barcodes', code: 'PREFIX_NOT_RESTRICTED' });
  } else if (weighedPrefix !== null && weighedPrefix === itemPrefix) {
    errors.push({ field: 'weighedPrefix', message: 'Not the prefix of the item numbers: a scanner could not tell the two apart', code: 'PREFIXES_CLASH' });
  }

  const weighedItemDigits = body['weighedItemDigits'];
  const weighedVerifier = body['weighedVerifier'];
  if (typeof weighedVerifier !== 'boolean') errors.push({ field: 'weighedVerifier', message: 'true or false', code: 'REQUIRED' });
  if (typeof weighedItemDigits !== 'number' || ![4, 5, 6].includes(weighedItemDigits)) {
    errors.push({ field: 'weighedItemDigits', message: '4, 5 or 6', code: 'ITEM_DIGITS' });
  } else if (typeof weighedVerifier === 'boolean') {
    const left = valueDigits({ weighedItemDigits, weighedVerifier });
    if (left !== 4 && left !== 5) {
      errors.push({ field: 'weighedItemDigits', message: 'Leaves four or five digits for the value: 5 or 4 digits with a verifier, 6 or 5 without', code: 'LAYOUT' });
    }
  }

  const weighedValue = body['weighedValue'];
  if (weighedValue !== 'weight' && weighedValue !== 'price') errors.push({ field: 'weighedValue', message: 'weight or price', code: 'REQUIRED' });

  const weighedDecimals = body['weighedDecimals'];
  const mostDecimals = weighedValue === 'price' ? 2 : 3;
  if (typeof weighedDecimals !== 'number' || !Number.isInteger(weighedDecimals) || weighedDecimals < 0 || weighedDecimals > mostDecimals) {
    errors.push({ field: 'weighedDecimals', message: weighedValue === 'price' ? '0, 1 or 2' : '0, 1, 2 or 3', code: 'DECIMALS' });
  }

  return {
    value: {
      itemPrefix: itemPrefix as string,
      weighedPrefix: weighedPrefix as string | null,
      weighedItemDigits: weighedItemDigits as number,
      weighedVerifier: weighedVerifier as boolean,
      weighedValue: weighedValue as WeighedValue,
      weighedDecimals: weighedDecimals as number,
    },
    errors,
  };
}

/** The largest running number an item barcode has room for: ten digits. */
export const MAX_ITEM_SEQUENCE = 9_999_999_999;

/** The number the shop gives an item: the prefix, a running number of ten digits and the check digit. */
export function inStoreNumber(itemPrefix: string, sequence: number): string {
  if (!ITEM_PREFIXES.includes(itemPrefix)) throw new Error('not a prefix for in-store numbers');
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > MAX_ITEM_SEQUENCE) throw new Error('the running number has one to ten digits');
  const body = itemPrefix + String(sequence).padStart(10, '0');
  return body + gs1CheckDigit(body);
}

export type WeighedCodeError = 'NOT_IN_USE' | 'SCALE_CODE_TOO_LONG' | 'VALUE_NOT_POSITIVE' | 'VALUE_TOO_FINE' | 'VALUE_TOO_LARGE';

/** Value as a whole number of the scheme's smallest step, or null when it has more decimals than the scheme keeps. */
function steps(value: number, decimals: number): number | null {
  const scaled = value * 10 ** decimals;
  const whole = Math.round(scaled);
  return Math.abs(scaled - whole) < 1e-6 ? whole : null;
}

/** The barcode for some weight (or price) of an item: prefix, scale code, verifier if the scheme has one, value, check digit. */
export function weighedCode(scheme: BarcodeScheme, scaleCode: number, value: number): { code: string } | { error: WeighedCodeError } {
  if (scheme.weighedPrefix === null) return { error: 'NOT_IN_USE' };
  if (!Number.isInteger(scaleCode) || scaleCode < 1 || scaleCode > maxScaleCode(scheme)) return { error: 'SCALE_CODE_TOO_LONG' };
  if (!(value > 0)) return { error: 'VALUE_NOT_POSITIVE' };
  const whole = steps(value, scheme.weighedDecimals);
  if (whole === null) return { error: 'VALUE_TOO_FINE' };
  const digits = valueDigits(scheme);
  if (whole > 10 ** digits - 1) return { error: 'VALUE_TOO_LARGE' };
  const field = String(whole).padStart(digits, '0');
  const body = scheme.weighedPrefix + String(scaleCode).padStart(scheme.weighedItemDigits, '0') + (scheme.weighedVerifier ? verifierDigit(field) : '') + field;
  return { code: body + gs1CheckDigit(body) };
}

export type ScanReading =
  /** Not one of the shop's weight or price barcodes: look it up as it stands. */
  | { kind: 'plain'; code: string }
  /** A weight or price barcode: the item by its scale code, and what the barcode carries. */
  | { kind: 'weighed'; code: string; scaleCode: number; value: number; valueIs: WeighedValue }
  /** The QR code of one of the shop's own labels: the item's code and what else the label says. */
  | { kind: 'label'; code: string; facts: LabelFacts }
  /**
   * Looks like a weight or price barcode and its verifier digit does not agree, or starts as one of the shop's
   * labels and does not hold together: misread, cut short or of another making.
   */
  | { kind: 'damaged'; code: string; reason: 'VERIFIER_MISMATCH' | 'LABEL_NOT_READ' };

/** Read what a scanner sent. Spaces are dropped, except inside a label's own text; nothing else is corrected. */
export function readScan(scheme: BarcodeScheme, scanned: string): ScanReading {
  const label = readLabelCode(scanned.trim());
  if (label !== null) return 'facts' in label ? { kind: 'label', code: scanned.trim(), facts: label.facts } : { kind: 'damaged', code: scanned.trim(), reason: label.error };
  const code = scanned.replace(/\s/g, '');
  if (scheme.weighedPrefix === null || !/^\d{13}$/.test(code) || !code.startsWith(scheme.weighedPrefix) || !hasGs1CheckDigit(code)) return { kind: 'plain', code };
  const item = code.slice(2, 2 + scheme.weighedItemDigits);
  const field = code.slice(12 - valueDigits(scheme), 12);
  if (scheme.weighedVerifier && Number(code[2 + scheme.weighedItemDigits]) !== verifierDigit(field)) return { kind: 'damaged', code, reason: 'VERIFIER_MISMATCH' };
  return { kind: 'weighed', code, scaleCode: Number(item), value: Number(field) / 10 ** scheme.weighedDecimals, valueIs: scheme.weighedValue };
}

/**
 * What a weight or price barcode means for an item: how much of it and for how
 * much. A weight is taken as it stands and priced at the item's price; a price
 * is taken as it stands and the quantity worked back from the item's price.
 */
export function weighedSale(reading: { value: number; valueIs: WeighedValue }, item: { sellingPrice: number; unitDecimals: number }): { quantity: number; price: number } | { error: 'QUANTITY_NOT_IN_UNIT' | 'NO_PRICE' } {
  const round = (n: number, decimals: number) => Math.round((n + Number.EPSILON) * 10 ** decimals) / 10 ** decimals;
  if (reading.valueIs === 'weight') {
    if (steps(reading.value, item.unitDecimals) === null) return { error: 'QUANTITY_NOT_IN_UNIT' };
    return { quantity: reading.value, price: round(reading.value * item.sellingPrice, 2) };
  }
  if (!(item.sellingPrice > 0)) return { error: 'NO_PRICE' };
  return { quantity: round(reading.value / item.sellingPrice, item.unitDecimals), price: reading.value };
}
