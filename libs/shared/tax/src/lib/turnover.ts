/**
 * What follows from a business's aggregate turnover, of all registrations of one PAN together (RC-108). The two rules ask
 * for different years: HSN digits go by the year before this one (Notification 78/2020), e-invoices by any year since
 * 2017-18 (Notification 13/2020 as amended by 70/2020 and 10/2023). Both draw the line above five crore rupees today.
 */
export const TURNOVER_BANDS = ['never', 'before', 'last'] as const;
/** `never`: above the line in no year since 2017-18. `before`: in an earlier year, but not in the last. `last`: in the last. */
export type TurnoverBand = (typeof TURNOVER_BANDS)[number];

export const hsnDigitsOf = (band: TurnoverBand | null): 4 | 6 => (band === 'last' ? 6 : 4);
/** Once above the line, for good. */
export const makesEInvoices = (band: TurnoverBand | null): boolean => band === 'before' || band === 'last';

/** The financial year a day is in, by the year it begins. */
export const yearOf = (day: string): number => Number(day.slice(0, 4)) - (day.slice(5, 7) < '04' ? 1 : 0);
export const yearName = (begins: number): string => `${begins}-${String((begins + 1) % 100).padStart(2, '0')}`;
