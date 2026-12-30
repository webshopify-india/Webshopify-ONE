import type { BarcodeScheme } from '@webshopify-one/catalogue/barcode';

/** `GET /catalogue/barcode-scheme`. */
export interface SchemeView {
  scheme: BarcodeScheme;
  itemsNumbered: number;
  largestScaleCode: number | null;
  can: { manage: boolean };
}

/** A label's paper: its size in millimetres, the width of one barcode module and the height of the bars. */
export interface LabelSize {
  id: string;
  widthMm: number;
  heightMm: number;
  moduleMm: number;
  barsMm: number;
}

/**
 * The sizes offered. One module is 0.375 mm on both: three dots of a printer of
 * 203 dots to the inch, and inside what the GS1 General Specifications allow at
 * the counter (0.264 to 0.660 mm, table 5-44). An EAN-13 with its quiet zones
 * is then 42.4 mm wide, which is why no narrower label is offered. The bars are
 * shorter than the standard's 18 mm and more: these are small labels.
 */
export const LABEL_SIZES: readonly LabelSize[] = [
  { id: '50x25', widthMm: 50, heightMm: 25, moduleMm: 0.375, barsMm: 8 },
  { id: '50x38', widthMm: 50, heightMm: 38, moduleMm: 0.375, barsMm: 15 },
];

/** Room kept free left and right of the barcode on any label, in millimetres. */
export const LABEL_SIDE_MM = 1.5;

/** The most labels one print is made of. */
export const MOST_LABELS = 200;

/** One label as it is drawn. */
export interface LabelView {
  key: string;
  name: string;
  /** The name in the other language, when both are printed. */
  second: string | null;
  code: string;
  /** Beside the price: how much at what rate, or the item's own code. */
  detail: string;
  price: string;
  /** The maximum retail price, when the item has one. */
  mrp: string | null;
}
