import { createCipheriv, createDecipheriv, createHash, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, sign, verify, type KeyObject } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';

/**
 * A counter's message on paper, so to speak: a line of a file on a USB stick or in another folder, for the day its PC does
 * not start again (ADR-028). Only the cloud can read it, since it holds names and addresses of buyers; and it is signed by the
 * counter, since whoever brings the file could otherwise write bills of their own into it. Each line stands alone: a file
 * torn at its end loses its last line and no other.
 */
export interface Sealed {
  v: 1;
  /** The counter. */
  t: string;
  /** Which key of the cloud it was sealed for. */
  k: string;
  /** The sender's half of the secret, made for this line only. */
  e: string;
  i: string;
  d: string;
  s: string;
}

/** The most a message may unpack to: a bill of a thousand lines is about half of it. */
const LARGEST = 1_000_000;

export const publicKeyFrom = (spki: string): KeyObject => createPublicKey({ key: Buffer.from(spki, 'base64'), format: 'der', type: 'spki' });
export const spkiOf = (key: KeyObject): string => key.export({ type: 'spki', format: 'der' }).toString('base64');
export const keyName = (spki: string): string => createHash('sha256').update(spki).digest('base64url').slice(0, 12);

const signed = (l: Omit<Sealed, 's'>) => Buffer.from([l.v, l.t, l.k, l.e, l.i, l.d].join('.'));
const secret = (own: KeyObject, theirs: KeyObject, l: Pick<Sealed, 't' | 'e'>) => Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey: own, publicKey: theirs }), l.e, `wso-rescue-v1.${l.t}`, 32));

export function seal(message: { key: string; type: string; body: unknown }, terminalId: string, cloudKey: string, counterKey: KeyObject): string {
  const once = generateKeyPairSync('x25519');
  const head = { t: terminalId, e: spkiOf(once.publicKey) };
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret(once.privateKey, publicKeyFrom(cloudKey), head), iv);
  const packed = Buffer.concat([cipher.update(gzipSync(JSON.stringify(message))), cipher.final(), cipher.getAuthTag()]);
  const line = { v: 1 as const, ...head, k: keyName(cloudKey), i: iv.toString('base64'), d: packed.toString('base64') };
  return JSON.stringify({ ...line, s: sign(null, signed(line), counterKey).toString('base64') } satisfies Sealed);
}

/** What a line says of itself, before anything is believed. Null: this is no such line. */
export function readLine(line: string): Sealed | null {
  try {
    const l = JSON.parse(line) as Partial<Sealed> | null;
    return l?.v === 1 && (['t', 'k', 'e', 'i', 'd', 's'] as const).every((p) => typeof l[p] === 'string') ? (l as Sealed) : null;
  } catch {
    return null;
  }
}

/** The message, if this counter wrote it and nobody touched it since; null otherwise. */
export function unseal(l: Sealed, cloudKey: KeyObject, counterKey: KeyObject): { key: string; type: string; body: unknown } | null {
  try {
    if (!verify(null, signed(l), counterKey, Buffer.from(l.s, 'base64'))) return null;
    const packed = Buffer.from(l.d, 'base64');
    const open = createDecipheriv('aes-256-gcm', secret(cloudKey, publicKeyFrom(l.e), l), Buffer.from(l.i, 'base64'));
    open.setAuthTag(packed.subarray(-16));
    const message = JSON.parse(gunzipSync(Buffer.concat([open.update(packed.subarray(0, -16)), open.final()]), { maxOutputLength: LARGEST }).toString()) as { key?: unknown; type?: unknown; body?: unknown };
    return typeof message.key === 'string' && typeof message.type === 'string' ? { key: message.key, type: message.type, body: message.body } : null;
  } catch {
    return null;
  }
}
