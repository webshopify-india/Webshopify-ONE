import type { ReceiptRow } from '@webshopify-one/pos/receipt-row';

/**
 * A receipt as black dots, for letters no printer has. Tamil has to be shaped (signs before, above and around their
 * letter), which the window's own text drawing does. Sizes are for 203 dots an inch: 24 dots are 3 mm.
 */
const SIZE = 24;
const LINE = 34;
const FAMILY = "'Inter Variable', 'Noto Sans Tamil Variable', sans-serif";
const font = (bold: boolean, big: boolean) => `${bold ? 700 : 500} ${big ? SIZE * 1.6 : SIZE}px ${FAMILY}`;
/** One canvas can be only so high; a long bill is drawn in pieces. */
const PIECE = 2_048;
/** Darker than this is black: a little generous, so that thin strokes of Tamil stay whole. */
const INK = 150;

interface Mark {
  text: string;
  x: number;
  y: number;
  font: string;
  high: number;
}

export async function drawReceipt(rows: readonly ReceiptRow[], dots: number): Promise<Uint8Array> {
  const letters = rows.map((r) => (r.kind === 'text' ? r.text : r.kind === 'pair' ? r.left.join(' ') + r.right : r.kind === 'table' ? r.head.join('') : '')).join('');
  await Promise.all([false, true].map((bold) => document.fonts.load(font(bold, false), letters)));
  const canvas = document.createElement('canvas');
  canvas.width = dots;
  canvas.height = PIECE;
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  if (!pen) throw new Error('nothing to draw on');
  const measure = (text: string, f: string) => {
    pen.font = f;
    const m = pen.measureText(text);
    // Some signs reach past the width the letter is said to have.
    return Math.ceil(Math.max(m.width, m.actualBoundingBoxRight));
  };

  const marks: Mark[] = [];
  const rules: number[] = [];
  let y = 0;
  const put = (text: string, x: number, f: string, high: number) => marks.push({ text, x, y, font: f, high });
  for (const r of rows) {
    if (r.kind === 'space') y += LINE / 2;
    else if (r.kind === 'rule') {
      rules.push(y + 6);
      y += 14;
    } else if (r.kind === 'table') {
      const f = font(false, false);
      const all = [r.head, ...r.rows];
      const first = Math.max(...all.map((c) => measure(c[0], f)));
      const each = (dots - first) / (r.head.length - 1);
      if (all.every((c) => c.slice(1).every((x) => measure(x, f) + 10 <= each))) {
        for (const cells of all) {
          cells.forEach((cell, i) => put(cell, i === 0 ? 0 : first + each * i - measure(cell, f), f, LINE));
          y += LINE;
        }
      } else for (const cells of r.rows) cells.slice(1).forEach((x, i) => pair([`${r.head[0]} ${cells[0]}: ${r.head[i + 1]}`], x, f, LINE));
    } else {
      const f = font(r.bold ?? false, r.big ?? false);
      const high = r.big ? LINE * 1.5 : LINE;
      if (r.kind === 'pair') pair(r.left, r.right, f, high);
      else
        for (const line of wrapped(r.text, dots, f)) {
          put(line, r.align === 'centre' ? Math.floor((dots - measure(line, f)) / 2) : 0, f, high);
          y += high;
        }
    }
  }

  function wrapped(text: string, width: number, f: string): string[] {
    const lines: string[] = [];
    let line = '';
    for (const word of text.split(/\s+/).filter(Boolean)) {
      if (line && measure(`${line} ${word}`, f) <= width) {
        line += ` ${word}`;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      // A word wider than the paper is broken between letters, a Tamil letter with its signs being one.
      for (const { segment } of new Intl.Segmenter('ta', { granularity: 'grapheme' }).segment(word)) {
        if (line && measure(line + segment, f) > width) {
          lines.push(line);
          line = '';
        }
        line += segment;
      }
    }
    return [...lines, line];
  }

  function pair(left: readonly string[], right: string, f: string, high: number): void {
    const lines: string[] = [];
    for (const phrase of left) {
      const last = lines[lines.length - 1];
      if (last !== undefined && measure(`${last}   ${phrase}`, f) <= dots) lines[lines.length - 1] = `${last}   ${phrase}`;
      else lines.push(...wrapped(phrase, dots, f));
    }
    const wide = measure(right, f);
    if (measure(lines[lines.length - 1] ?? '', f) + 12 + wide > dots) lines.push('');
    lines.forEach((line, i) => {
      if (line) put(line, 0, f, high);
      if (i === lines.length - 1) put(right, dots - wide, f, high);
      y += high;
    });
  }

  const across = dots / 8;
  const height = Math.ceil(y) + 8;
  const bits = new Uint8Array(across * height);
  for (let top = 0; top < height; top += PIECE) {
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, dots, PIECE);
    pen.fillStyle = '#000';
    pen.textBaseline = 'alphabetic';
    for (const m of marks) {
      if (m.y + m.high * 1.5 < top || m.y - m.high > top + PIECE) continue;
      pen.font = m.font;
      pen.fillText(m.text, m.x, m.y + m.high * 0.72 - top);
    }
    for (const at of rules) for (let x = 0; x < dots; x += 8) pen.fillRect(x, at - top, 4, 2);
    const rowsHere = Math.min(PIECE, height - top);
    const { data } = pen.getImageData(0, 0, dots, rowsHere);
    for (let p = 0; p < dots * rowsHere; p++) if (data[p * 4] < INK) bits[top * across + (p >> 3)] |= 0x80 >> (p & 7);
  }
  return bits;
}
