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
  ownerPhone: '98765 43210',
};

describe('parseBootstrapInput', () => {
  it('accepts a registered Tamil Nadu shop and normalises the phone', () => {
    const result = parseBootstrapInput(valid);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.ownerPhone).toBe('9876543210');
      expect(result.value.defaultLanguage).toBe('ta');
    }
  });

  it('defaults to an unregistered business when no scheme is given', () => {
    const result = parseBootstrapInput({ ...valid, gstScheme: undefined, gstin: undefined });
    expect(result.ok && result.value.gstScheme).toBe('unregistered');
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

  it('rejects a malformed GSTIN and a short phone', () => {
    const result = parseBootstrapInput({ ...valid, gstin: '33ABC', ownerPhone: '12345' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const fields = result.errors.map((e) => e.field);
      expect(fields).toContain('gstin');
      expect(fields).toContain('ownerPhone');
    }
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
