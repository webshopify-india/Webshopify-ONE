import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import zlib from 'node:zlib';
import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader';
import { gs1CheckDigit } from './check-digit';
import { inStoreNumber, weighedCode, DEFAULT_SCHEME } from './scheme';
import { bars, code128Modules, code128Values, ean13Modules, ean8Modules, symbolFor, symbolWidth, type BarSymbol } from './symbol';

/**
 * The bars are read back by a decoder other people wrote (ZXing, through
 * zxing-wasm): a picture is made of each symbol and handed to it. A wrong
 * pattern in the tables, a wrong check character or a wrong quiet zone shows
 * as a symbol that reads as something else or not at all.
 */
const require = createRequire(import.meta.url);
const zxingWasm = readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
prepareZXingModule({ overrides: { wasmBinary: zxingWasm.buffer.slice(zxingWasm.byteOffset, zxingWasm.byteOffset + zxingWasm.byteLength) as ArrayBuffer } });

/** A grey PNG of one byte a pixel. */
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

/** The symbol as a picture: three pixels a module, its own quiet zones and nothing more around it. */
function picture(symbol: BarSymbol, scale = 3, height = 60): Buffer {
  const width = symbolWidth(symbol) * scale;
  const pixels = Buffer.alloc(width * height, 255);
  for (const bar of bars(symbol)) for (let y = 0; y < height; y++) pixels.fill(0, y * width + bar.x * scale, y * width + (bar.x + bar.width) * scale);
  return png(width, height, pixels);
}

async function read(symbol: BarSymbol, formats: ReaderOptions['formats']): Promise<Array<{ text: string; format: string }>> {
  const found = await readBarcodes(picture(symbol), { formats, tryHarder: true });
  return found.filter((r) => r.isValid).map((r) => ({ text: r.text, format: r.format }));
}

// The same numbers every run.
function numbers(count: number, digits: number, seed: number): string[] {
  const out: string[] = [];
  let x = seed;
  while (out.length < count) {
    let s = '';
    while (s.length < digits) {
      x = (x * 1103515245 + 12345) % 2147483648;
      s += String(x % 10);
    }
    out.push(s);
  }
  return out;
}

describe('EAN-13 bars', () => {
  it('are read back as the number they were made for, whatever the first digit', async () => {
    const bodies = numbers(120, 12, 7);
    // Every first digit picks another mix of the two left-hand sets.
    for (let first = 0; first <= 9; first++) bodies.push(String(first) + numbers(1, 11, 100 + first)[0]);
    // Every digit in every place.
    for (let d = 0; d <= 9; d++) bodies.push(String(d).repeat(12));
    for (const body of bodies) {
      const code = body + gs1CheckDigit(body);
      const symbol = symbolFor(code);
      expect(symbol?.symbology).toBe('ean13');
      expect(await read(symbol as BarSymbol, ['EAN-13']), code).toEqual([{ text: code, format: 'EAN13' }]);
    }
  });

  it('have the shape the standard gives them', () => {
    const modules = ean13Modules('8901030895470');
    expect(modules).toHaveLength(95);
    expect(modules.slice(0, 3)).toBe('101');
    expect(modules.slice(45, 50)).toBe('01010');
    expect(modules.slice(92)).toBe('101');
    // Each of the twelve digits takes seven modules, two bars and two spaces.
    for (let i = 0; i < 12; i++) {
      const at = 3 + i * 7 + (i >= 6 ? 5 : 0);
      const digit = modules.slice(at, at + 7);
      expect(digit.match(/1+/g), `digit ${i}`).toHaveLength(2);
    }
    expect(() => ean13Modules('8901030895471')).toThrow();
    expect(() => ean13Modules('890103089547')).toThrow();
  });

  it('carry the numbers the shop makes up: an item number and a weighed barcode', async () => {
    const item = inStoreNumber('04', 123);
    expect(await read(symbolFor(item) as BarSymbol, ['EAN-13'])).toEqual([{ text: item, format: 'EAN13' }]);
    const weighed = weighedCode({ ...DEFAULT_SCHEME, weighedPrefix: '21', weighedVerifier: true }, 42, 0.25);
    if (!('code' in weighed)) throw new Error(weighed.error);
    expect(await read(symbolFor(weighed.code) as BarSymbol, ['EAN-13'])).toEqual([{ text: weighed.code, format: 'EAN13' }]);
  });

  it('print a twelve-digit UPC-A as what it is', async () => {
    for (const body of ['03600029145', '01234567890', ...numbers(20, 11, 3)]) {
      const code = body + gs1CheckDigit(body);
      const symbol = symbolFor(code) as BarSymbol;
      expect(symbol.symbology).toBe('ean13');
      expect(symbol.text).toBe(code);
      // The decoder names it a UPC-A and writes it out in thirteen digits, with the zero it stands for in front.
      expect(await read(symbol, ['UPC-A']), code).toEqual([{ text: '0' + code, format: 'UPCA' }]);
    }
  });
});

describe('EAN-8 bars', () => {
  it('are read back as the number they were made for', async () => {
    for (const body of ['9638507', ...numbers(60, 7, 11), ...Array.from({ length: 10 }, (_, d) => String(d).repeat(7))]) {
      const code = body + gs1CheckDigit(body);
      const symbol = symbolFor(code) as BarSymbol;
      expect(symbol.symbology).toBe('ean8');
      expect(ean8Modules(code)).toHaveLength(67);
      expect(await read(symbol, ['EAN-8']), code).toEqual([{ text: code, format: 'EAN8' }]);
    }
  });
});

