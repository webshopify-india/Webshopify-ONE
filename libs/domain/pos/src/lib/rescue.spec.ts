import { generateKeyPairSync } from 'node:crypto';
import { keyName, readLine, seal, spkiOf, unseal, type Sealed } from './rescue';

const cloud = generateKeyPairSync('x25519');
const counter = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const message = { key: 'a:BillCreated:1', type: 'BillCreated', body: { number: 'ITST1/27/000001', recipient: { name: 'செல்வி' }, lines: Array(50).fill('the same again') } };
const T = '00000000-0000-4000-8000-000000000001';
const line = seal(message, T, spkiOf(cloud.publicKey), counter.privateKey);

describe('a bill on a USB stick', () => {
  it('is read by the cloud and by nobody else, and is not written twice alike', () => {
    const l = readLine(line) as Sealed;
    expect([l.t, l.k]).toEqual([T, keyName(spkiOf(cloud.publicKey))]);
    expect(unseal(l, cloud.privateKey, counter.publicKey)).toEqual(message);
    expect(line).not.toMatch(/ITST1|BillCreated/);
    expect(unseal(l, generateKeyPairSync('x25519').privateKey, counter.publicKey)).toBeNull();
    expect(seal(message, T, spkiOf(cloud.publicKey), counter.privateKey)).not.toBe(line);
    expect(line.includes('\n')).toBe(false);
  });

  it('is believed only as its counter wrote it: any part changed, or another signature, and it is nothing', () => {
    const l = readLine(line) as Sealed;
    for (const part of ['t', 'k', 'e', 'i', 'd', 's'] as const) {
      const at = Math.floor(l[part].length / 2);
      const changed = { ...l, [part]: l[part].slice(0, at) + (l[part][at] === 'A' ? 'B' : 'A') + l[part].slice(at + 1) };
      expect(unseal(changed, cloud.privateKey, counter.publicKey), part).toBeNull();
    }
    expect(unseal(readLine(seal(message, T, spkiOf(cloud.publicKey), other.privateKey)) as Sealed, cloud.privateKey, counter.publicKey)).toBeNull();
    for (const nonsense of ['', '{}', 'null', '[]', line.slice(0, -5), '{"v":2}']) expect(readLine(nonsense), nonsense).toBeNull();
  });

  it('does not unpack without end', () => {
    const bomb = seal({ ...message, body: 'a'.repeat(3_000_000) }, T, spkiOf(cloud.publicKey), counter.privateKey);
    expect(bomb.length).toBeLessThan(20_000);
    expect(unseal(readLine(bomb) as Sealed, cloud.privateKey, counter.publicKey)).toBeNull();
  });
});
