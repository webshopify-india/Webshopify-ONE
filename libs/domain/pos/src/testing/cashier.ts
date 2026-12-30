import { writeSync } from 'node:fs';
import { CounterStore } from '../lib/store';
import { COUNTER, bill, seeded } from './shop';

/** A counter in a process of its own, to be killed: saves bills without pause and says each number once it is saved, as a receipt would. */
const [path, seed] = process.argv.slice(2);
const store = new CounterStore(path, COUNTER);
const random = seeded(Number(seed));
writeSync(1, 'open\n');
for (;;) {
  const next = bill(random, 10);
  store.saveDraft({ lines: next.lines });
  writeSync(1, `${store.commit(next).number}\n`);
}
