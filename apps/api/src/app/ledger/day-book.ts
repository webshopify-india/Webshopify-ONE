import { MONEY_MODES, type DayBook, type DayBookEntry, type ExpenseCategory } from '@webshopify-one/contracts';

const paise = (n: number) => Math.round(n * 100);

/** What came in and went out, by the way it was paid; cancelled entries count no more. Added up in paise. */
export function byMode(entries: readonly DayBookEntry[]): DayBook['byMode'] {
  return MONEY_MODES.map((mode) => {
    const of = entries.filter((e) => e.mode === mode && e.cancelled === null).map((e) => paise(e.amount));
    const sum = (sign: 1 | -1) => of.filter((n) => n * sign > 0).reduce((a, b) => a + b * sign, 0) / 100;
    return { mode, in: sum(1), out: sum(-1) };
  }).filter((m) => m.in !== 0 || m.out !== 0);
}

/** What was spent on what, the most first. */
export function byCategory(entries: readonly DayBookEntry[]): DayBook['month'] {
  const sums = new Map<ExpenseCategory, number>();
  for (const e of entries) if (e.kind === 'expense' && e.category && e.cancelled === null) sums.set(e.category, (sums.get(e.category) ?? 0) - paise(e.amount));
  return [...sums].map(([category, amount]) => ({ category, amount: amount / 100 })).sort((a, b) => b.amount - a.amount);
}
