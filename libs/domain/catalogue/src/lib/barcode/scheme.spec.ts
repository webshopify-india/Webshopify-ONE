import { gs1CheckDigit, hasGs1CheckDigit, verifierDigit } from './check-digit';
import {
  DEFAULT_SCHEME,
  ITEM_PREFIXES,
  inStoreNumber,
  maxScaleCode,
  maxWeighedValue,
  parseScheme,
  readScan,
  valueDigits,
  weighedCode,
  weighedSale,
  type BarcodeScheme,
} from './scheme';

const scheme = (over: Partial<BarcodeScheme> = {}): BarcodeScheme => ({ ...DEFAULT_SCHEME, weighedPrefix: '21', ...over });
const body = (over: Record<string, unknown> = {}) => ({ itemPrefix: '04', weighedPrefix: '21', weighedItemDigits: 5, weighedVerifier: false, weighedValue: 'weight', weighedDecimals: 3, ...over });

describe('check digits (GS1 General Specifications 7.9)', () => {
  it('works the standard check digit as the worked example of the standard does', () => {
    // Table 7-9: the 18-digit number 37610425002123456 has check digit 9.
    expect(gs1CheckDigit('37610425002123456')).toBe(9);
    // A pack off the shelf.
    expect(gs1CheckDigit('890103089547')).toBe(0);
    expect(hasGs1CheckDigit('8901030895470')).toBe(true);
    expect(hasGs1CheckDigit('8901030895471')).toBe(false);
    expect(hasGs1CheckDigit('96385074')).toBe(true);
    expect(hasGs1CheckDigit('036000291452')).toBe(true);
    expect(hasGs1CheckDigit('123')).toBe(false);
    expect(hasGs1CheckDigit('89010308954A0')).toBe(false);
  });

  it('works the verifier of a four-digit and a five-digit field as the worked examples do', () => {
    // Table 7-15: 2875 gives 9. Table 7-17: 14685 gives 6.
    expect(verifierDigit('2875')).toBe(9);
    expect(verifierDigit('14685')).toBe(6);
    expect(verifierDigit('0000')).toBe(0);
    expect(verifierDigit('00000')).toBe(0);
    expect(() => verifierDigit('123')).toThrow();
    expect(() => verifierDigit('123456')).toThrow();
  });

  it('gives every single-digit slip in a field another verifier', () => {
    // What the verifier is for: one digit read wrong must not go unnoticed.
    for (const field of ['2875', '14685', '0250', '00250', '9999', '99999', '1000', '10000']) {
      const right = verifierDigit(field);
      for (let i = 0; i < field.length; i++) {
        for (let d = 0; d <= 9; d++) {
          if (String(d) === field[i]) continue;
          const wrong = field.slice(0, i) + d + field.slice(i + 1);
          expect(verifierDigit(wrong), `${field} read as ${wrong}`).not.toBe(right);
        }
      }
    }
  });
});

