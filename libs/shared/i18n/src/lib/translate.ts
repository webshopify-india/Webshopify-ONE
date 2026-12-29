/**
 * Minimal runtime localisation shared by the web applications and the POS.
 * Tamil and English are equals (design system README §2): every key exists in
 * both; English is the fallback only for a key missing in a dictionary, and
 * the key itself is returned when neither has it, so gaps are visible.
 */
export type Lang = 'ta' | 'en';

export const LANGS: readonly Lang[] = ['ta', 'en'] as const;

export type Dictionary = Record<string, string>;
export type Dictionaries = Record<Lang, Dictionary>;

export function isLang(value: unknown): value is Lang {
  return value === 'ta' || value === 'en';
}

export function translate(dicts: Dictionaries, lang: Lang, key: string, params?: Record<string, string | number>): string {
  const raw = dicts[lang][key] ?? dicts.en[key] ?? key;
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match));
}

/** Indian digit grouping with the rupee sign: 124500 → ₹1,24,500.00 */
export function formatInr(amount: number, options: { decimals?: number } = {}): string {
  const decimals = options.decimals ?? 2;
  const negative = amount < 0;
  const fixed = Math.abs(amount).toFixed(decimals);
  const [whole, fraction] = fixed.split('.');
  const last3 = whole.slice(-3);
  let rest = whole.slice(0, -3);
  let grouped = last3;
  while (rest.length > 2) {
    grouped = `${rest.slice(-2)},${grouped}`;
    rest = rest.slice(0, -2);
  }
  if (rest) grouped = `${rest},${grouped}`;
  return `${negative ? '−' : ''}₹${grouped}${fraction ? `.${fraction}` : ''}`;
}
