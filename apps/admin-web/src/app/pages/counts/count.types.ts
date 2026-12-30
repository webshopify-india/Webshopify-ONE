/** What the stock count screens read from the API (WSO-040, ADR-018). */

export type CountPart = 'item' | 'batch' | 'none';
export type CountStatus = 'open' | 'posted' | 'cancelled';

export interface Category {
  id: string;
  name: string;
  nameTa: string | null;
}

export interface CountPartView {
  part: CountPart;
  batchId: string | null;
  batchNo: string | null;
  expiryDate: string | null;
  /** Null until this part has been counted. */
  lineId: string | null;
  countedQty: number | null;
  countedText: string | null;
  countedAt: string | null;
  countedBy: string | null;
  /** For those who may review, null for everyone else. */
  bookQty: number | null;
  bookText: string | null;
  difference: number | null;
  differenceText: string | null;
  /** While the count is open: what has come or gone since the part was counted. */
  movedSince: number | null;
  /** While the count is open: the figure was corrected by hand since; count the part again. */
  outdated: boolean | null;
}

export interface CountItemView {
  variantId: string;
  productId: string;
  name: string;
  nameTa: string | null;
  sku: string;
  unit: { code: string; name: string; nameTa: string | null; decimals: number };
  /** Kept by batch: counted batch by batch. Otherwise counted as a whole. */
  trackBatches: boolean;
  parts: CountPartView[];
}

export interface CountHeader {
  id: string;
  countNo: number;
  name: string | null;
  category: Category | null;
  branchId: string;
  status: CountStatus;
  startedAt: string;
  startedBy: string | null;
  closedAt: string | null;
  closedBy: string | null;
  closeReason: string | null;
  counted: number;
  /** Null for those who may not review. */
  differences: number | null;
}

export interface CountSummary {
  counted: number;
  differences: number;
  more: number;
  less: number;
  valueMore: number;
  valueLess: number;
  unvalued: number;
}

export interface CountView extends CountHeader {
  can: { enter: boolean; review: boolean; post: boolean };
  progress: { items: number; itemsCounted: number };
  summary: CountSummary | null;
  items: CountItemView[];
  more: boolean;
}

/** One part of one item on a sheet, as a key for what is being typed and what was just saved. */
export function partKey(item: Pick<CountItemView, 'variantId'>, part: Pick<CountPartView, 'part' | 'batchId'>): string {
  return `${item.variantId}:${part.part}:${part.batchId ?? ''}`;
}
