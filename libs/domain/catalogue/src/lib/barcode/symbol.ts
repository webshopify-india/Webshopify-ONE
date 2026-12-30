import { hasGs1CheckDigit } from './check-digit';

/**
 * Barcodes as bars: which modules are dark, for EAN-13, EAN-8 and Code 128.
 * Pure, so the admin draws them and a test can hand them to a decoder that was
 * written by other people. Sizes are in modules; whoever draws picks the width
 * of one module.
 */

export type Symbology = 'ean13' | 'ean8' | 'code128';

export interface BarSymbol {
  symbology: Symbology;
  /** What the scanner sends. */
  data: string;
  /** What is printed under the bars. */
  text: string;
  /** One character per module, '1' dark and '0' light, without the quiet zones. */
  modules: string;
  /** Light modules that must stay empty before and after the bars (GS1 General Specifications, table 5-44; Code 128: ten). */
  quietLeft: number;
  quietRight: number;
}

// EAN/UPC number set A; set C is its complement and set B is set C read backwards.
const SET_A = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const SET_C = SET_A.map((p) => p.replace(/[01]/g, (b) => (b === '0' ? '1' : '0')));
const SET_B = SET_C.map((p) => p.split('').reverse().join(''));
// Which of sets A and B the six left-hand digits of an EAN-13 use, by its first digit.
const LEFT_SETS = ['AAAAAA', 'AABABB', 'AABBAB', 'AABBBA', 'ABAABB', 'ABBAAB', 'ABBBAA', 'ABABAB', 'ABABBA', 'ABBABA'];

const GUARD = '101';
const CENTRE = '01010';

/** The 95 modules of an EAN-13 symbol. */
export function ean13Modules(code: string): string {
  if (!/^\d{13}$/.test(code) || !hasGs1CheckDigit(code)) throw new Error('thirteen digits ending in their check digit');
  const sets = LEFT_SETS[Number(code[0])];
  let left = '';
  for (let i = 0; i < 6; i++) left += (sets[i] === 'A' ? SET_A : SET_B)[Number(code[i + 1])];
  let right = '';
  for (let i = 7; i < 13; i++) right += SET_C[Number(code[i])];
  return GUARD + left + CENTRE + right + GUARD;
}

/** The 67 modules of an EAN-8 symbol. */
export function ean8Modules(code: string): string {
  if (!/^\d{8}$/.test(code) || !hasGs1CheckDigit(code)) throw new Error('eight digits ending in their check digit');
  let left = '';
  for (let i = 0; i < 4; i++) left += SET_A[Number(code[i])];
  let right = '';
  for (let i = 4; i < 8; i++) right += SET_C[Number(code[i])];
  return GUARD + left + CENTRE + right + GUARD;
}

/**
 * Code 128 element widths by symbol value, bar first: 0 to 102 the characters,
 * 103 to 105 the start characters of sets A, B and C, 106 the stop character.
 * Taken from table 5-25 of the GS1 General Specifications, Release 26.0.
 */
const CODE128_WIDTHS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const CODE_C = 99;
const CODE_B = 100;
const START_B = 104;
const START_C = 105;
const STOP = 106;

/** Symbol values for a text, in sets B and C, in as few symbols as will do; null when a character has no place in set B. */
export function code128Values(text: string): number[] | null {
  if (text.length === 0 || !/^[\x20-\x7e]+$/.test(text)) return null;
  const n = text.length;
  const digit = (i: number) => i < n && text[i] >= '0' && text[i] <= '9';
  // Fewest symbols from position i to the end when standing in set B or in set C.
  const inB: number[] = new Array(n + 1).fill(0);
  const inC: number[] = new Array(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    const pair = digit(i) && digit(i + 1);
    inC[i] = pair ? 1 + inC[i + 2] : Infinity;
    inB[i] = 1 + inB[i + 1];
    if (pair) inB[i] = Math.min(inB[i], 1 + inC[i]);
    if (!pair) inC[i] = 1 + inB[i];
  }
  const values: number[] = [];
  let set: 'B' | 'C' = inC[0] < inB[0] ? 'C' : 'B';
  values.push(set === 'C' ? START_C : START_B);
  let i = 0;
  while (i < n) {
    const pair = digit(i) && digit(i + 1);
    if (set === 'C') {
      if (pair) {
        values.push(Number(text.slice(i, i + 2)));
        i += 2;
      } else {
        values.push(CODE_B);
        set = 'B';
      }
    } else if (pair && 1 + inC[i] < 1 + inB[i + 1]) {
      values.push(CODE_C);
      set = 'C';
    } else {
      values.push(text.charCodeAt(i) - 32);
      i += 1;
    }
  }
  let sum = values[0];
  for (let k = 1; k < values.length; k++) sum += values[k] * k;
  values.push(sum % 103, STOP);
  return values;
}

/** The modules of a Code 128 symbol, or null when the text cannot be carried. */
export function code128Modules(text: string): string | null {
  const values = code128Values(text);
  if (values === null) return null;
  let modules = '';
  for (const value of values) {
    const widths = CODE128_WIDTHS[value];
    for (let k = 0; k < widths.length; k++) modules += (k % 2 === 0 ? '1' : '0').repeat(Number(widths[k]));
  }
  return modules;
}

/**
 * The symbol a barcode is printed as: EAN-13 for thirteen digits with a good
 * check digit, and for the twelve of a UPC-A (the same bars with a zero in
 * front); EAN-8 for eight; Code 128 for anything else a shop keeps as a
 * barcode. Null when it cannot be printed at all.
 */
export function symbolFor(code: string): BarSymbol | null {
  if (/^\d{13}$/.test(code) && hasGs1CheckDigit(code)) return { symbology: 'ean13', data: code, text: code, modules: ean13Modules(code), quietLeft: 11, quietRight: 7 };
  if (/^\d{12}$/.test(code) && hasGs1CheckDigit(code)) return { symbology: 'ean13', data: code, text: code, modules: ean13Modules('0' + code), quietLeft: 11, quietRight: 7 };
  if (/^\d{8}$/.test(code) && hasGs1CheckDigit(code)) return { symbology: 'ean8', data: code, text: code, modules: ean8Modules(code), quietLeft: 7, quietRight: 7 };
  const modules = code128Modules(code);
  return modules === null ? null : { symbology: 'code128', data: code, text: code, modules, quietLeft: 10, quietRight: 10 };
}

/** Width of a symbol with its quiet zones, in modules. */
export function symbolWidth(symbol: BarSymbol): number {
  return symbol.quietLeft + symbol.modules.length + symbol.quietRight;
}

/** The dark bars of a symbol as runs: where each starts, counted from the left edge of the left quiet zone, and how wide it is. */
export function bars(symbol: BarSymbol): Array<{ x: number; width: number }> {
  const out: Array<{ x: number; width: number }> = [];
  const m = symbol.modules;
  for (let i = 0; i < m.length; ) {
    if (m[i] === '0') {
      i++;
      continue;
    }
    let j = i;
    while (j < m.length && m[j] === '1') j++;
    out.push({ x: symbol.quietLeft + i, width: j - i });
    i = j;
  }
  return out;
}
