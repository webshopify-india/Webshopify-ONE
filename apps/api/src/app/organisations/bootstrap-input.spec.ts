import { describe, expect, it } from 'vitest';
import { invoicePrefixFrom, parseBootstrapInput } from './bootstrap-input';

const valid = {
  legalName: 'Sri Murugan Stores',
  tradeName: 'Murugan Stores',
  tradeNameTa: 'ஸ்ரீ முருகன் ஸ்டோர்ஸ்',
  gstScheme: 'regular',
  gstin: '33ABCDE1234F1Z5',
  stateCode: '33',
  ownerName: 'Kavitha',
};

describe('parseBootstrapInput', () => {
  it('accepts a registered Tamil Nadu shop', () => {
    const result = parseBootstrapInput(valid);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.defaultLanguage).toBe('ta');
      expect(result.value.ownerName).toBe('Kavitha');
    }
  });

  it('defaults to an unregistered business when no scheme is given and owner name is optional', () => {
    const result = parseBootstrapInput({ legalName: 'A', tradeName: 'A' });
    expect(result.ok && result.value.gstScheme).toBe('unregistered');
    expect(result.ok && result.value.ownerName).toBeUndefined();
  });

  it('requires a GSTIN for regular and composition schemes', () => {
    const result = parseBootstrapInput({ ...valid, gstin: undefined });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.map((e) => e.field)).toContain('gstin');
  });

  it('rejects a GSTIN whose State digits differ from the State code', () => {
    const result = parseBootstrapInput({ ...valid, stateCode: '29' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.map((e) => e.field)).toContain('stateCode');
  });

  it('rejects a malformed GSTIN', () => {
    const result = parseBootstrapInput({ ...valid, gstin: '33ABC' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.map((e) => e.field)).toContain('gstin');
  });
});

describe('invoicePrefixFrom', () => {
  it('takes up to three Latin letters', () => {
    expect(invoicePrefixFrom('Murugan Stores')).toBe('MUR');
    expect(invoicePrefixFrom('AB Traders')).toBe('ABT');
  });
  it('falls back when the name has no Latin letters', () => {
    expect(invoicePrefixFrom('ஸ்ரீ முருகன்')).toBe('MN');
  });
});