describe('the shop’s barcode scheme', () => {
  it('takes the four layouts the standard recommends and no other', () => {
    for (const [digits, verifier, left] of [
      [5, true, 4],
      [4, true, 5],
      [6, false, 4],
      [5, false, 5],
    ] as const) {
      const { value, errors } = parseScheme(body({ weighedItemDigits: digits, weighedVerifier: verifier }));
      expect(errors, `${digits} digits, verifier ${verifier}`).toEqual([]);
      expect(valueDigits(value)).toBe(left);
    }
    for (const [digits, verifier] of [
      [6, true],
      [4, false],
      [3, false],
      [7, false],
    ] as const) {
      expect(parseScheme(body({ weighedItemDigits: digits, weighedVerifier: verifier })).errors.map((e) => e.field)).toContain('weighedItemDigits');
    }
  });

  it('keeps to the prefixes set aside for a shop’s own numbers: never 890, never any other real prefix', () => {
    for (const prefix of ITEM_PREFIXES) expect(parseScheme(body({ itemPrefix: prefix, weighedPrefix: null })).errors).toEqual([]);
    for (const prefix of ['89', '890', '00', '01', '03', '05', '10', '19', '30', '50', '99', '4', '040', '', 4, null, undefined]) {
      const { errors } = parseScheme(body({ itemPrefix: prefix as unknown }));
      expect(errors.map((e) => e.code), String(prefix)).toContain('PREFIX_NOT_RESTRICTED');
    }
    // 04 is for a company's own items of fixed measure; weights and prices travel under 02 or 20 to 29.
    expect(parseScheme(body({ itemPrefix: '20', weighedPrefix: '04' })).errors.map((e) => e.code)).toEqual(['PREFIX_NOT_RESTRICTED']);
    expect(parseScheme(body({ weighedPrefix: '89' })).errors.map((e) => e.code)).toEqual(['PREFIX_NOT_RESTRICTED']);
  });

  it('refuses one prefix for both kinds, and takes no weighed prefix at all', () => {
    expect(parseScheme(body({ itemPrefix: '21', weighedPrefix: '21' })).errors.map((e) => e.code)).toEqual(['PREFIXES_CLASH']);
    for (const none of [null, undefined, '']) expect(parseScheme(body({ weighedPrefix: none })).value.weighedPrefix).toBeNull();
  });

  it('keeps a weight to three decimals and a price to two', () => {
    expect(parseScheme(body({ weighedDecimals: 3 })).errors).toEqual([]);
    expect(parseScheme(body({ weighedDecimals: 4 })).errors.map((e) => e.field)).toEqual(['weighedDecimals']);
    expect(parseScheme(body({ weighedDecimals: 1.5 })).errors.map((e) => e.field)).toEqual(['weighedDecimals']);
    expect(parseScheme(body({ weighedValue: 'price', weighedDecimals: 2 })).errors).toEqual([]);
    expect(parseScheme(body({ weighedValue: 'price', weighedDecimals: 3 })).errors.map((e) => e.field)).toEqual(['weighedDecimals']);
    expect(parseScheme(body({ weighedValue: 'volume' })).errors.map((e) => e.field)).toContain('weighedValue');
    expect(parseScheme({}).errors.map((e) => e.field).sort()).toEqual(['itemPrefix', 'weighedDecimals', 'weighedItemDigits', 'weighedValue', 'weighedVerifier']);
  });

  it('says how much a layout holds', () => {
    expect(maxScaleCode(scheme({ weighedItemDigits: 4, weighedVerifier: true }))).toBe(9999);
    expect(maxScaleCode(scheme({ weighedItemDigits: 6 }))).toBe(999999);
    expect(maxWeighedValue(scheme())).toBe(99.999);
    expect(maxWeighedValue(scheme({ weighedItemDigits: 6 }))).toBe(9.999);
    expect(maxWeighedValue(scheme({ weighedValue: 'price', weighedDecimals: 2 }))).toBe(999.99);
  });
});

describe('the number a shop gives an item', () => {
  it('is the prefix, a running number of ten digits and the check digit', () => {
    expect(inStoreNumber('04', 1)).toBe('0400000000015');
    expect(inStoreNumber('04', 2)).toBe('0400000000022');
    expect(inStoreNumber('29', 9_999_999_999)).toBe('2999999999991');
    for (const prefix of ITEM_PREFIXES) {
      for (const sequence of [1, 7, 10, 123, 99_999, 4_294_967_296, 9_999_999_999]) {
        const code = inStoreNumber(prefix, sequence);
        expect(code).toMatch(/^\d{13}$/);
        expect(code.startsWith(prefix)).toBe(true);
        expect(Number(code.slice(2, 12))).toBe(sequence);
        expect(hasGs1CheckDigit(code)).toBe(true);
      }
    }
  });

  it('is never made under a prefix that belongs to someone, nor past its ten digits', () => {
    for (const prefix of ['890', '89', '00', '50']) expect(() => inStoreNumber(prefix, 1)).toThrow();
    for (const sequence of [0, -1, 1.5, 10_000_000_000, Number.NaN]) expect(() => inStoreNumber('04', sequence)).toThrow();
  });
});

