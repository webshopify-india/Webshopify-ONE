import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Voice } from './voice';
import { VOICE_FILES } from './voice-files';

const until = async (what: () => boolean) => {
  for (let i = 0; i < 200 && !what(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(what()).toBe(true);
};
const sound = new Float32Array(16_000);

describe('the thread that hears', () => {
  let dir: string;
  let voice: Voice | null = null;
  const open = (program: string) => {
    for (const f of Object.keys(VOICE_FILES)) writeFileSync(path.join(dir, f), '');
    writeFileSync(path.join(dir, 'program.cjs'), `const { parentPort: p } = require('node:worker_threads'); ${program}`);
    return (voice = new Voice(dir, path.join(dir, 'program.cjs')));
  };
  beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), 'wso-voice-'))));
  afterEach(() => {
    voice?.close();
    voice = null;
    rmSync(dir, { recursive: true, force: true });
  });

  it('is told the names once, and again when they have changed', async () => {
    const v = open(`p.postMessage({ ready: true }); p.on('message', (q) => p.postMessage({ no: q.no, said: q.names ? 'names' : 'none', ids: [] }));`);
    await until(() => v.ready);
    const said = async (version: string) => (await v.hear(sound, version, () => []))?.said;
    expect([await said('1'), await said('1'), await said('2')]).toEqual(['names', 'none', 'names']);
  });
  it('that ends in the middle says so, comes back, and is told the names anew', async () => {
    const v = open(`p.postMessage({ ready: true }); p.on('message', (q) => { if (q.pcm[0] === 1) process.exit(1); p.postMessage({ no: q.no, said: q.names ? 'names' : 'none', ids: [] }); });`);
    await until(() => v.ready);
    expect(await v.hear(new Float32Array(16_000).fill(1), '1', () => [])).toBeNull();
    await until(() => v.ready);
    expect((await v.hear(sound, '1', () => []))?.said).toBe('names');
  });
  it('that never comes up is not tried for ever', async () => {
    const v = open(`require('node:fs').appendFileSync(__dirname + '/starts', 'x'); throw new Error('no');`);
    await new Promise((r) => setTimeout(r, 400));
    expect(v.ready).toBe(false);
    expect(await v.hear(sound, '1', () => [])).toBeNull();
    expect(readFileSync(path.join(dir, 'starts'), 'utf8')).toBe('x');
  });
  it('takes only a few seconds of sound', async () => {
    const v = open('p.postMessage({ ready: true });');
    for (const not of [null, 'x', [1, 2], new Uint8Array(16_000), new Float32Array(10), new Float32Array(16_000 * 60)]) await expect(v.hear(not, '1', () => [])).rejects.toThrow('not something said');
  });
});
