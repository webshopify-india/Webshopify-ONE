import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/** Opaque bearer or device token: 256 bits, base64url. */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Six-digit one-time passcode. */
export function newOtpCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/** Human-typeable one-time registration code: 8 characters from an unambiguous alphabet. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newRegistrationCode(): string {
  let code = '';
  for (let i = 0; i < 8; i += 1) code += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export function normaliseRegistrationCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z2-9]/g, '');
}

/**
 * Keyed hash for secrets stored at rest. High-entropy tokens would be safe
 * with a plain hash; low-entropy OTPs and registration codes need the key so
 * a database copy alone cannot be brute-forced offline.
 */
export function hashSecret(secret: string, value: string): string {
  return createHmac('sha256', secret).update(value).digest('base64url');
}

export function secretsEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export const TTL = {
  otpMs: 10 * 60 * 1000,
  sessionMs: 30 * 24 * 60 * 60 * 1000,
  registrationMs: 15 * 60 * 1000,
  deviceSessionMs: 365 * 24 * 60 * 60 * 1000,
} as const;

export const LIMITS = {
  otpRequestsPerHour: 5,
  otpVerifyAttempts: 5,
} as const;
