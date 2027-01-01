import { isValidHsn } from '@webshopify-one/tax';

/**
 * Validation of catalogue import rows (F-INV-009, AC-INV-008), for the preview
 * in the browser. What is written is checked by the engine, by the same rules
 * in `apps/engine/src/rows.rs` (ADR-059): both are held to `import.cases.json`. Field names are the sample file's columns; common
 * aliases (English and Tamil headings) are mapped to them.
 */
export const IMPORT_COLUMNS = [
  'sku',
  'name',
  'name_ta',
  'category',
  'unit',
  'hsn',
  'tax_class',
  'mrp',
  'selling_price',
  'cost_price',
  'barcode',
  'is_loose',
  'reorder_level',
  'track_batches',
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];

const ALIASES: Record<string, ImportColumn> = {
  sku: 'sku',
  code: 'sku',
  item_code: 'sku',
  name: 'name',
  item: 'name',
  item_name: 'name',
  product: 'name',
  product_name: 'name',
  name_english: 'name',
  english_name: 'name',
  name_ta: 'name_ta',
  name_tamil: 'name_ta',
  tamil_name: 'name_ta',
  tamil: 'name_ta',
  'பெயர்': 'name_ta',
  category: 'category',
  group: 'category',
  unit: 'unit',
  uom: 'unit',
  hsn: 'hsn',
  hsn_code: 'hsn',
  hsn_sac: 'hsn',
  tax_class: 'tax_class',
  tax: 'tax_class',
  gst: 'tax_class',
  gst_rate: 'tax_class',
  mrp: 'mrp',
  selling_price: 'selling_price',
  price: 'selling_price',
  sale_price: 'selling_price',
  rate: 'selling_price',
  cost_price: 'cost_price',
  cost: 'cost_price',
  purchase_price: 'cost_price',
  barcode: 'barcode',
  ean: 'barcode',
  is_loose: 'is_loose',
  loose: 'is_loose',
  reorder_level: 'reorder_level',
  reorder: 'reorder_level',
  min_stock: 'reorder_level',
  track_batches: 'track_batches',
  by_batch: 'track_batches',
  batches: 'track_batches',
  batch_tracking: 'track_batches',
};

export interface ImportRow {
  row: number;
  sku?: string;
  name: string;
  nameTa?: string;
  category?: string;
  unitCode: string;
  hsnCode?: string;
  taxClassCode: string;
  mrp?: number;
  sellingPrice: number;
  costPrice?: number;
  barcode?: string;
  isLoose: boolean;
  reorderLevel?: number;
  /** Kept by batch, with expiry dates. Left out when the file does not say: an item already in the shop then keeps what it has. */
  trackBatches?: boolean;
}

export interface ImportRowError {
  row: number;
  field: string;
  message: string;
  /** Set for the errors a screen says in its reader's language. */
  code?: string;
}

export interface ImportContext {
  /** Known unit codes, upper case. */
  unitCodes: ReadonlySet<string>;
  /** Known tax class codes, upper case. */
  taxClassCodes: ReadonlySet<string>;
  /** Unit decimals by code, to check quantities such as reorder level. */
  unitDecimals?: ReadonlyMap<string, number>;
}

/**
 * Whether a selling price is above the item's MRP. No retail dealer may sell a packed commodity above the price on
 * it (Legal Metrology (Packaged Commodities) Rules, 2011, rule 18(2)). Goods without an MRP, sold loose, have no such limit.
 */
export function aboveMrp(sellingPrice: number, mrp: number | null | undefined): boolean {
  return mrp !== null && mrp !== undefined && sellingPrice > mrp;
}

/** Map arbitrary headers to the import columns; unknown headers are reported. */
export function mapHeaders(headers: readonly string[]): { mapping: Record<string, ImportColumn>; unknown: string[] } {
  const mapping: Record<string, ImportColumn> = {};
  const unknown: string[] = [];
  for (const h of headers) {
    const column = ALIASES[h] ?? (IMPORT_COLUMNS as readonly string[]).includes(h) ? ((ALIASES[h] ?? h) as ImportColumn) : undefined;
    if (column) mapping[h] = column;
    else unknown.push(h);
  }
  return { mapping, unknown };
}

const TRUE = new Set(['yes', 'y', 'true', '1', 'loose', 'ஆம்']);
const FALSE = new Set(['', 'no', 'n', 'false', '0', 'packed', 'இல்லை']);
const YES = new Set(['yes', 'y', 'true', '1', 'ஆம்']);
const NO = new Set(['no', 'n', 'false', '0', 'இல்லை']);

