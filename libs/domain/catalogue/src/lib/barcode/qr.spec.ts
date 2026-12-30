import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import zlib from 'node:zlib';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { labelCode } from './label-code';
import { qrCodewords, qrMode, qrPenalty, qrRuns, qrSymbol, qrWidth, type QrSymbol } from './qr';

/**
 * Every QR code is read back by a decoder other people wrote (ZXing, through
 * zxing-wasm), from a picture made of its modules. A wrong block layout, a
 * wrong mask or a wrong bit of format information shows as a symbol that reads
 * as something else or not at all.
 */
const require = createRequire(import.meta.url);
const zxingWasm = readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
prepareZXingModule({ overrides: { wasmBinary: zxingWasm.buffer.slice(zxingWasm.byteOffset, zxingWasm.byteOffset + zxingWasm.byteLength) as ArrayBuffer } });

function png(width: number, height: number, pixels: Buffer): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) pixels.copy(raw, y * (width + 1) + 1, y * width, (y + 1) * width);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** The symbol as a picture: four pixels a module, with its own quiet zone and nothing more around it. */
function picture(symbol: QrSymbol, scale = 4): Buffer {
  const side = qrWidth(symbol) * scale;
  const pixels = Buffer.alloc(side * side, 255);
  for (const run of qrRuns(symbol)) for (let dy = 0; dy < scale; dy++) pixels.fill(0, (run.y * scale + dy) * side + run.x * scale, (run.y * scale + dy) * side + (run.x + run.width) * scale);
  return png(side, side, pixels);
}

async function read(symbol: QrSymbol): Promise<string[]> {
  const found = await readBarcodes(picture(symbol), { formats: ['QRCode'], tryHarder: true });
  return found.filter((r) => r.isValid).map((r) => r.text);
}

// The same text every run.
function text(length: number, alphabet: string, seed: number): string {
  let x = seed;
  let out = '';
  while (out.length < length) {
    x = (x * 1103515245 + 12345) % 2147483648;
    out += alphabet[x % alphabet.length];
  }
  return out;
}
const DIGITS = '0123456789';
const CAPITALS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const ANY = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.;=';

