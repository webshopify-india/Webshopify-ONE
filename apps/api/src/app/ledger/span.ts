import { sql, type SQL } from 'drizzle-orm';

/** Days, both included, and where: a list of branches, or null for all and with that what names no branch. */
export interface Span { from: string; to: string; ids: readonly string[] | null }

export const inBranches = (ids: readonly string[] | null) => (column: SQL): SQL => (ids === null ? sql`true` : ids.length === 0 ? sql`false` : sql`${column} IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`);
/** The last day of a month written YYYY-MM. */
export const monthEnd = (month: string): string => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
