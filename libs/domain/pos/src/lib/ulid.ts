import { randomBytes } from 'node:crypto';

const DIGITS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
let lastTime = -1;
let lastRandom: number[] = [];

/**
 * An id of 26 characters that sorts by the time it was made. Two made in the same millisecond, or after the clock was
 * set back, still sort in the order they were made: the random part is counted up instead of drawn again.
 */
export function ulid(now: number = Date.now()): string {
  if (now > lastTime) {
    lastTime = now;
    lastRandom = [...randomBytes(16)].map((b) => b % 32);
  } else {
    let i = 15;
    while (i >= 0 && lastRandom[i] === 31) lastRandom[i--] = 0;
    if (i < 0) throw new Error('no ulid left in this millisecond');
    lastRandom[i]++;
  }
  let time = '';
  for (let t = lastTime, n = 0; n < 10; n++, t = Math.floor(t / 32)) time = DIGITS[t % 32] + time;
  return time + lastRandom.map((d) => DIGITS[d]).join('');
}
