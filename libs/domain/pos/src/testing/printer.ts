/**
 * Reads what was sent to a printer the way a printer does, and refuses what it does not know. It stands in for a real
 * one in the tests; it proves the commands are well formed, not that any model on a counter obeys them.
 */
export interface Printed {
  lines: Array<{ text: string; bold: boolean; big: boolean }>;
  /** Rows of dots of all pictures, one under the other. */
  dots: Uint8Array;
  dotsAcross: number;
  drawer: number;
  cuts: number;
}

export function readPrinter(bytes: Uint8Array, columns: number): Printed {
  const out: Printed = { lines: [], dots: new Uint8Array(), dotsAcross: 0, drawer: 0, cuts: 0 };
  const picture: number[] = [];
  let [bold, big, text, i] = [false, false, '', 0];
  const next = () => {
    if (i >= bytes.length) throw new Error('the message ends in the middle of a command');
    return bytes[i++];
  };
  while (i < bytes.length) {
    const at = i;
    const b = next();
    if (b === 0x0a) {
      if (text.length > (big ? Math.floor(columns / 2) : columns)) throw new Error(`a line too long for the paper: ${text}`);
      out.lines.push({ text, bold, big });
      text = '';
    } else if (b >= 0x20 && b <= 0x7e) text += String.fromCharCode(b);
    else if (b === 0x1b || b === 0x1d) {
      const c = `${b === 0x1b ? 'ESC' : 'GS'} ${String.fromCharCode(next())}`;
      if (c === 'ESC @') [bold, big] = [false, false];
      else if (c === 'ESC E') bold = (next() & 1) === 1;
      else if (c === 'ESC d') next();
      else if (c === 'ESC p') [out.drawer] = [out.drawer + 1, next(), next(), next()];
      else if (c === 'GS !') big = next() === 0x11;
      else if (c === 'GS V') [out.cuts] = [out.cuts + 1, next(), next()];
      else if (c === 'GS v') {
        const [zero, mode, xl, xh, yl, yh] = [next(), next(), next(), next(), next(), next()];
        if (zero !== 0x30 || mode !== 0) throw new Error('not a picture command');
        const across = xl + 256 * xh;
        if (out.dotsAcross !== 0 && out.dotsAcross !== across * 8) throw new Error('pictures of different widths');
        out.dotsAcross = across * 8;
        for (let n = across * (yl + 256 * yh); n > 0; n--) picture.push(next());
      } else throw new Error(`an unknown command at ${at}: ${c}`);
    } else throw new Error(`an unknown byte at ${at}: ${b}`);
  }
  if (text) throw new Error('letters without an end of line');
  out.dots = Uint8Array.from(picture);
  return out;
}
