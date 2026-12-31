import { describe, expect, it } from 'vitest';
import { Clock, DAY, MINUTE } from './clock';

const NOON = Date.parse('2027-03-31T06:30:00Z');
/** A PC whose clock and running time a test can turn, and a cloud whose clock is right. */
function pc(ahead = 0, passed = 0) {
  const w = { real: NOON, ahead, passed, slept: 0 };
  const clock = new Clock(() => w.real + w.ahead, () => w.passed, () => w.real - w.slept);
  return { w, clock, hear: () => clock.heard(new Date(w.real).toISOString(), w.real + w.ahead) };
}

describe('the clock of a PC', () => {
  it('is let be up to five minutes, mentioned up to a day, and not billed by beyond that, ahead or behind', () => {
    for (const sign of [1, -1])
      for (const [off, kind] of [[0, undefined], [4 * MINUTE, undefined], [6 * MINUTE, 'off'], [23 * 60 * MINUTE, 'off'], [DAY + MINUTE, 'wrong'], [400 * DAY, 'wrong']] as const) {
        const { clock, hear } = pc(sign * off);
        hear();
        expect(clock.fault()?.kind, `${(sign * off) / MINUTE} minutes`).toBe(kind);
        if (kind) expect(clock.fault()?.known).toBe(new Date(NOON).toISOString());
      }
  });

  it('is right again as soon as it is put right, without another word from the cloud', () => {
    const { w, clock, hear } = pc(3 * DAY);
    hear();
    w.real += 10 * MINUTE;
    expect(clock.fault()?.kind).toBe('wrong');
    w.ahead = 0;
    expect(clock.fault()).toBeNull();
    w.ahead = -2 * 60 * MINUTE;
    expect(clock.fault()?.kind).toBe('off');
  });

  it('is not accused because the PC slept over a long weekend', () => {
    const { w, clock, hear } = pc();
    hear();
    w.real += 4 * DAY;
    w.slept = 4 * DAY;
    expect(clock.fault()).toBeNull();
  });

  it('is found out when it jumps back in the middle of a day', () => {
    const { w, clock, hear } = pc();
    hear();
    w.ahead = -800 * DAY;
    expect(clock.fault()?.kind).toBe('wrong');
  });

  it('is found out without a line when it is before what has happened: an empty battery', () => {
    const { w, clock, hear } = pc(-2000 * DAY, NOON - 60 * MINUTE);
    expect(clock.fault()).toMatchObject({ kind: 'behind', known: new Date(NOON - 60 * MINUTE).toISOString() });
    w.ahead = -10 * 60 * MINUTE;
    expect(clock.fault()).toBeNull();
    // A bill was made while the clock was years ahead. The cloud says that it is right now, and that counts.
    Object.assign(w, { ahead: 0, passed: NOON + 900 * DAY });
    expect(clock.fault()?.kind).toBe('behind');
    hear();
    expect(clock.fault()).toBeNull();
  });

  it('is not moved by an answer without a time, and takes the middle of question and answer', () => {
    const { w, clock } = pc();
    clock.heard('never', w.real);
    expect(clock.fault()).toBeNull();
    const asked = w.real;
    w.real += 12 * MINUTE;
    clock.heard(new Date(asked + 6 * MINUTE).toISOString(), asked);
    expect(clock.fault()).toBeNull();
  });
});
