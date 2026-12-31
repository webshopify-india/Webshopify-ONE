/** What the shop said of its turnover, and what is still to be said (ADR-044). */
export interface TurnoverView {
  /** Only a shop under regular GST is asked. */
  asked: boolean;
  band: 'never' | 'before' | 'last' | null;
  /** The year the answer speaks of as the last one, e.g. 2025-26; null: there is none. */
  answeredFor: string | null;
  /** The financial year before this one. */
  lastYear: string;
  /** Never answered, or for an earlier year. */
  due: boolean;
  /** Taxed items whose HSN code has fewer digits than the shop must print. */
  shortHsn: number;
}
