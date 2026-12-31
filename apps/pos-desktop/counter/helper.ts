import { mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { CHANNELS } from './contract';
import { given, openCounter, type Answers } from './counter';

/**
 * The counter as a program of its own beside a window that has no Node (Tauri). One line in is one question,
 * `{id, name, args}`; one line out is its answer, `{id, value}` or `{id, error}`. A picture travels as base64. It ends
 * when the window's program does, however that ends: its input closes.
 */
const folder = given('data');
if (!folder) throw new Error('where is the counter to keep its bills? --data=<folder>');
mkdirSync(folder, { recursive: true });
const counter = openCounter(folder, { demo: Number(given('demo') ?? 0) });

const known = (name: unknown): name is keyof Answers => CHANNELS.some((c) => c === name);
const say = (answer: object) => process.stdout.write(`${JSON.stringify(answer)}\n`);

async function answer(line: string): Promise<void> {
  const { id, name, args } = JSON.parse(line) as { id: number; name: unknown; args: unknown };
  try {
    if (!known(name) || !Array.isArray(args)) throw new Error('not a question for the counter');
    // The picture is the last thing these two are given.
    const at = args.length - 1;
    if ((name === 'print' || name === 'printTest') && typeof args[at] === 'string' && at > 0) args[at] = new Uint8Array(Buffer.from(args[at], 'base64'));
    say({ id, value: (await counter.answers[name](...(args as unknown[]))) ?? null });
  } catch (error) {
    say({ id, error: String(error) });
  }
}

createInterface({ input: process.stdin })
  .on('line', (line) => void answer(line))
  .on('close', () => {
    counter.close();
    process.exit(0);
  });
