import { describe, expect, it } from 'vitest';
import { generatePin, hashPin, pinRejection, verifyPin } from './pin';

describe('PIN policy', () => {
  it('accepts four to six digits that are not trivial', () => {
    expect(pinRejection('2580')).toBeUndefined();
    expect(pinRejection('730194')).toBeUndefined();
    expect(pinRejection('1357')).toBeUndefined(); // steps of two are fine
  });

  it('rejects wrong lengths, non-digits, repeats and straight runs', () => {
    expect(pinRejection('123')).toBe('length');
    expect(pinRejection('1234567')).toBe('length');
    expect(pinRejection('12a4')).toBe('digits');
    expect(pinRejection('1111')).toBe('repeated');
    expect(pinRejection('000000')).toBe('repeated');
    expect(pinRejection('1234')).toBe('sequence');
    expect(pinRejection('987654')).toBe('sequence');
  });

  it('generates six-digit PINs that pass the policy', () => {
    for (let i = 0; i < 200; i++) {
      const pin = generatePin();
      expect(pin).toMatch(/^[0-9]{6}$/);
      expect(pinRejection(pin)).toBeUndefined();
    }
  });

  it('hashes with a fresh salt and verifies only the right PIN', () => {
    const a = hashPin('2580');
    const b = hashPin('2580');
    expect(a).not.toBe(b);
    expect(a.startsWith('scrypt$16384$8$1$')).toBe(true);
    expect(verifyPin('2580', a)).toBe(true);
    expect(verifyPin('2581', a)).toBe(false);
    expect(verifyPin('2580', null)).toBe(false);
    expect(verifyPin('2580', 'bcrypt$whatever')).toBe(false);
  });
});
