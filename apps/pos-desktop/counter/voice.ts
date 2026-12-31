import type { SpokenName } from '@webshopify-one/pos/spoken';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { VoiceAnswer, VoiceQuestion } from './voice-program';
import { VOICE_FILES } from './voice-files';

/** Longer than a name takes, shorter than a talk. */
export const MOST_SECONDS = 8;
const RATE = 16_000;
const PATIENCE_MS = 15_000;

/**
 * Hears an item's name (ADR-047). What was said is in memory while it is worked on, and nowhere after that. Where the files
 * are missing or are other ones there is no voice, and everything else goes on as before.
 */
export class Voice {
  ready = false;
  private worker: Worker | null = null;
  private no = 0;
  private known = '';
  private closed = false;
  private readonly asked = new Map<number, (a: { said: string; ids: string[] } | null) => void>();

  constructor(
    private readonly folder: string,
    private readonly program: string,
  ) {
    if (Object.keys(VOICE_FILES).every((f) => existsSync(path.join(folder, f)))) this.start();
  }

  private start(): void {
    const worker = (this.worker = new Worker(this.program, { workerData: { folder: this.folder } }));
    worker.on('message', (a: VoiceAnswer) => {
      if ('ready' in a) this.ready = true;
      else this.answer(a.no, a);
    });
    worker.on('error', (error) => console.error(`voice: ${error.message}`));
    worker.on('exit', () => {
      const worked = this.ready;
      this.ready = false;
      this.worker = null;
      this.known = '';
      for (const no of [...this.asked.keys()]) this.answer(no, null);
      // One that never came up will not come up now.
      if (worked && !this.closed) this.start();
    });
  }

  private answer(no: number, a: { said: string; ids: string[] } | null): void {
    this.asked.get(no)?.(a);
    this.asked.delete(no);
  }

  /** `version` says whether the names are still those of the last question. Null: it did not work. */
  async hear(pcm: unknown, version: string, names: () => SpokenName[]): Promise<{ said: string; ids: string[] } | null> {
    if (!(pcm instanceof Float32Array) || pcm.length < RATE / 10 || pcm.length > MOST_SECONDS * RATE * 1.1) throw new Error('not something said');
    if (!this.ready || !this.worker) return null;
    const no = ++this.no;
    const question: VoiceQuestion = { no, pcm, ...(version === this.known ? {} : { names: names() }) };
    this.known = version;
    return new Promise((done) => {
      // Stuck: it is ended, and starts anew for the next name.
      const late = setTimeout(() => void this.worker?.terminate(), PATIENCE_MS);
      this.asked.set(no, (a) => {
        clearTimeout(late);
        done(a);
      });
      this.worker?.postMessage(question);
    });
  }

  close(): void {
    this.closed = true;
    void this.worker?.terminate();
  }
}
