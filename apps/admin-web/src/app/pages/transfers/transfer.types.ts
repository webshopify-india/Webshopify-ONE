/** What the transfer screens read from the API (WSO-041, ADR-020). */

export type TransferStatus = 'in_transit' | 'received' | 'cancelled';

export interface BranchName {
  id: string;
  name: string;
  nameTa: string | null;
}

export interface TransferSummary {
  id: string;
  /** The number of the transfer, and of the delivery challan that may travel with the goods. */
  docNo: string;
  status: TransferStatus;
  from: BranchName;
  to: BranchName;
  /** Seen from the branch that was asked for: going out of it or coming in. */
  direction: 'out' | 'in' | null;
  sentAt: string;
  sentBy: string | null;
  closedAt: string | null;
  lines: number;
  /** At what the items cost on the day they were sent; lines without a cost price are in no sum. */
  value: number;
  unvalued: number;
}

export interface TransferLine {
  id: string;
  lineNo: number;
  variantId: string;
  name: string;
  nameTa: string | null;
  sku: string;
  hsnCode: string | null;
  unit: { code: string; name: string; nameTa: string | null; decimals: number };
  part: 'item' | 'batch' | 'none';
  batchId: string | null;
  batchNo: string | null;
  expiryDate: string | null;
  qtySent: number;
  qtySentText: string;
  /** Null while the transfer is on its way. */
  qtyReceived: number | null;
  qtyReceivedText: string | null;
  short: number | null;
  shortText: string | null;
  costPrice: number | null;
  value: number | null;
}

export interface BranchEnd extends BranchName {
  address: { line1?: string; line2?: string; city?: string; pincode?: string };
  stateCode: string;
}

export interface TransferView extends Omit<TransferSummary, 'from' | 'to' | 'direction' | 'lines'> {
  shop: { legalName: string; tradeName: string; gstin: string | null };
  from: BranchEnd;
  to: BranchEnd;
  note: string | null;
  closedBy: string | null;
  closeReason: string | null;
  lines: TransferLine[];
  /** What the signed-in person may do with it now. */
  can: { receive: boolean; cancel: boolean };
}
