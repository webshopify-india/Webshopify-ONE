/** What a person types at the counter, read strictly: anything unclear is asked again and never guessed. */
const DECIMALS: Record<string, number> = { KG: 3, L: 3, M: 2 };

/** Sold by weight, volume or length: the quantity is asked. */
export const soldInParts = (unit: string) => (DECIMALS[unit] ?? 0) > 0;

/** "1.25" kg is 1250 thousandths; null for what is no quantity of this unit. */
export function qtyMilli(text: string, unit: string): number | null {
  const m = /^(\d{1,5})(?:\.(\d{1,3}))?$/.exec(text.trim().replace(/^\./, '0.'));
  if (!m || (m[2]?.length ?? 0) > (DECIMALS[unit] ?? 0)) return null;
  const milli = Number(m[1]) * 1000 + Number((m[2] ?? '').padEnd(3, '0'));
  return milli > 0 ? milli : null;
}

export const qtyText = (milli: number) => String(milli / 1000);

/** "500" or "499.50" rupees in paise; null for what is no amount. */
export function amountPaise(text: string): number | null {
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text.trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}
