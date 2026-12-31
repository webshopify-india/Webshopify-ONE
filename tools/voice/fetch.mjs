#!/usr/bin/env node
/**
 * Gets the files for finding items by voice into tmp/voice (ADR-047): TinyASR's WebAssembly build and its model for Tamil,
 * both Apache-2.0. They are not in this repository. Each has to be the very file that was tried, by its SHA-256.
 *
 *   node tools/voice/fetch.mjs
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const out = path.join(root, 'tmp/voice');
const COMMIT = 'c2e03f26442ab2e4b9e14c3919a85eede2f86d84';
const MODELS = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models';
const from = {
  'tinyasr.wasm': `https://raw.githubusercontent.com/dkaraush/tinyasr/${COMMIT}/web/tinyasr-relaxed.wasm`,
  'ta.tzf.gz': `${MODELS}/ta-te-kn-ml.tzf.gz`,
  'vad.onnx.gz': `${MODELS}/silero_vad.onnx.gz`,
};
const wanted = Object.fromEntries([...readFileSync(path.join(root, 'apps/pos-desktop/counter/voice-files.ts'), 'utf8').matchAll(/'([\w.]+)': '([0-9a-f]{64})'/g)].map((m) => [m[1], m[2]]));
const number = (bytes) => createHash('sha256').update(bytes).digest('hex');
mkdirSync(out, { recursive: true });
for (const [name, url] of Object.entries(from)) {
  const file = path.join(out, name);
  if (existsSync(file) && number(readFileSync(file)) === wanted[name]) {
    console.log(`there     ${name}`);
    continue;
  }
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${name}: ${answer.status}`);
  const bytes = Buffer.from(await answer.arrayBuffer());
  if (number(bytes) !== wanted[name]) throw new Error(`${name} is not the file that was tried: ${number(bytes)}`);
  writeFileSync(`${file}.new`, bytes);
  renameSync(`${file}.new`, file);
  console.log(`fetched   ${name}, ${bytes.length} bytes`);
}
