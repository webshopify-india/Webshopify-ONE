import type { ReceiptRow } from './receipt-row';

/** The two papers: dots across and letters across, at 203 dots an inch. */
export const PAPER = { 80: { dots: 576, columns: 48 }, 58: { dots: 384, columns: 32 } } as const;
export type Paper = keyof typeof PAPER;

const ESC = 0x1b;
const GS = 0x1d;
/** Rows of dots sent at once: cheap printers have little room to keep a picture in. */
const BAND = 128;

const START = [ESC, 0x40];
/** Feed past the knife, then cut and leave a corner; a printer without a knife only feeds. */
const END = [ESC, 0x64, 3, GS, 0x56, 66, 0];
/** 50 ms on pin 2, where the drawers of the tested kits are. */
const DRAWER = [ESC, 0x70, 0, 25, 250];

export interface ReceiptOptions {
  paper: Paper;
  openDrawer: boolean;
}

/** Words into lines of at most `width` letters; a word longer than a line is broken, never cut off. */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (let word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length <= width) {
      line += ` ${word}`;
      continue;
    }
    if (line) lines.push(line);
    while (word.length > width) {
      lines.push(word.slice(0, width));
      word = word.slice(width);
    }
    line = word;
  }
  if (line || lines.length === 0) lines.push(line);
  return lines;
}

/** Phrases on lines, each whole where it fits, and the figure at the right end of the last. */
function pairLines(left: readonly string[], right: string, width: number): string[] {
  const lines: string[] = [];
  for (const phrase of left) {
    const last = lines[lines.length - 1];
    if (last !== undefined && last.length + 2 + phrase.length <= width) lines[lines.length - 1] = `${last}  ${phrase}`;
    else lines.push(...wrap(phrase, width));
  }
  const last = lines[lines.length - 1] ?? '';
  if (last.length + 1 + right.length > width) lines.push(right.padStart(width));
  else lines[lines.length - 1] = last + right.padStart(width - last.length);
  return lines;
}

/** The rows as lines of letters. `big` letters are twice as wide. */
export function textLines(rows: readonly ReceiptRow[], columns: number): Array<{ text: string; bold: boolean; big: boolean }> {
  return rows.flatMap((r): Array<{ text: string; bold: boolean; big: boolean }> => {
    const plain = (lines: string[]) => lines.map((text) => ({ text, bold: false, big: false }));
    if (r.kind === 'rule') return plain(['-'.repeat(columns)]);
    if (r.kind === 'space') return plain(['']);
    if (r.kind === 'table') {
      const first = Math.max(...[r.head, ...r.rows].map((c) => c[0].length));
      const each = Math.floor((columns - first) / (r.head.length - 1));
      const start = columns - each * (r.head.length - 1);
      if ([r.head, ...r.rows].every((c) => c.slice(1).every((x) => x.length < each))) return plain([r.head, ...r.rows].map((c) => c[0].padEnd(start) + c.slice(1).map((x) => x.padStart(each)).join('')));
      return plain(r.rows.flatMap((c) => c.slice(1).flatMap((x, i) => pairLines([`${r.head[0]} ${c[0]}: ${r.head[i + 1]}`], x, columns))));
    }
    const width = r.big ? Math.floor(columns / 2) : columns;
    const lines = r.kind === 'pair' ? pairLines(r.left, r.right, width) : wrap(r.text, width).map((l) => (r.align === 'centre' ? ' '.repeat(Math.floor((width - l.length) / 2)) + l : l));
    return lines.map((text) => ({ text, bold: r.bold ?? false, big: r.big ?? false }));
  });
}

/** The receipt in the printer's own letters: small and fast. Only for rows that are plain (`isPlain`). */
export function printText(rows: readonly ReceiptRow[], options: ReceiptOptions): Uint8Array {
  const out: number[] = [...(options.openDrawer ? DRAWER : []), ...START];
  for (const l of textLines(rows, PAPER[options.paper].columns)) {
    if (/[^\x20-\x7e]/.test(l.text)) throw new Error('these letters are not in every printer: print a picture');
    out.push(ESC, 0x45, l.bold ? 1 : 0, GS, 0x21, l.big ? 0x11 : 0x00, ...[...l.text].map((c) => c.charCodeAt(0)), 0x0a);
  }
  return Uint8Array.from([...out, ...END]);
}

/** The receipt as a picture, for letters no printer has: one bit a dot, the leftmost in the highest bit, 1 is black. */
export function printPicture(bits: Uint8Array, options: ReceiptOptions): Uint8Array {
  const across = PAPER[options.paper].dots / 8;
  if (bits.length === 0 || bits.length % across !== 0) throw new Error(`not a picture ${across * 8} dots wide`);
  const height = bits.length / across;
  const parts: Uint8Array[] = [Uint8Array.from([...(options.openDrawer ? DRAWER : []), ...START])];
  for (let y = 0; y < height; y += BAND) {
    const rows = Math.min(BAND, height - y);
    parts.push(Uint8Array.from([GS, 0x76, 0x30, 0, across, 0, rows, 0]), bits.subarray(y * across, (y + rows) * across));
  }
  parts.push(Uint8Array.from(END));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