describe('Code 128 bars', () => {
  const decode = async (text: string) => read(symbolFor(text) as BarSymbol, ['Code128']);

  it('carry every pair of digits of set C', async () => {
    const pairs = Array.from({ length: 100 }, (_, n) => String(n).padStart(2, '0'));
    for (let i = 0; i < pairs.length; i += 10) {
      const text = pairs.slice(i, i + 10).join('');
      // All digits and an even count: the start character of set C and ten symbols.
      expect(code128Values(text)?.slice(0, -2)).toEqual([105, ...pairs.slice(i, i + 10).map(Number)]);
      expect(await decode(text), text).toEqual([{ text, format: 'Code128' }]);
    }
  });

  it('carry every character of set B', async () => {
    const all = Array.from({ length: 95 }, (_, n) => String.fromCharCode(32 + n)).join('');
    for (let i = 0; i < all.length; i += 12) {
      // A letter at each end, so that a space is never the first or the last thing in the symbol.
      const text = 'x' + all.slice(i, i + 12) + 'x';
      expect(await decode(text), JSON.stringify(text)).toEqual([{ text, format: 'Code128' }]);
    }
  });

  it('change between the sets where that is shorter', async () => {
    expect(code128Values('SKU-0001')?.slice(0, -2)).toEqual([104, 51, 43, 53, 13, 99, 0, 1]);
    expect(code128Values('1234AB')?.slice(0, -2)).toEqual([105, 12, 34, 100, 33, 34]);
    expect(code128Values('A12B')?.slice(0, -2)).toEqual([104, 33, 17, 18, 34]);
    // Five digits can be said in five symbols in two ways; either will do, a sixth symbol will not.
    expect(code128Values('12345')?.slice(0, -2)).toHaveLength(5);
    expect(code128Values('123456')?.slice(0, -2)).toEqual([105, 12, 34, 56]);
    expect(code128Values('ABC123456')?.slice(0, -2)).toEqual([104, 33, 34, 35, 99, 12, 34, 56]);
    for (const text of ['SKU-0001', '1234AB', 'A12B', '12345', 'ABC123456', 'A1B22C333D4444E55555', '1', '12', '123', 'RICE 25KG', 'x~y', '9876543210987']) {
      expect(await decode(text), text).toEqual([{ text, format: 'Code128' }]);
    }
  });

  it('end in the right check character, whichever of the 103 it is', async () => {
    const seen = new Map<number, string>();
    for (let n = 0; seen.size < 103 && n < 20000; n++) {
      const text = 'W' + n;
      const values = code128Values(text) as number[];
      const check = values[values.length - 2];
      if (!seen.has(check)) seen.set(check, text);
    }
    expect([...seen.keys()].sort((a, b) => a - b)).toEqual(Array.from({ length: 103 }, (_, n) => n));
    for (const [check, text] of seen) expect(await decode(text), `check character ${check} of ${text}`).toEqual([{ text, format: 'Code128' }]);
  });

  it('are eleven modules a character, and thirteen for the stop', () => {
    expect(code128Modules('A')).toHaveLength(11 * 3 + 13);
    expect(code128Modules('1234')).toHaveLength(11 * 4 + 13);
    expect(code128Modules('A')?.endsWith('1100011101011')).toBe(true);
  });

  it('are not made for what the two sets cannot say', () => {
    for (const text of ['', 'tab\there', 'line\nbreak', 'அரிசி', 'café', '\u007f']) {
      expect(code128Values(text), JSON.stringify(text)).toBeNull();
      expect(symbolFor(text), JSON.stringify(text)).toBeNull();
    }
  });
});

describe('which symbol a barcode is printed as', () => {
  it('is EAN for a number with a good check digit and Code 128 for anything else', () => {
    expect(symbolFor('8901030895470')).toMatchObject({ symbology: 'ean13', quietLeft: 11, quietRight: 7 });
    expect(symbolFor('036000291452')).toMatchObject({ symbology: 'ean13', text: '036000291452' });
    expect(symbolFor('96385074')).toMatchObject({ symbology: 'ean8', quietLeft: 7, quietRight: 7 });
    expect(symbolFor('8901030895471')).toMatchObject({ symbology: 'code128', quietLeft: 10, quietRight: 10 });
    expect(symbolFor('SKU-0001')).toMatchObject({ symbology: 'code128' });
    expect(symbolFor('12345')).toMatchObject({ symbology: 'code128' });
  });

  it('gives the bars as runs that add up to the dark modules, counted from the edge of the quiet zone', () => {
    const symbol = symbolFor('8901030895470') as BarSymbol;
    const runs = bars(symbol);
    expect(symbolWidth(symbol)).toBe(113);
    expect(runs[0]).toEqual({ x: 11, width: 1 });
    expect(runs.reduce((sum, r) => sum + r.width, 0)).toBe(symbol.modules.split('1').length - 1);
    expect(runs[runs.length - 1].x + runs[runs.length - 1].width).toBe(11 + 95);
    for (let i = 1; i < runs.length; i++) expect(runs[i].x).toBeGreaterThan(runs[i - 1].x + runs[i - 1].width);
  });
});
