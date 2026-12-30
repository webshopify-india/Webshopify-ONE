/**
 * A QR code as modules: which are dark, for versions 1 to 6 at error correction
 * level M (ISO/IEC 18004, model 2). Pure, like the bars in `symbol.ts`: the
 * admin draws it, and the tests hand a picture of it to a decoder written by
 * other people.
 *
 * Level M restores about 15% of a damaged symbol and is the one most used.
 * Six versions are enough for a label: the largest, 41 modules a side, holds
 * 255 digits, 154 capital letters and digits, or 106 bytes.
 */

export type QrMode = 'numeric' | 'alphanumeric' | 'byte';

export interface QrSymbol {
  /** 1 to 6: 21 modules a side, and four more with each version. */
  version: number;
  /** Modules a side, without the quiet zone. */
  size: number;
  mode: QrMode;
  /** One string a row, '1' dark and '0' light, without the quiet zone. */
  rows: string[];
  /** Light modules that must stay empty on every side. */
  quiet: number;
  /** What a scanner sends. */
  data: string;
}

/** By version, at level M: error correction codewords in each block, and how many blocks of how many data codewords. */
const LEVEL_M: ReadonlyArray<{ ec: number; blocks: number; data: number }> = [
  { ec: 10, blocks: 1, data: 16 },
  { ec: 16, blocks: 1, data: 28 },
  { ec: 26, blocks: 1, data: 44 },
  { ec: 18, blocks: 2, data: 32 },
  { ec: 24, blocks: 2, data: 43 },
  { ec: 16, blocks: 4, data: 27 },
];
/** The two bits that say "level M" in the format information. */
const FORMAT_LEVEL_M = 0;
const ALPHANUMERIC = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

/** The mode a text is written in: the densest one that can say all of it. */
export function qrMode(text: string): QrMode {
  if (/^\d+$/.test(text)) return 'numeric';
  if ([...text].every((ch) => ALPHANUMERIC.includes(ch))) return 'alphanumeric';
  return 'byte';
}

function utf8(text: string): number[] {
  return [...new TextEncoder().encode(text)];
}

/** The text as bits: the mode, how many characters, and the characters (versions 1 to 9 count in 10, 9 and 8 bits). */
function dataBits(text: string, mode: QrMode): number[] {
  const bits: number[] = [];
  const put = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  if (mode === 'numeric') {
    put(1, 4);
    put(text.length, 10);
    for (let i = 0; i < text.length; i += 3) {
      const group = text.slice(i, i + 3);
      put(Number(group), group.length * 3 + 1);
    }
  } else if (mode === 'alphanumeric') {
    put(2, 4);
    put(text.length, 9);
    for (let i = 0; i + 1 < text.length; i += 2) put(ALPHANUMERIC.indexOf(text[i]) * 45 + ALPHANUMERIC.indexOf(text[i + 1]), 11);
    if (text.length % 2 === 1) put(ALPHANUMERIC.indexOf(text[text.length - 1]), 6);
  } else {
    const bytes = utf8(text);
    put(4, 4);
    put(bytes.length, 8);
    for (const b of bytes) put(b, 8);
  }
  return bits;
}

// ---- Reed-Solomon over GF(256), the field of the standard (x^8 + x^4 + x^3 + x^2 + 1) ----

function multiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function divisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = multiply(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = multiply(root, 2);
  }
  return result;
}

function remainder(data: readonly number[], by: readonly number[]): number[] {
  const result = new Array<number>(by.length).fill(0);
  for (const b of data) {
    const factor = b ^ (result.shift() as number);
    result.push(0);
    by.forEach((coefficient, i) => (result[i] ^= multiply(coefficient, factor)));
  }
  return result;
}

