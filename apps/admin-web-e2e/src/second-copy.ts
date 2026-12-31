import { createCipheriv, createHash, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto';
import { gzipSync } from 'node:zlib';

/**
 * A line of a counter's second copy, written here from the description in ADR-028 and not with the counter's own code: what
 * the cloud reads is then the format, and not merely what one library wrote and reads again.
 */
export function sealLikeACounter() {
  const counter = generateKeyPairSync('ed25519');
  const spki = counter.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  return {
    spki,
    seal(message: object, terminalId: string, cloudKey: string): string {
      const once = generateKeyPairSync('x25519');
      const e = once.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
      const shared = diffieHellman({ privateKey: once.privateKey, publicKey: createPublicKey({ key: Buffer.from(cloudKey, 'base64'), format: 'der', type: 'spki' }) });
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', Buffer.from(hkdfSync('sha256', shared, e, `wso-rescue-v1.${terminalId}`, 32)), iv);
      const d = Buffer.concat([cipher.update(gzipSync(JSON.stringify(message))), cipher.final(), cipher.getAuthTag()]).toString('base64');
      const parts = [1, terminalId, createHash('sha256').update(cloudKey).digest('base64url').slice(0, 12), e, iv.toString('base64'), d] as const;
      const [v, t, k, , i] = parts;
      return JSON.stringify({ v, t, k, e, i, d, s: sign(null, Buffer.from(parts.join('.')), counter.privateKey).toString('base64') });
    },
  };
}
