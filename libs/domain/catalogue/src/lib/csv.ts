/**
 * Small, dependency-free CSV reader for catalogue imports: RFC 4180 quoting,
 * CRLF or LF, a leading BOM, and a header row. Used in the browser (preview)
 * and in tests; the API receives parsed rows.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  // Drop blank lines
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** First row as headers (trimmed, lower-cased, spaces to underscores); every other row as an object. */
export function csvToObjects(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const [headerRow, ...body] = parseCsv(text);
  const headers = (headerRow ?? []).map(normaliseHeader);
  const rows = body.map((cells) => Object.fromEntries(headers.map((h, i) => [h, (cells[i] ?? '').trim()])));
  return { headers, rows };
}

export function normaliseHeader(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/\s*\(.*?\)\s*/g, (m) => ` ${m.trim().slice(1, -1)} `)
    .replace(/[^a-z0-9\u0B80-\u0BFF]+/g, '_')
    .replace(/^_+|_+$/g, '');
}
