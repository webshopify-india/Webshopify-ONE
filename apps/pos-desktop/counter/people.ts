import type { CounterPerson } from '@webshopify-one/contracts';
import type { PinAnswer } from './contract';
import { scrypt, timingSafeEqual } from 'node:crypto';

/**
 * Who stands at the counter (ADR-032, AC-POS-013). A PIN says which of the shop's people it is; it opens no account. It is
 * checked here, without a line, against the slow hashes the cloud sent, which are kept sealed like the counter's own secret:
 * six digits are soon guessed by whoever has the hash.
 */
const TRIES = 5;
const WAIT_MS = 15 * 60_000;

/** What the guard remembers, also over a restart: how many wrong ones in a row for each person, and until when it is shut. */
export interface Guard {
  /** For each: whoever guesses at another's PIN does not begin anew by typing their own. */
  wrong: Record<string, number>;
  until: number;
}

function matches(pin: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt') return Promise.resolve(false);
  const expected = Buffer.from(hash, 'base64');
  return new Promise((done, fail) => scrypt(pin, Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p) }, (error, key) => (error ? fail(error) : done(timingSafeEqual(key, expected)))));
}

export class People {
  /** One PIN after another: many at once would not be counted. */
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly all: () => readonly CounterPerson[],
    private readonly guard: { read(): Guard | null; write(g: Guard): void },
    private readonly now: () => number,
  ) {}

  /** Null: it is open. Otherwise the moment it opens again. */
  shutUntil(): number | null {
    const g = this.guard.read();
    // A clock set back must not shut it for longer than it is meant to be.
    return g && g.until > this.now() && g.until <= this.now() + WAIT_MS ? g.until : null;
  }

  check(id: unknown, pin: unknown): Promise<PinAnswer> {
    const mine = this.last.then(() => this.one(id, pin));
    this.last = mine.catch(() => undefined);
    return mine;
  }

  private async one(id: unknown, pin: unknown): Promise<PinAnswer> {
    if (this.shutUntil() !== null) return 'wait';
    // A barcode scanned into the field is no try.
    if (typeof pin !== 'string' || !/^\d{4,6}$/.test(pin)) return 'form';
    const person = this.all().find((p) => p.id === id);
    if (!person) return 'gone';
    const before = this.guard.read()?.wrong ?? {};
    const right = await matches(pin, person.pin);
    const wrong = right ? 0 : (before[person.id] ?? 0) + 1;
    const shut = wrong >= TRIES;
    this.guard.write({ wrong: { ...before, [person.id]: shut ? 0 : wrong }, until: shut ? this.now() + WAIT_MS : 0 });
    return right ? 'ok' : shut ? 'wait' : 'wrong';
  }
}

export const mayApprove = (p: Pick<CounterPerson, 'role'>) => p.role === 'owner' || p.role === 'manager';
