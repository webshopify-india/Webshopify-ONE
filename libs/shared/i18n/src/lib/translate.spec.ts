import { describe, expect, it } from 'vitest';
import { adminDictionaries } from './admin.dictionary';
import { entryDictionaries } from './entry.dictionary';
import { posDictionaries } from './pos.dictionary';
import { receiptDictionaries } from './receipt.dictionary';
import { LANGS, formatInr, formatWhenInIndia, isLang, translate } from './translate';

describe('translate', () => {
  it('returns the Tamil string and falls back to English for a missing key', () => {
    expect(translate(adminDictionaries, 'ta', 'signIn.title')).toBe('உள்நுழைக');
    const dicts = { ta: {}, en: { only: 'English only' } };
    expect(translate(dicts, 'ta', 'only')).toBe('English only');
  });

  it('returns the key when neither dictionary has it, so gaps are visible', () => {
    expect(translate(adminDictionaries, 'en', 'does.not.exist')).toBe('does.not.exist');
  });

  it('substitutes parameters and leaves unknown placeholders in place', () => {
    expect(translate(adminDictionaries, 'en', 'dashboard.welcome', { name: 'Kavitha' })).toBe('Welcome, Kavitha');
    expect(translate({ ta: {}, en: { k: '{a} and {b}' } }, 'en', 'k', { a: 1 })).toBe('1 and {b}');
  });

  it('has every admin key in both languages', () => {
    const ta = Object.keys(adminDictionaries.ta).sort();
    const en = Object.keys(adminDictionaries.en).sort();
    expect(ta).toEqual(en);
    expect(LANGS).toEqual(['ta', 'en']);
    expect(isLang('ta') && isLang('en') && !isLang('hi')).toBe(true);
  });
});

describe.each([['counter', posDictionaries], ['receipt', receiptDictionaries]])('%s dictionary', (_name, dictionaries) => {
  it('has every key in both languages, with the same placeholders', () => {
    const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    expect(Object.keys(dictionaries.ta).sort()).toEqual(Object.keys(dictionaries.en).sort());
    for (const [key, en] of Object.entries(dictionaries.en)) expect(holes(dictionaries.ta[key]), key).toEqual(holes(en));
  });
});

describe('entry dictionary', () => {
  it('has every key in both languages and no empty string', () => {
    expect(Object.keys(entryDictionaries.ta).sort()).toEqual(Object.keys(entryDictionaries.en).sort());
    for (const lang of LANGS) {
      for (const [key, value] of Object.entries(entryDictionaries[lang])) expect(value.trim().length, `${lang} ${key}`).toBeGreaterThan(0);
    }
  });

  it('keeps the same placeholders in both languages', () => {
    const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const dicts of [entryDictionaries, adminDictionaries]) {
      for (const key of Object.keys(dicts.en)) expect(placeholders(dicts.ta[key]), key).toEqual(placeholders(dicts.en[key]));
    }
  });

  it('highlights words that are in the heading itself, in both languages', () => {
    for (const lang of LANGS) {
      const title = entryDictionaries[lang]['entry.hero.title'];
      const accent = entryDictionaries[lang]['entry.hero.accent'];
      expect(title.includes(accent), `${lang}: "${accent}" is not part of "${title}"`).toBe(true);
    }
  });

  it('names the demo length the same way everywhere it is written out', () => {
    for (const key of ['entry.nav.start', 'entry.hero.cta', 'entry.how.title', 'entry.pricing.demo.title', 'entry.meta.description']) {
      expect(entryDictionaries.en[key], key).toMatch(/5/);
      expect(entryDictionaries.ta[key], key).toMatch(/5/);
    }
  });
});

describe('formatWhenInIndia', () => {
  it('shows a moment on the shop’s clock, whatever clock the device keeps', () => {
    // A quarter to seven in the evening in London is a quarter past midnight, the next day, in India.
    expect(formatWhenInIndia('2026-12-30T18:45:00.000Z')).toBe('2026-12-31 00:15');
    expect(formatWhenInIndia(new Date('2027-04-01T03:30:59Z'))).toBe('2027-04-01 09:00');
    expect(formatWhenInIndia('not a date')).toBe('');
  });
});

describe('formatInr', () => {
  it('groups digits the Indian way with two decimals', () => {
    expect(formatInr(1248)).toBe('₹1,248.00');
    expect(formatInr(124500)).toBe('₹1,24,500.00');
    expect(formatInr(12345678.5)).toBe('₹1,23,45,678.50');
    expect(formatInr(86420, { decimals: 0 })).toBe('₹86,420');
    expect(formatInr(-250)).toBe('−₹250.00');
  });
});
