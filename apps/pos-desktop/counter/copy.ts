import type { OutboxEvent } from '@webshopify-one/pos';
import { open, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { setImmediate as breathe } from 'node:timers/promises';

/**
 * A second copy of the bills that are not in the cloud yet, in a folder the shop chose: a USB stick, or another disk (ADR-028).
 * A bill is added to it right after it was saved; once the cloud has them all the file goes. It never holds up a bill, and a
 * stick that was pulled out is written afresh when it is back.
 */
export class SecondCopy {
  /** False since something could not be written: what is there may lack bills. */
  ok = true;
  private last: Promise<void> = Promise.resolve();
  private readonly file: string;

  constructor(
    folder: string,
    name: string,
    private readonly seal: (e: OutboxEvent) => string,
    /** What waits for the cloud at this moment. */
    private readonly waiting: () => OutboxEvent[],
    private readonly none: () => boolean,
  ) {
    this.file = path.join(folder, `Webshopify One ${name}.bills`);
  }

  private then(work: () => Promise<void>): Promise<void> {
    return (this.last = this.last.then(work).then(
      () => void (this.ok = true),
      (error) => {
        this.ok = false;
        console.error(String(error));
      },
    ));
  }

  add(event: OutboxEvent): Promise<void> {
    return this.then(() => (this.ok ? this.write(this.file, 'a', [event]) : this.afresh()));
  }

  /** Everything that waits, in a new file; no file where nothing does. Also what is done now and then to notice a stick that is gone or back. */
  all(): Promise<void> {
    return this.then(() => this.afresh());
  }

  /** The cloud has taken bills. While others wait the file stays as it is: one too many does no harm. */
  settled(): Promise<void> {
    return this.then(async () => {
      if (!this.ok || this.none()) await this.afresh();
    });
  }

  private async afresh(): Promise<void> {
    const events = this.waiting();
    if (events.length === 0) {
      // Seen from here a folder that is gone looks like a file that is: ask for the folder.
      await (await open(path.dirname(this.file))).close();
      return rm(this.file, { force: true });
    }
    await this.write(`${this.file}.new`, 'w', events);
    await rename(`${this.file}.new`, this.file);
  }

  private async write(file: string, how: 'a' | 'w', events: readonly OutboxEvent[]): Promise<void> {
    const to = await open(file, how);
    try {
      for (let i = 0; i < events.length; i += 25) {
        await to.appendFile(events.slice(i, i + 25).map((e) => `${this.seal(e)}\n`).join(''));
        // The window's questions come first.
        await breathe();
      }
      await to.sync();
    } finally {
      await to.close();
    }
  }
}
