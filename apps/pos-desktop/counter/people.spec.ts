import { randomBytes, scryptSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { People, type Guard } from './people';

/** As the API writes it (`apps/api/src/app/users/pin.ts`). */
const hash = (pin: string) => {
  const salt = randomBytes(16);
  return ['scrypt', 16384, 8, 1, salt.toString('base64'), scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1 }).toString('base64')].join('$');
};
const all = [{ id: 'a', name: 'Anbu', role: 'cashier', pin: hash('4821') }, { id: 'b', name: 'Bala', role: 'manager', pin: hash('730915') }] as const;
function counter() {
  const w = { now: 1_000_000, guard: null as Guard | null };
  const people = () => new People(() => all, { read: () => w.guard, write: (g) => (w.guard = g) }, () => w.now);
  return { w, people };
}

describe('a PIN at the counter', () => {
  it('opens for its own person only', async () => {
    const { people } = counter();
    const p = people();
    expect([await p.check('a', '4821'), await p.check('b', '730915'), await p.check('b', '4821'), await p.check('c', '4821')]).toEqual(['ok', 'ok', 'wrong', 'gone']);
  });

  it('shuts for fifteen minutes after five wrong ones in a row, together or one by one, and over a restart', async () => {
    const { w, people } = counter();
    let p = people();
    for (let i = 0; i < 4; i++) expect(await p.check('a', '1111')).toBe('wrong');
    // A right one in between starts the count anew.
    expect(await p.check('a', '4821')).toBe('ok');
    expect(await Promise.all(Array.from({ length: 7 }, () => p.check('a', '1111')))).toEqual(['wrong', 'wrong', 'wrong', 'wrong', 'wait', 'wait', 'wait']);
    p = people();
    expect(await p.check('a', '4821')).toBe('wait');
    w.now += 15 * 60_000 - 1;
    expect(await p.check('b', '730915')).toBe('wait');
    w.now += 1;
    expect([p.shutUntil(), await p.check('a', '4821')]).toEqual([null, 'ok']);
  });

  it('goes on counting for one person when another one types the right PIN between', async () => {
    const { people } = counter();
    const p = people();
    for (let i = 0; i < 4; i++) expect([await p.check('b', '1111'), await p.check('a', '4821')]).toEqual(['wrong', 'ok']);
    expect(await p.check('b', '1111')).toBe('wait');
  });

  it('does not count what is no PIN, and does not stay shut for years because the clock was set back', async () => {
    const { w, people } = counter();
    const p = people();
    for (let i = 0; i < 10; i++) for (const text of ['8901030895494', '', 'abcd', '123', 4821, null]) expect(await p.check('a', text)).toBe('form');
    expect(w.guard).toBeNull();
    w.guard = { wrong: {}, until: w.now + 400 * 86_400_000 };
    expect(await p.check('a', '4821')).toBe('ok');
  });
});
