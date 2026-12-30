/** Shapes of the purchases API (apps/api/src/app/purchases), as the pages use them. */
export interface Branch {
  id: string;
  name: string;
  nameTa: string | null;
}

export type GstScheme = 'regular' | 'composition' | 'unregistered';

export interface Supplier {
  id: string;
  name: string;
  nameTa: string | null;
  phone: string | null;
  gstin: string | null;
  gstScheme: GstScheme;
  stateCode: string;
  address: string | null;
  paymentTermsDays: number;
  status: string;
  /** What the shop owes; negative when the supplier holds an advance. */
  dues: number;
}

export interface LedgerEntry {
  id: string;
  date: string;
  type: 'opening' | 'bill' | 'payment' | 'return' | 'cancellation' | 'adjustment';
  amount: number;
  balance: number;
  refType: string | null;
  refId: string | null;
  note: string | null;
}

export interface BillSummary {
  id: string;
  /** The branch that received the goods. */
  branchId: string;
  billDate: string;
  supplierId: string;
  supplierName: string;
  supplierNameTa: string | null;
  supplierInvoiceNo: string;
  grandTotal: number;
  returnedTotal: number;
  lineCount: number;
  /** Set when the bill was entered by mistake and cancelled. */
  cancelledAt: string | null;
}

export interface BillLine {
  id: string | null;
  lineNo: number;
  variantId: string;
  name: string;
  nameTa: string | null;
  sku: string;
  unit: { code: string; name: string; nameTa: string | null; decimals: number };
  qty: number;
  qtyText: string;
  unitCost: number;
  discount: number;
  taxableValue: number;
  taxRatePercent: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  lineTotal: number;
  stockUnitCost: number;
  batchNo: string | null;
  expiryDate: string | null;
  returnedQty: number;
  returnableQty: number;
}

export interface Bill {
  id: string | null;
  branchId: string;
  supplier: { id: string; name: string; nameTa: string | null };
  supplierInvoiceNo: string;
  billDate: string;
  taxTreatment: 'gst' | 'none';
  pricesIncludeTax: boolean;
  interState: boolean;
  grossValue: number;
  discountTotal: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  roundOff: number;
  grandTotal: number;
  note: string | null;
  createdBy: string | null;
  /** Set when the bill was entered by mistake and cancelled: it no longer counts and nothing more can be done with it. */
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  lines: BillLine[];
  returns: Array<{ id: string; returnDate: string; reference: string | null; reason: string | null; total: number; lines: Array<{ billLineId: string; qty: number; lineTotal: number }> }>;
  returnedTotal: number;
}

/** Today's date where the shops are, as a date field wants it. */
export function todayInIndia(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}
