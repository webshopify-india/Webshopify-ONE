import { describe, expect, it } from 'vitest';
import { adminDictionaries } from './admin.dictionary';
import { LANGS, formatInr, isLang, translate } from './translate';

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

describe('formatInr', () => {
  it('groups digits the Indian way with two decimals', () => {
    expect(formatInr(1248)).toBe('₹1,248.00');
    expect(formatInr(124500)).toBe('₹1,24,500.00');
    expect(formatInr(12345678.5)).toBe('₹1,23,45,678.50');
    expect(formatInr(86420, { decimals: 0 })).toBe('₹86,420');
    expect(formatInr(-250)).toBe('−₹250.00');
  });
});