describe('a barcode that carries a weight or a price', () => {
  it('is written and read back the same in each layout', () => {
    const layouts: Array<Partial<BarcodeScheme>> = [
      { weighedItemDigits: 5, weighedVerifier: true },
      { weighedItemDigits: 4, weighedVerifier: true },
      { weighedItemDigits: 6, weighedVerifier: false },
      { weighedItemDigits: 5, weighedVerifier: false },
    ];
    for (const layout of layouts) {
      const s = scheme(layout);
      for (const [scaleCode, weight] of [
        [1, 0.001],
        [42, 0.25],
        [maxScaleCode(s), maxWeighedValue(s)],
        [305, 1.005],
        [7, 2.675],
      ] as const) {
        const made = weighedCode(s, scaleCode, weight);
        if (!('code' in made)) throw new Error(`${JSON.stringify(layout)}: ${made.error}`);
        expect(made.code).toMatch(/^21\d{11}$/);
        expect(hasGs1CheckDigit(made.code)).toBe(true);
        expect(readScan(s, made.code)).toEqual({ kind: 'weighed', code: made.code, scaleCode, value: weight, valueIs: 'weight' });
      }
    }
  });

  it('has the layout the standard draws: prefix, item, verifier, value, check digit', () => {
    expect(weighedCode(scheme({ weighedItemDigits: 5, weighedVerifier: false }), 42, 0.25)).toEqual({ code: '2100042002500' });
    // The verifier stands between the scale code and the value; its own sums are tested above.
    const five = weighedCode(scheme({ weighedItemDigits: 4, weighedVerifier: true }), 42, 0.25);
    expect('code' in five && five.code.slice(0, 12)).toBe(`210042${verifierDigit('00250')}00250`);
    const four = weighedCode(scheme({ weighedItemDigits: 5, weighedVerifier: true }), 42, 0.25);
    expect('code' in four && four.code.slice(0, 12)).toBe(`2100042${verifierDigit('0250')}0250`);
    expect(weighedCode(scheme({ weighedValue: 'price', weighedDecimals: 2 }), 42, 45.5)).toEqual({ code: '2100042045507' });
  });

  it('carries a price as it carries a weight', () => {
    const s = scheme({ weighedValue: 'price', weighedDecimals: 2 });
    const made = weighedCode(s, 42, 45.5);
    if (!('code' in made)) throw new Error(made.error);
    expect(made.code.slice(0, 12)).toBe('210004204550');
    expect(readScan(s, made.code)).toEqual({ kind: 'weighed', code: made.code, scaleCode: 42, value: 45.5, valueIs: 'price' });
    const whole = scheme({ weighedValue: 'price', weighedDecimals: 0 });
    const rupees = weighedCode(whole, 42, 120);
    expect('code' in rupees && readScan(whole, rupees.code)).toMatchObject({ value: 120, valueIs: 'price' });
  });

  it('is not written for what it has no room for', () => {
    expect(weighedCode(scheme({ weighedPrefix: null }), 42, 0.25)).toEqual({ error: 'NOT_IN_USE' });
    expect(weighedCode(scheme(), 100_000, 0.25)).toEqual({ error: 'SCALE_CODE_TOO_LONG' });
    expect(weighedCode(scheme(), 0, 0.25)).toEqual({ error: 'SCALE_CODE_TOO_LONG' });
    expect(weighedCode(scheme(), 1.5, 0.25)).toEqual({ error: 'SCALE_CODE_TOO_LONG' });
    expect(weighedCode(scheme(), 42, 0)).toEqual({ error: 'VALUE_NOT_POSITIVE' });
    expect(weighedCode(scheme(), 42, -1)).toEqual({ error: 'VALUE_NOT_POSITIVE' });
    expect(weighedCode(scheme(), 42, Number.NaN)).toEqual({ error: 'VALUE_NOT_POSITIVE' });
    expect(weighedCode(scheme(), 42, 0.2505)).toEqual({ error: 'VALUE_TOO_FINE' });
    expect(weighedCode(scheme(), 42, 100)).toEqual({ error: 'VALUE_TOO_LARGE' });
    expect(weighedCode(scheme({ weighedItemDigits: 6 }), 42, 10)).toEqual({ error: 'VALUE_TOO_LARGE' });
  });

  it('is told from a misread one by its verifier', () => {
    const s = scheme({ weighedItemDigits: 5, weighedVerifier: true });
    const made = weighedCode(s, 42, 0.25);
    if (!('code' in made)) throw new Error(made.error);
    // One digit of the weight read wrong, with a check digit that happens to fit: only the verifier can tell.
    const slipped = made.code.slice(0, 8) + '0350';
    const forged = slipped + gs1CheckDigit(slipped);
    expect(readScan(s, forged)).toEqual({ kind: 'damaged', code: forged, reason: 'VERIFIER_MISMATCH' });
    // Without a verifier in the layout the same slip passes: the standard says so, and so does the shop's choice.
    const plainLayout = scheme({ weighedItemDigits: 5, weighedVerifier: false });
    const loose = '210004200350';
    expect(readScan(plainLayout, loose + gs1CheckDigit(loose))).toMatchObject({ kind: 'weighed', value: 0.35 });
  });

  it('leaves alone whatever is not one of the shop’s weighed barcodes', () => {
    const s = scheme();
    for (const code of ['8901030895470', '0400000000015', 'SKU-0001', '2100042002505', '210004200250', '21000420025000', '']) {
      expect(readScan(s, code), code).toEqual({ kind: 'plain', code });
    }
    // No weighed barcodes in use: nothing is taken for one.
    expect(readScan(scheme({ weighedPrefix: null }), '2100042002500')).toEqual({ kind: 'plain', code: '2100042002500' });
    // A scanner that sends spaces around the digits.
    expect(readScan(s, ' 2100042002500\n')).toMatchObject({ kind: 'weighed', scaleCode: 42, value: 0.25 });
  });

  it('means so much of the item for so much money', () => {
    expect(weighedSale({ value: 0.25, valueIs: 'weight' }, { sellingPrice: 182, unitDecimals: 3 })).toEqual({ quantity: 0.25, price: 45.5 });
    expect(weighedSale({ value: 1.005, valueIs: 'weight' }, { sellingPrice: 49.9, unitDecimals: 3 })).toEqual({ quantity: 1.005, price: 50.15 });
    // A weight finer than the item's unit keeps is not rounded away.
    expect(weighedSale({ value: 0.255, valueIs: 'weight' }, { sellingPrice: 100, unitDecimals: 2 })).toEqual({ error: 'QUANTITY_NOT_IN_UNIT' });
    expect(weighedSale({ value: 0.25, valueIs: 'weight' }, { sellingPrice: 100, unitDecimals: 0 })).toEqual({ error: 'QUANTITY_NOT_IN_UNIT' });
    // A price is taken as it stands; the quantity is what that money buys.
    expect(weighedSale({ value: 45.5, valueIs: 'price' }, { sellingPrice: 182, unitDecimals: 3 })).toEqual({ quantity: 0.25, price: 45.5 });
    expect(weighedSale({ value: 50, valueIs: 'price' }, { sellingPrice: 182, unitDecimals: 3 })).toEqual({ quantity: 0.275, price: 50 });
    expect(weighedSale({ value: 50, valueIs: 'price' }, { sellingPrice: 0, unitDecimals: 3 })).toEqual({ error: 'NO_PRICE' });
  });
});
