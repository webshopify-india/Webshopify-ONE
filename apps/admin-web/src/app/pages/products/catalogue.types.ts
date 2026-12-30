export interface Unit {
  id: string;
  code: string;
  name: string;
  nameTa: string | null;
  decimals: number;
}

export interface TaxClassView {
  id: string;
  code: string;
  name: string;
  nameTa: string | null;
  ratePercent: number | null;
}

export interface ProductView {
  id: string;
  name: string;
  nameTa: string | null;
  categoryName: string | null;
  hsnCode: string | null;
  isLoose: boolean;
  /** Kept by batch: every purchase and stock entry of this item names its batch. */
  trackBatches: boolean;
  unit: Unit;
  taxClass: TaxClassView;
  variant: { id: string; sku: string; mrp: number | null; sellingPrice: number; costPrice: number | null; reorderLevel: number | null; /** The item's number inside a barcode that carries a weight or a price. */ scaleCode: number | null };
  barcodes: string[];
}

export interface ImportReport {
  mode: 'validate' | 'commit';
  total: number;
  valid: number;
  errors: Array<{ row: number; field: string; message: string; code?: string }>;
  created: number;
  updated: number;
}