describe('a QR code', () => {
  it('is written in the densest way that can say the text', () => {
    expect(qrMode('0400000000015')).toBe('numeric');
    expect(qrMode('W1*0400000000015*Q0.25*P45.50')).toBe('alphanumeric');
    expect(qrMode('SOAP-100')).toBe('alphanumeric');
    expect(qrMode('Soap-100')).toBe('byte');
    expect(qrMode('அரிசி')).toBe('byte');
    // Capitals are not digits, also when they look like a number written in sixteens.
    expect(qrMode('DEADBEEF')).toBe('alphanumeric');
    expect(qrMode('12AB')).toBe('alphanumeric');
    expect(qrMode('0x12')).toBe('byte');
  });

  /**
   * What follows does not ask the decoder. A decoder repairs what is a little wrong, as it is meant to: two wrong
   * bits of format information, or data laid a few modules off, read back as if nothing had happened, and the
   * symbol would only be weaker against dirt. So these are looked at directly.
   */

  it('says its level and mask in the fifteen bits the standard lists, in both places', () => {
    // ISO/IEC 18004, the table of format information: level M with masks 0 to 7.
    const listed = ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'];
    for (const body of ['0400000000015', text(90, CAPITALS, 3), text(106, ANY, 4)]) {
      for (let mask = 0; mask < 8; mask++) {
        const symbol = qrSymbol(body, mask) as QrSymbol;
        const n = symbol.size;
        const at = (x: number, y: number) => symbol.rows[y][x];
        // Beside the top-left corner mark: bits 0 to 7 down column 8, bits 8 to 14 leftwards along row 8, stepping over the timing lines.
        const first = [at(8, 0), at(8, 1), at(8, 2), at(8, 3), at(8, 4), at(8, 5), at(8, 7), at(8, 8), at(7, 8), at(5, 8), at(4, 8), at(3, 8), at(2, 8), at(1, 8), at(0, 8)];
        // Again: bits 0 to 7 leftwards from the right edge of row 8, bits 8 to 14 down column 8 to the bottom edge.
        const second = [at(n - 1, 8), at(n - 2, 8), at(n - 3, 8), at(n - 4, 8), at(n - 5, 8), at(n - 6, 8), at(n - 7, 8), at(n - 8, 8), at(8, n - 7), at(8, n - 6), at(8, n - 5), at(8, n - 4), at(8, n - 3), at(8, n - 2), at(8, n - 1)];
        expect(first.reverse().join(''), `mask ${mask}, beside the first corner mark`).toBe(listed[mask]);
        expect(second.reverse().join(''), `mask ${mask}, along the edges`).toBe(listed[mask]);
      }
    }
  });

  it('lays its codewords where the standard puts them: in pairs of columns from the right, up and down in turn, never on a pattern', () => {
    /** Finder patterns with their borders and the format information, the timing lines, the alignment pattern. */
    const pattern = (x: number, y: number, n: number) =>
      x === 6 || y === 6 || (x < 9 && y < 9) || (x >= n - 8 && y < 9) || (x < 9 && y >= n - 8) || (n > 21 && Math.abs(x - (n - 7)) <= 2 && Math.abs(y - (n - 7)) <= 2);
    for (const body of ['01234567', text(38, CAPITALS, 2), text(42, ANY, 3), text(149, DIGITS, 4), text(84, ANY, 5), text(154, CAPITALS, 6)]) {
      // Mask 0 darkens every module whose column and row add up to an even number: taken off again here.
      const symbol = qrSymbol(body, 0) as QrSymbol;
      const n = symbol.size;
      const columns: number[] = [];
      for (let x = n - 1; x >= 0; x--) if (x !== 6) columns.push(x);
      const bits: number[] = [];
      let upwards = true;
      for (let pair = 0; pair < columns.length; pair += 2) {
        for (let step = 0; step < n; step++) {
          const y = upwards ? n - 1 - step : step;
          for (const x of [columns[pair], columns[pair + 1]]) {
            if (!pattern(x, y, n)) bits.push(Number(symbol.rows[y][x]) ^ ((x + y) % 2 === 0 ? 1 : 0));
          }
        }
        upwards = !upwards;
      }
      const expected = qrCodewords(body) as number[];
      const found: number[] = [];
      for (let i = 0; i < expected.length; i++) found.push(bits.slice(i * 8, i * 8 + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
      expect(found, `version ${symbol.version}`).toEqual(expected);
      // What is left over after the last codeword is light: none in version 1, seven modules from version 2 on.
      expect(bits.slice(expected.length * 8)).toEqual(symbol.version === 1 ? [] : [0, 0, 0, 0, 0, 0, 0]);
    }
  });

  it('chooses the mask that scores lowest, by a score that follows the standard’s four rules', () => {
    // Worked by hand. All light, 21 a side: 42 lines of 21 alike (3 + 16 each), 400 squares of two by two (3 each),
    // nothing like a corner mark, and all one colour (the last rule at its highest, 90).
    const light = Array.from({ length: 21 }, () => '0'.repeat(21));
    expect(qrPenalty(light)).toBe(42 * 19 + 400 * 3 + 0 + 90);
    expect(qrPenalty(light.map((row) => row.replace(/0/g, '1')))).toBe(42 * 19 + 400 * 3 + 0 + 90);
    // A chessboard has no run, no square, nothing like a corner mark, and is as near half dark as 441 modules can be.
    expect(qrPenalty(light.map((_, y) => Array.from({ length: 21 }, (_m, x) => ((x + y) % 2 === 0 ? '1' : '0')).join('')))).toBe(0);
    // All light but for a first row that looks like a corner mark with four light modules after it:
    // runs 12 + 20 * 19 in the rows and 5 * 18 + 16 * 19 in the columns; (13 + 380) squares; one likeness (40); 90.
    expect(qrPenalty(['101110100000000000000', ...light.slice(1)])).toBe(12 + 380 + 90 + 304 + 393 * 3 + 40 + 90);
    for (const body of ['0400000000015', 'W1*T1*Q0.25*P35.00', text(100, ANY, 8)]) {
      const scores = Array.from({ length: 8 }, (_, mask) => qrPenalty((qrSymbol(body, mask) as QrSymbol).rows));
      expect(qrPenalty((qrSymbol(body) as QrSymbol).rows), body).toBe(Math.min(...scores));
      // The eight are not all alike, or choosing would mean nothing.
      expect(new Set(scores).size).toBeGreaterThan(1);
    }
  });

  it('gives the codewords of the standard’s own worked example', () => {
    // ISO/IEC 18004, the symbol encoding example: "01234567" in version 1 at level M. Sixteen data codewords
    // (the digits, a terminator and the pad bytes EC and 11 in turn), then ten of error correction.
    const hex = (qrCodewords('01234567') as number[]).map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
    expect(hex).toBe('10 20 0C 56 61 80 EC 11 EC 11 EC 11 EC 11 EC 11 A5 24 D4 C1 ED 36 C7 87 2C 55');
    expect(qrCodewords('')).toBeNull();
  });

  it('holds what the inventor’s table says each version holds at level M, and not one character more', () => {
    // DENSO WAVE, "Information capacity and versions of QR Code": digits, capitals and digits, bytes.
    const capacity = [
      [34, 20, 14],
      [63, 38, 26],
      [101, 61, 42],
      [149, 90, 62],
      [202, 122, 84],
      [255, 154, 106],
    ];
    capacity.forEach(([digits, capitals, bytes], i) => {
      const version = i + 1;
      expect(qrSymbol(text(digits, DIGITS, version))?.version, `version ${version}, digits`).toBe(version);
      expect(qrSymbol(text(capitals, CAPITALS, version + 10))?.version, `version ${version}, capitals`).toBe(version);
      expect(qrSymbol(text(bytes, ANY, version + 20))?.version, `version ${version}, bytes`).toBe(version);
      expect(qrSymbol(text(digits + 1, DIGITS, version))?.version ?? 7, `version ${version}, one digit more`).toBe(version + 1);
      expect(qrSymbol(text(capitals + 1, CAPITALS, version + 10))?.version ?? 7, `version ${version}, one capital more`).toBe(version + 1);
      expect(qrSymbol(text(bytes + 1, ANY, version + 20))?.version ?? 7, `version ${version}, one byte more`).toBe(version + 1);
    });
    expect(qrSymbol('')).toBeNull();
    expect(qrSymbol(text(256, DIGITS, 1))).toBeNull();
  });

  it('is read back as its text in every version, full and nearly empty, in each of the three ways of writing', async () => {
    const capacity = [
      [34, 20, 14],
      [63, 38, 26],
      [101, 61, 42],
      [149, 90, 62],
      [202, 122, 84],
      [255, 154, 106],
    ];
    for (let version = 1; version <= 6; version++) {
      const [digits, capitals, bytes] = capacity[version - 1];
      const before = version === 1 ? [0, 0, 0] : capacity[version - 2];
      for (const [length, alphabet] of [
        [digits, DIGITS],
        [before[0] + 1, DIGITS],
        [capitals, CAPITALS],
        [before[1] + 1, CAPITALS],
        [bytes, ANY],
        [before[2] + 1, ANY],
      ] as const) {
        // Spaces at the ends are part of the text for a decoder as for us; keep them out of the ends.
        const body = text(length, alphabet, version * 31 + length).replace(/^ | $/g, 'A');
        const symbol = qrSymbol(body) as QrSymbol;
        expect(symbol.version).toBe(version);
        expect(symbol.size).toBe(17 + 4 * version);
        expect(symbol.rows).toHaveLength(symbol.size);
        expect(await read(symbol), `version ${version}, ${length} of ${alphabet.slice(0, 12)}`).toEqual([body]);
      }
    }
  });

  it('is read back whichever of the eight masks is laid over it', async () => {
    for (const body of ['0400000000015', 'W1*0400000000015*Q0.25*P45.50', 'W1*SOAP-100*Q2*P80.00*BLot 42*E270131*D261230']) {
      const chosen = qrSymbol(body) as QrSymbol;
      const seen = new Set<string>();
      for (let mask = 0; mask < 8; mask++) {
        const symbol = qrSymbol(body, mask) as QrSymbol;
        seen.add(symbol.rows.join(''));
        expect(await read(symbol), `${body}, mask ${mask}`).toEqual([body]);
      }
      // Eight different pictures of the same text, and the one chosen is one of them.
      expect(seen.size).toBe(8);
      expect(seen.has(chosen.rows.join(''))).toBe(true);
    }
  });

  it('says Tamil and any other writing as it is', async () => {
    for (const body of ['பொன்னி அரிசி 5 கிலோ', 'W1*RICE-5*BLot அ1', 'naïve café', 'DEADBEEF', '12AB']) {
      expect(await read(qrSymbol(body) as QrSymbol), body).toEqual([body]);
    }
  });

  it('carries what the shop’s labels say', async () => {
    const bare = labelCode({ item: '0400000000015' }) as string;
    expect(bare).toBe('0400000000015');
    expect(qrSymbol(bare)).toMatchObject({ version: 1, size: 21, mode: 'numeric', quiet: 4 });
    const weighed = labelCode({ item: '0400000000015', quantity: 0.25, price: 45.5 }) as string;
    expect(qrSymbol(weighed)).toMatchObject({ version: 2, size: 25, mode: 'alphanumeric' });
    expect(await read(qrSymbol(weighed) as QrSymbol)).toEqual(['W1*0400000000015*Q0.25*P45.50']);
    const full = labelCode({ item: 'T1', quantity: 1.005, price: 140.7, batch: 'M1', expiry: '2027-01-31', packed: '2026-12-30' }) as string;
    expect(await read(qrSymbol(full) as QrSymbol)).toEqual(['W1*T1*Q1.005*P140.70*BM1*E270131*D261230']);
  });

  it('has the three corner marks, the timing lines and the dark module where the standard puts them', () => {
    for (const body of ['1', text(60, CAPITALS, 5), text(100, ANY, 9)]) {
      const symbol = qrSymbol(body) as QrSymbol;
      const at = (x: number, y: number) => symbol.rows[y][x];
      const n = symbol.size;
      for (const [cx, cy] of [
        [3, 3],
        [n - 4, 3],
        [3, n - 4],
      ]) {
        for (let dy = -3; dy <= 3; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            const ring = Math.max(Math.abs(dx), Math.abs(dy));
            expect(at(cx + dx, cy + dy), `corner mark at ${cx},${cy}`).toBe(ring === 2 ? '0' : '1');
          }
        }
      }
      for (let i = 8; i < n - 8; i++) {
        expect(at(i, 6)).toBe(i % 2 === 0 ? '1' : '0');
        expect(at(6, i)).toBe(i % 2 === 0 ? '1' : '0');
      }
      expect(at(8, n - 8)).toBe('1');
    }
  });

  it('gives its dark modules as runs that add up, counted from the corner of the quiet zone', () => {
    const symbol = qrSymbol('0400000000015') as QrSymbol;
    const runs = qrRuns(symbol);
    expect(qrWidth(symbol)).toBe(29);
    expect(runs[0]).toEqual({ x: 4, y: 4, width: 7 });
    expect(runs.reduce((sum, r) => sum + r.width, 0)).toBe(symbol.rows.join('').split('1').length - 1);
    for (const r of runs) {
      expect(r.x).toBeGreaterThanOrEqual(4);
      expect(r.x + r.width).toBeLessThanOrEqual(4 + symbol.size);
      expect(symbol.rows[r.y - 4].slice(r.x - 4, r.x - 4 + r.width)).toBe('1'.repeat(r.width));
    }
  });
});
