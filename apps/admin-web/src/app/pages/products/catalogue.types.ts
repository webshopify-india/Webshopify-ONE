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
  unit: Unit;
  taxClass: TaxClassView;
  variant: { id: string; sku: string; mrp: number | null; sellingPrice: number; costPrice: number | null; reorderLevel: number | null };
  barcodes: string[];
}

export interface ImportReport {
  mode: 'validate' | 'commit';
  total: number;
  valid: number;
  errors: Array<{ row: number; field: string; message: string }>;
  created: number;
  updated: number;
}