/** Validate rows (objects keyed by raw header). Row numbers are 1-based data rows (header excluded). */
export function parseImportRows(raw: readonly Record<string, string>[], ctx: ImportContext): { rows: ImportRow[]; errors: ImportRowError[] } {
  const rows: ImportRow[] = [];
  const errors: ImportRowError[] = [];
  const seenSku = new Map<string, number>();
  const seenBarcode = new Map<string, number>();
  // Union of keys: CSV rows share one header, JSON rows from the API may not.
  const headers = [...new Set(raw.flatMap((r) => Object.keys(r)))];
  const { mapping } = mapHeaders(headers);
  const get = (r: Record<string, string>, column: ImportColumn): string => {
    for (const [h, c] of Object.entries(mapping)) if (c === column) return (r[h] ?? '').trim();
    return '';
  };

  raw.forEach((r, i) => {
    const row = i + 1;
    const fail = (field: string, message: string, code?: string) => errors.push(code ? { row, field, message, code } : { row, field, message });
    const before = errors.length;

    const name = get(r, 'name');
    if (!name) fail('name', 'Required');
    else if (name.length > 120) fail('name', 'Up to 120 characters');
    const nameTa = get(r, 'name_ta') || undefined;
    if (nameTa && nameTa.length > 120) fail('name_ta', 'Up to 120 characters');

    const sku = get(r, 'sku') || undefined;
    if (sku) {
      if (!/^[A-Za-z0-9._/-]{1,40}$/.test(sku)) fail('sku', 'Letters, digits, . _ / - up to 40');
      else if (seenSku.has(sku.toUpperCase())) fail('sku', `Repeated in the file (row ${seenSku.get(sku.toUpperCase())})`);
      else seenSku.set(sku.toUpperCase(), row);
    }

    const unitCode = get(r, 'unit').toUpperCase() || 'PCS';
    if (!ctx.unitCodes.has(unitCode)) fail('unit', `Unknown unit ${unitCode}; known: ${[...ctx.unitCodes].join(', ')}`);

    const taxClassCode = normaliseTaxClass(get(r, 'tax_class'));
    if (!taxClassCode) fail('tax_class', 'Required (for example GST5, GST18, NIL, EXEMPT)');
    else if (!ctx.taxClassCodes.has(taxClassCode)) fail('tax_class', `Unknown tax class ${taxClassCode}; known: ${[...ctx.taxClassCodes].join(', ')}`);

    const hsnCode = get(r, 'hsn').replace(/\s/g, '') || undefined;
    if (hsnCode && !isValidHsn(hsnCode)) fail('hsn', '4, 6 or 8 digits');

    const sellingPrice = money(get(r, 'selling_price'));
    if (sellingPrice === undefined) fail('selling_price', 'Required, rupees with up to two decimals');
    const mrp = optionalMoney(get(r, 'mrp'), (m) => fail('mrp', m));
    const costPrice = optionalMoney(get(r, 'cost_price'), (m) => fail('cost_price', m));
    if (mrp !== undefined && sellingPrice !== undefined && aboveMrp(sellingPrice, mrp)) fail('selling_price', 'Above MRP', 'ABOVE_MRP');

    const barcodeRaw = get(r, 'barcode').replace(/\s/g, '');
    const barcode = barcodeRaw || undefined;
    if (barcode) {
      if (!/^[A-Za-z0-9-]{4,32}$/.test(barcode)) fail('barcode', '4 to 32 letters or digits');
      else if (/^\d{13}$/.test(barcode) && !isValidEan13(barcode)) fail('barcode', 'EAN-13 check digit does not match');
      else if (seenBarcode.has(barcode)) fail('barcode', `Repeated in the file (row ${seenBarcode.get(barcode)})`);
      else seenBarcode.set(barcode, row);
    }

    const looseRaw = get(r, 'is_loose').toLowerCase();
    let isLoose = false;
    if (TRUE.has(looseRaw)) isLoose = true;
    else if (!FALSE.has(looseRaw)) fail('is_loose', 'yes or no');

    const reorderRaw = get(r, 'reorder_level');
    let reorderLevel: number | undefined;
    if (reorderRaw) {
      const q = Number(reorderRaw);
      const decimals = ctx.unitDecimals?.get(unitCode) ?? 3;
      if (!Number.isFinite(q) || q < 0 || !new RegExp(`^\\d+(\\.\\d{1,${Math.max(decimals, 1)}})?$`).test(reorderRaw) || (decimals === 0 && !Number.isInteger(q))) {
        fail('reorder_level', decimals === 0 ? 'Whole number' : `Up to ${decimals} decimals`);
      } else reorderLevel = q;
    }

    const batchesRaw = get(r, 'track_batches').toLowerCase();
    let trackBatches: boolean | undefined;
    if (YES.has(batchesRaw)) trackBatches = true;
    else if (NO.has(batchesRaw)) trackBatches = false;
    else if (batchesRaw) fail('track_batches', 'yes or no');

    if (errors.length === before) {
      rows.push({ row, sku, name, nameTa, category: get(r, 'category') || undefined, unitCode, hsnCode, taxClassCode: taxClassCode as string, mrp, sellingPrice: sellingPrice as number, costPrice, barcode, isLoose, reorderLevel, trackBatches });
    }
  });
  return { rows, errors };
}

/** "5", "5%", "gst5", "GST 18", "nil", "exempt" → GST5 / GST18 / NIL / EXEMPT. */
export function normaliseTaxClass(value: string): string | undefined {
  const v = value.trim().toUpperCase().replace(/\s+/g, '');
  if (!v) return undefined;
  if (v === 'NIL' || v === '0' || v === '0%' || v === 'GST0') return 'NIL';
  if (v === 'EXEMPT' || v === 'EXEMPTED') return 'EXEMPT';
  const m = /^(?:GST)?(\d+(?:\.\d+)?)%?$/.exec(v);
  if (m) return `GST${m[1].replace('.', '_')}`;
  return v;
}

function money(value: string): number | undefined {
  const v = value.replace(/[₹,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return undefined;
  return Number(v);
}

function optionalMoney(value: string, fail: (message: string) => void): number | undefined {
  if (!value.trim()) return undefined;
  const m = money(value);
  if (m === undefined) fail('Rupees with up to two decimals');
  return m;
}

/** GS1 modulo-10 check digit for a 13-digit code. */
export function isValidEan13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false;
  const digits = code.split('').map(Number);
  const check = digits.pop() as number;
  const sum = digits.reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === check;
}
