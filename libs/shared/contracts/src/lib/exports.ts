/** The last downloads of all the shop's data (ADR-045). `whole`: it went out to its end. */
export interface ExportsView {
  last: Array<{ at: string; by: string; whole: boolean }>;
}
