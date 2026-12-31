/**
 * The three files the recogniser is made of (TinyASR, Apache-2.0; ADR-047), by their SHA-256. `tools/voice/fetch.mjs` gets
 * them; the counter runs no other. The program is the library's own WebAssembly build: it is given the time of day and
 * nothing else, no file, no network.
 */
export const VOICE_FILES = {
  'tinyasr.wasm': '02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d',
  'ta.tzf.gz': '650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853',
  'vad.onnx.gz': '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
} as const;
