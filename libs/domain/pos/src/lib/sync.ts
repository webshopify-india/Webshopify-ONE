import type { CreditNote } from './credit';
import type { ShiftReport } from './shift';
import type { CounterStore, OutboxEvent } from './store';

export interface Answer {
  key: string;
  status: 'applied' | 'duplicate' | 'refused';
  reason?: string;
}

/** Sends a batch and gives the cloud's answer to each message. Throws when the line is down, whether or not the batch arrived. */
export type Send = (events: OutboxEvent[]) => Promise<Answer[]>;

/**
 * Send all that waits, oldest first. A lost answer is no loss: the batch is sent again and the cloud knows its messages by
 * their keys. Stops at the first failure and says how many are settled; the caller tries again later.
 */
export async function push(store: CounterStore, send: Send, batch = 500, letters = Infinity): Promise<{ settled: number; online: boolean }> {
  let settled = 0;
  for (;;) {
    const events = store.waiting(batch);
    // No more at once than the cloud takes, and never less than one.
    let size = 0;
    const most = events.findIndex((e, i) => (size += JSON.stringify(e.body).length) > letters && i > 0);
    if (most > 0) events.length = most;
    if (events.length === 0) return { settled, online: true };
    let answers: Answer[];
    try {
      answers = await send(events);
    } catch {
      return { settled, online: false };
    }
    // Only answers to what was sent count; a message without one stays and goes again.
    const sent = new Set(events.map((e) => e.key));
    const mine = answers.filter((a) => sent.has(a.key));
    if (mine.length === 0) return { settled, online: false };
    store.settle(mine);
    settled += mine.length;
  }
}

/**
 * The receiving side as the cloud must behave, for the tests and the benchmark; the real one is part of the API (M07),
 * with the same two rules held by unique indexes: a message is applied once, and a bill number belongs to one bill.
 */
export class ReferenceCloud {
  readonly bills = new Map<string, Extract<OutboxEvent, { type: 'BillCreated' }>['body']>();
  readonly shifts = new Map<string, ShiftReport>();
  readonly credits = new Map<string, CreditNote>();
  private readonly seen = new Map<string, Answer>();
  private readonly numbers = new Map<string, string>();

  receive(events: readonly OutboxEvent[]): Answer[] {
    return events.map((e) => {
      const before = this.seen.get(e.key);
      if (before) return before.status === 'refused' ? before : { key: e.key, status: 'duplicate' };
      if (e.type !== 'BillCreated') {
        const taken: Answer = { key: e.key, status: 'applied' };
        if (e.type === 'ShiftClosed') this.shifts.set(e.body.id, e.body);
        else if (e.type === 'CreditNoteCreated') this.credits.set(e.body.id, e.body);
        this.seen.set(e.key, taken);
        return taken;
      }
      const holder = this.numbers.get(e.body.number);
      // The same number on another bill: two counters run from one copied store (F9).
      const answer: Answer = holder && holder !== e.body.id ? { key: e.key, status: 'refused', reason: 'NUMBER_IN_USE' } : { key: e.key, status: 'applied' };
      if (answer.status === 'applied') {
        this.bills.set(e.body.id, e.body);
        this.numbers.set(e.body.number, e.body.id);
      }
      this.seen.set(e.key, answer);
      return answer;
    });
  }
}