/** The data codewords of a version, filled up as the standard says, with their error correction, in the order they are laid out. */
function codewords(bits: number[], version: number): number[] {
  const { ec, blocks, data } = LEVEL_M[version - 1];
  const capacity = blocks * data * 8;
  const all = bits.slice();
  for (let i = 0; i < 4 && all.length < capacity; i++) all.push(0);
  while (all.length % 8 !== 0) all.push(0);
  const bytes: number[] = [];
  for (let i = 0; i < all.length; i += 8) bytes.push(all.slice(i, i + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
  for (let pad = 0xec; bytes.length < blocks * data; pad ^= 0xec ^ 0x11) bytes.push(pad);

  const by = divisor(ec);
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  for (let b = 0; b < blocks; b++) {
    const block = bytes.slice(b * data, (b + 1) * data);
    dataBlocks.push(block);
    ecBlocks.push(remainder(block, by));
  }
  const out: number[] = [];
  for (let i = 0; i < data; i++) for (const block of dataBlocks) out.push(block[i]);
  for (let i = 0; i < ec; i++) for (const block of ecBlocks) out.push(block[i]);
  return out;
}

// ---- the symbol ----

const MASKS: ReadonlyArray<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

interface Grid {
  size: number;
  dark: boolean[][];
  /** Finder, timing and alignment patterns and the format information: never data, never masked. */
  fixed: boolean[][];
}

function emptyGrid(version: number): Grid {
  const size = 17 + 4 * version;
  const make = () => Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const grid: Grid = { size, dark: make(), fixed: make() };
  const set = (x: number, y: number, isDark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    grid.dark[y][x] = isDark;
    grid.fixed[y][x] = true;
  };
  // Timing patterns.
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // Three finder patterns with their light borders.
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
      }
    }
  }
  // One alignment pattern from version 2 on.
  if (version >= 2) {
    const c = size - 7;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(c + dx, c + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  format(grid, 0);
  return grid;
}

/** The fifteen bits of format information, twice, and the module that is always dark. */
function format(grid: Grid, mask: number): void {
  const data = (FORMAT_LEVEL_M << 3) | mask;
  let rest = data;
  for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
  const bits = ((data << 10) | rest) ^ 0x5412;
  const bit = (i: number) => ((bits >>> i) & 1) !== 0;
  const set = (x: number, y: number, isDark: boolean) => {
    grid.dark[y][x] = isDark;
    grid.fixed[y][x] = true;
  };
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(grid.size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, grid.size - 15 + i, bit(i));
  set(8, grid.size - 8, true);
}

/** The codewords, laid in two-module columns from the bottom right, upwards and downwards in turn. */
function place(grid: Grid, data: readonly number[]): void {
  let i = 0;
  for (let right = grid.size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < grid.size; step++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? grid.size - 1 - step : step;
        if (grid.fixed[y][x]) continue;
        if (i < data.length * 8) grid.dark[y][x] = ((data[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
        i++;
      }
    }
  }
}

function applyMask(grid: Grid, mask: number): void {
  for (let y = 0; y < grid.size; y++) for (let x = 0; x < grid.size; x++) if (!grid.fixed[y][x] && MASKS[mask](x, y)) grid.dark[y][x] = !grid.dark[y][x];
}

/** The score of a symbol given as rows of '1' and '0': for whoever wants to check the choice of mask. */
export function qrPenalty(rows: readonly string[]): number {
  return penalty({ size: rows.length, dark: rows.map((row) => [...row].map((m) => m === '1')), fixed: [] });
}

/** How hard a symbol is to read, as the standard scores it: the mask with the lowest score is the one used. */
function penalty(grid: Grid): number {
  const { size, dark } = grid;
  let score = 0;
  const lines: boolean[][] = [];
  for (let y = 0; y < size; y++) lines.push(dark[y]);
  for (let x = 0; x < size; x++) lines.push(dark.map((row) => row[x]));
  for (const line of lines) {
    // Five or more of one colour in a row.
    for (let i = 0; i < size; ) {
      let j = i;
      while (j < size && line[j] === line[i]) j++;
      if (j - i >= 5) score += 3 + (j - i - 5);
      i = j;
    }
    // What looks like a finder pattern with light modules beside it.
    const text = line.map((d) => (d ? '1' : '0')).join('');
    for (const pattern of ['10111010000', '00001011101']) {
      for (let at = text.indexOf(pattern); at !== -1; at = text.indexOf(pattern, at + 1)) score += 40;
    }
  }
  // Blocks of two by two in one colour.
  for (let y = 0; y + 1 < size; y++) for (let x = 0; x + 1 < size; x++) if (dark[y][x] === dark[y][x + 1] && dark[y][x] === dark[y + 1][x] && dark[y][x] === dark[y + 1][x + 1]) score += 3;
  // Far from half dark, half light.
  const total = size * size;
  const count = dark.reduce((sum, row) => sum + row.filter(Boolean).length, 0);
  score += (Math.ceil(Math.abs(count * 20 - total * 10) / total) - 1) * 10;
  return score;
}

/**
 * The codewords of the QR code for a text, data first and error correction after, as they are laid into the symbol;
 * null when the text is empty or too long. For whoever wants to compare them with the standard's worked example.
 */
export function qrCodewords(text: string): number[] | null {
  if (text.length === 0) return null;
  const bits = dataBits(text, qrMode(text));
  const version = LEVEL_M.findIndex((v) => bits.length <= v.blocks * v.data * 8) + 1;
  return version === 0 ? null : codewords(bits, version);
}

/**
 * The QR code for a text, or null when the text is empty or more than the
 * largest version here holds. `mask` picks one of the eight mask patterns
 * instead of the one the standard's scoring would choose: for the tests.
 */
export function qrSymbol(text: string, mask?: number): QrSymbol | null {
  if (text.length === 0) return null;
  const mode = qrMode(text);
  const bits = dataBits(text, mode);
  const version = LEVEL_M.findIndex((v) => bits.length <= v.blocks * v.data * 8) + 1;
  if (version === 0) return null;
  const data = codewords(bits, version);

  let best: Grid | undefined;
  let bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    if (mask !== undefined && m !== mask) continue;
    const grid = emptyGrid(version);
    place(grid, data);
    applyMask(grid, m);
    format(grid, m);
    const score = penalty(grid);
    if (score < bestScore) {
      best = grid;
      bestScore = score;
    }
  }
  if (!best) return null;
  return { version, size: best.size, mode, rows: best.dark.map((row) => row.map((d) => (d ? '1' : '0')).join('')), quiet: 4, data: text };
}

/** The dark modules of a QR code as runs along its rows, counted from the corner of the quiet zone. */
export function qrRuns(symbol: QrSymbol): Array<{ x: number; y: number; width: number }> {
  const out: Array<{ x: number; y: number; width: number }> = [];
  symbol.rows.forEach((row, y) => {
    for (let i = 0; i < row.length; ) {
      if (row[i] === '0') {
        i++;
        continue;
      }
      let j = i;
      while (j < row.length && row[j] === '1') j++;
      out.push({ x: symbol.quiet + i, y: symbol.quiet + y, width: j - i });
      i = j;
    }
  });
  return out;
}

/** Modules a side with the quiet zone. */
export function qrWidth(symbol: QrSymbol): number {
  return symbol.size + 2 * symbol.quiet;
}
