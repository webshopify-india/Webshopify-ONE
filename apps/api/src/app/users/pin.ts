import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * Cashier PIN model (M05, Security-Architecture §13). A PIN unlocks a staff
 * identity on a shared counter PC, never the account: 4 to 6 digits, slow
 * hash (scrypt), five wrong attempts lock it for fifteen minutes.
 */
export const PIN_POLICY = {
  minLength: 4,
  maxLength: 6,
  maxFailedAttempts: 5,
  lockMinutes: 15,
} as const;

const SCRYPT = { N: 16384, r: 8, p: 1, keyLength: 32 } as const;

export type PinRejection = 'length' | 'digits' | 'repeated' | 'sequence';

/** Why a PIN is unacceptable, or undefined when it passes the policy. */
export function pinRejection(pin: string): PinRejection | undefined {
  if (!/^[0-9]+$/.test(pin)) return 'digits';
  if (pin.length < PIN_POLICY.minLength || pin.length > PIN_POLICY.maxLength) return 'length';
  if (/^(\d)\1+$/.test(pin)) return 'repeated';
  const steps = [...pin].slice(1).map((d, i) => Number(d) - Number(pin[i]));
  if (steps.every((s) => s === 1) || steps.every((s) => s === -1)) return 'sequence';
  return undefined;
}

/** A random six-digit PIN that passes the policy. */
export function generatePin(): string {
  for (;;) {
    const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
    if (!pinRejection(pin)) return pin;
  }
}

/** scrypt$N$r$p$salt$hash, all parameters stored so they can change later without a migration. */
export function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, SCRYPT.keyLength, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

export function verifyPin(pin: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const [scheme, n, r, p, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt') return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = scryptSync(pin, Buffer.from(saltB64, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
