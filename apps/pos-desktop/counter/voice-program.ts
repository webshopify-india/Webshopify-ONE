import { SpokenNames, type SpokenName } from '@webshopify-one/pos/spoken';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { VOICE_FILES } from './voice-files';

/** The recogniser, in a thread of its own: it needs half a second for a word, and the window must not wait for that. */
interface Engine {
  memory: { buffer: ArrayBuffer };
  tinyasr_alloc(n: number): number;
  tinyasr_dealloc(p: number, n: number): void;
  tinyasr_load(asr: number, asrLength: number, vad: number, vadLength: number, err: number, errLength: number): number;
  tinyasr_file_new(models: number, lang: number, beam: number, err: number, errLength: number): number;
  tinyasr_file_push(file: number, pcm: number, n: number): void;
  tinyasr_file_finish(file: number): void;
  tinyasr_file_next(file: number): number;
  tinyasr_file_free(file: number): void;
}
export interface VoiceQuestion {
  no: number;
  pcm: Float32Array;
  /** The shop's items, when they have changed since the last question. */
  names?: SpokenName[];
}
export type VoiceAnswer = { ready: true } | { no: number; said: string; ids: string[] };

const ERR = 512;

async function open(folder: string): Promise<(pcm: Float32Array) => string> {
  const read = (name: keyof typeof VOICE_FILES) => {
    const bytes = readFileSync(path.join(folder, name));
    if (createHash('sha256').update(bytes).digest('hex') !== VOICE_FILES[name]) throw new Error(`${name} is not the file it should be`);
    return bytes;
  };
  const { instance } = await WebAssembly.instantiate(new Uint8Array(read('tinyasr.wasm')), { env: { now: () => performance.now() / 1000 } });
  const x = instance.exports as unknown as Engine;
  const put = (b: Uint8Array) => {
    const p = x.tinyasr_alloc(b.length);
    new Uint8Array(x.memory.buffer).set(b, p);
    return p;
  };
  const text = (p: number) => {
    const all = new Uint8Array(x.memory.buffer);
    return new TextDecoder().decode(all.slice(p, all.indexOf(0, p)));
  };
  const err = x.tinyasr_alloc(ERR);
  const asr = gunzipSync(read('ta.tzf.gz'));
  const vad = gunzipSync(read('vad.onnx.gz'));
  const [a, v] = [put(asr), put(vad)];
  const models = x.tinyasr_load(a, asr.length, v, vad.length, err, ERR);
  if (!models) throw new Error(text(err));
  x.tinyasr_dealloc(a, asr.length);
  x.tinyasr_dealloc(v, vad.length);
  const lang = put(new TextEncoder().encode('ta\0'));
  return (pcm) => {
    const file = x.tinyasr_file_new(models, lang, 0, err, ERR);
    if (!file) throw new Error(text(err));
    const sound = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    const p = put(sound);
    x.tinyasr_file_push(file, p, pcm.length);
    x.tinyasr_dealloc(p, sound.length);
    x.tinyasr_file_finish(file);
    const said: string[] = [];
    for (let next = x.tinyasr_file_next(file); next; next = x.tinyasr_file_next(file)) said.push(...(JSON.parse(text(next)) as Array<{ text: string }>).map((w) => w.text));
    x.tinyasr_file_free(file);
    return said.join(' ').replace(/[^\p{L}\p{M}\p{N}\s]/gu, '').trim();
  };
}

void open((workerData as { folder: string }).folder).then((hear) => {
  let names = new SpokenNames([]);
  parentPort?.on('message', (q: VoiceQuestion) => {
    if (q.names) names = new SpokenNames(q.names);
    const said = hear(q.pcm);
    parentPort?.postMessage({ no: q.no, said, ids: names.find(said) } satisfies VoiceAnswer);
  });
  parentPort?.postMessage({ ready: true } satisfies VoiceAnswer);
});
