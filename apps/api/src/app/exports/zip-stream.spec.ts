import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { zipped, type ZipEntry } from './zip-stream';

const all = async (entries: ZipEntry[], limit?: number) => {
  const out: Buffer[] = [];
  for await (const piece of zipped(entries, limit)) out.push(piece);
  return Buffer.concat(out);
};

describe('a zip made while it is sent', () => {
  it('is read by another program: names in Tamil, an empty file, a big one in pieces', async () => {
    const big = Array.from({ length: 300 }, (_, i) => `${i} கடை ${'x'.repeat(5_000)}\n`);
    const zip = await all([{ name: 'அ/கடை.txt', text: () => ['வணக்கம்'] }, { name: 'empty.txt', text: () => [] }, { name: 'big.txt', text: async function* () { for (const b of big) yield b; } }]);
    const room = resolve(__dirname, '../../../../../tmp');
    mkdirSync(room, { recursive: true });
    const dir = mkdtempSync(join(room, 'zip-'));
    try {
      writeFileSync(join(dir, 'a.zip'), zip);
      const read = execFileSync('python3', ['-I', '-c', "import zipfile,sys,json,hashlib\nz=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None\nprint(json.dumps([[n, hashlib.sha256(z.read(n)).hexdigest()] for n in z.namelist()]))", join(dir, 'a.zip')], { encoding: 'utf8' });
      const { createHash } = await import('node:crypto');
      const sum = (text: string) => createHash('sha256').update(text).digest('hex');
      expect(JSON.parse(read)).toEqual([['அ/கடை.txt', sum('வணக்கம்')], ['empty.txt', sum('')], ['big.txt', sum(big.join(''))]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('asks for the next piece only when the last has gone out, and stops asking when nobody takes it any more', async () => {
    let asked = 0, closed = false;
    const endless = async function* () { try { for (;;) { asked++; yield randomBytes(20_000).toString('hex'); } } finally { closed = true; } };
    const zip = zipped([{ name: 'a', text: endless }]);
    for (let i = 0; i < 5; i++) await zip.next();
    const then = asked;
    await new Promise((done) => setTimeout(done, 100));
    expect(asked).toBeLessThan(then + 30);
    await zip.return(undefined);
    await new Promise((done) => setTimeout(done, 50));
    expect(closed).toBe(true);
  });

  it('breaks off without a list of files where one of them fails or it grows too big', async () => {
    const bad = async function* () { yield 'a'; throw new Error('the line is down'); };
    await expect(all([{ name: 'a', text: bad }])).rejects.toThrow('the line is down');
    await expect(all([{ name: 'a', text: () => ['x'.repeat(5_000)] }], 1_000)).rejects.toThrow('more than a zip');
  });
});
