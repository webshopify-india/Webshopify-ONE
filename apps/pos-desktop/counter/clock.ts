/**
 * Is the date of this PC to be trusted (Offline-Sync-Architecture §7, AC-SYNC-008)? The day of a bill decides its financial
 * year and the GST period it is in, and the PC's clock decides the day.
 *
 * Two things tell. The cloud, with every greeting; and, without a line, the counter's own memory: time does not run
 * backwards, so a PC whose battery is empty and that wakes up in an earlier year is found out by its last bill.
 */
export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;
/** Closer than this nobody needs to know. */
const NOTICED = 5 * MINUTE;

export interface ClockFault {
  /** `off`: by minutes or hours, bills go on. `wrong`: more than a day away from the cloud's. `behind`: more than a day before something that has happened. */
  kind: 'off' | 'wrong' | 'behind';
  /** What the PC says, and what the cloud says or the time that has passed already. */
  pc: string;
  known: string;
}

export class Clock {
  /** By how much this PC was ahead when the cloud last answered, and what its clock and its running time said then. */
  private seen: { ahead: number; at: number; running: number } | null = null;

  constructor(
    /** The PC's clock. */
    readonly now: () => number,
    /** The latest moment that has surely passed: a bill, or an answer of the cloud. */
    private readonly passed: () => number,
    /** Time since the start, which nobody can set. */
    private readonly running: () => number = () => performance.now(),
  ) {}

  /** The cloud answered; `asked` is the PC's clock when the question went out. */
  heard(cloud: string, asked: number): void {
    const [at, then] = [this.now(), Date.parse(cloud)];
    if (Number.isFinite(then)) this.seen = { ahead: Math.round((asked + at) / 2 - then), at, running: this.running() };
  }

  fault(): ClockFault | null {
    const now = this.now();
    const say = (kind: ClockFault['kind'], known: number): ClockFault => ({ kind, pc: new Date(now).toISOString(), known: new Date(known).toISOString() });
    if (this.seen) {
      const { ahead, at, running } = this.seen;
      // Somebody may have set the clock since. Back is back; but a PC that slept looks as if it had been set forward, so a step
      // forward can only put a clock right and accuses nobody.
      const still = ahead + (now - at - (this.running() - running));
      const by = still < ahead || Math.abs(still) < Math.abs(ahead) ? still : ahead;
      if (Math.abs(by) > DAY) return say('wrong', now - by);
      if (Math.abs(by) > NOTICED) return say('off', now - by);
      return null;
    }
    const passed = this.passed();
    return now < passed - DAY ? say('behind', passed) : null;
  }
}
