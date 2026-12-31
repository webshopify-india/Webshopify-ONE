/**
 * An invoice, bill of supply, cash memo or credit note on A4, ready to be drawn: every word and figure is worked out before
 * (`sheetOf`), so that the counter, the owner's page and a shared link show the same (ADR-037).
 */
export interface Sheet {
  lang: 'ta' | 'en';
  title: string;
  number: string;
  /** Not a shop's: said large on every page. */
  test: string | null;
  /** The sentence of a composition taxpayer, at the top (CGST Rules, 5(1)(f)). */
  above: string | null;
  shop: { name: string; lines: string[] };
  buyer: { label: string; name: string; lines: string[] } | null;
  facts: Array<{ label: string; value: string }>;
  columns: Array<{ text: string; numeric: boolean }>;
  rows: string[][];
  /** Tax by rate; null where none is asked. */
  taxes: { columns: string[]; rows: string[][] } | null;
  sums: Array<{ label: string; value: string; strong?: boolean }>;
  payments: Array<{ label: string; value: string }>;
  notes: string[];
  sign: string | null;
  /** What each copy is marked with (rule 48(1)): the buyer's, the transporter's, the shop's. Empty for what is no invoice. */
  copies: string[];
  /** For a file: the number without what a file's name may not have. */
  fileName: string;
}

/** A link that shows one bill to whoever has it. */
export interface SharedLink {
  /** On this very site: the page adds its own address before it. */
  path: string;
  expiresAt: string;
}
