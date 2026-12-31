/** What a shop sold and bought in a month or a quarter, in the tables of FORM GSTR-1 and GSTR-3B (ADR-038, ADR-039). Amounts are rupees. */
export interface GstSums { taxableValue: number; igst: number; cgst: number; sgst: number; cess: number }
export interface GstTable extends GstSums { table: 'b2b' | 'b2cl' | 'b2cs' | 'cdnr' | 'cdnur'; /** Documents; for b2cs, lines of the table. */ count: number }

export interface GstReport {
  from: string;
  /** The last day of the period. */
  to: string;
  /** The registration it is for; null: the shop had none on these bills. */
  gstin: string | null;
  /** All registrations with bills in the period, or this one. */
  gstins: string[];
  /** Documents of the period made without this registration: in the Excel file's sales register only. */
  outside: number;
  /** Only what the caller's own branches sold: not enough for a return. */
  partial: boolean;
  /** Bills and credit notes of counters that are test builds, and whether they are in these figures. */
  test: { documents: number; included: boolean };
  /** A shop under the composition scheme, or without registration, files no GSTR-1. */
  files: boolean;
  bills: { count: number; amount: number };
  notes: { count: number; amount: number };
  tables: GstTable[];
  /** Sales at 0%, less what came back. */
  nil: { nilRated: number; exempt: number };
  /** Table 12, and what it lacks. */
  hsn: Array<GstSums & { registered: boolean; hsnCode: string | null; uqc: string; ratePercent: number; qty: number; value: number }>;
  /** Value sold without an HSN code of as many digits as the shop's turnover asks for. */
  withoutHsn: number;
  hsnDigits: 4 | 6;
  /** Table 13: the numbers used, by series. */
  series: Array<{ credit: boolean; first: string; last: string; count: number; /** Used at the counter and not arrived here. */ missing: number }>;
  /** From the shop's own books, to compare with what the portal fills in; null for a shop that files none. */
  summary: {
    outward: GstSums;
    untaxed: number;
    interState: Array<{ stateCode: string; state: string; taxableValue: number; igst: number }>;
    /** Null: these bills were not made under the registration the shop has now. */
    credit: GstSums | null;
    inwardUntaxed: { interState: number; intraState: number };
  } | null;
  /** Suppliers' bills by their date, without cancelled ones. */
  purchases: { count: number; amount: number; returns: { count: number; amount: number }; /** Tax on bills of suppliers whose GSTIN is not known here: no credit. */ taxWithoutGstin: number };
  /** Counters that have not been heard of since the period ended. */
  silent: string[];
  /** Messages of counters that were not taken, whatever their day. */
  refused: number;
}
