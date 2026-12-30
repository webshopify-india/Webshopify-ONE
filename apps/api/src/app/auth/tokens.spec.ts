import { describe, expect, it } from 'vitest';
import { hashSecret, newOtpCode, newRegistrationCode, newToken, normaliseRegistrationCode, secretsEqual } from './tokens';

describe('tokens', () => {
  it('makes distinct 256-bit tokens', () => {
    const a = newToken();
    const b = newToken();
    expect(a).not.toBe(b);
    expect(Buffer.from(a, 'base64url')).toHaveLength(32);
  });

  it('makes six-digit passcodes', () => {
    for (let i = 0; i < 50; i += 1) expect(newOtpCode()).toMatch(/^[0-9]{6}$/);
  });

  it('makes registration codes without ambiguous characters and normalises user input', () => {
    const code = newRegistrationCode();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(normaliseRegistrationCode(` ${code.toLowerCase()} `)).toBe(code.replace('-', ''));
  });

  it('hashes with the key and compares in constant time', () => {
    const h1 = hashSecret('k1', '123456');
    const h2 = hashSecret('k2', '123456');
    expect(h1).not.toBe(h2);
    expect(secretsEqual(h1, hashSecret('k1', '123456'))).toBe(true);
    expect(secretsEqual(h1, h2)).toBe(false);
    expect(secretsEqual('short', 'longer-value')).toBe(false);
  });
});
