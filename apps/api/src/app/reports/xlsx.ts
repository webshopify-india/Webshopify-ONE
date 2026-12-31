import { crc32, deflateRawSync } from 'node:zlib';

/** An amount in paise, written as rupees with two decimals; a quantity in thousandths, with three. */
export type Cell = string | number | null | { paise: number } | { milli: number };
export interface SheetOfCells {
  /** At most 31 characters, none of : \ / ? * [ ] */
  name: string;
  /** Lines above the table: what it is, and what to know about it. */
  notes?: readonly string[];
  columns: ReadonlyArray<{ title: string; width: number }>;
  rows: ReadonlyArray<readonly Cell[]>;
}

const xml = (s: string) => s.replace(/[^\P{Cc}\t\n\r]|[\ufffe\uffff]/gu, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const column = (i: number): string => (i < 26 ? '' : column(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));
/** Paise to rupees by moving the point, so that no figure passes through a fraction a computer cannot hold. */
const point = (n: number, places: number) => `${n < 0 ? '-' : ''}${String(Math.abs(n)).padStart(places + 1, '0').replace(new RegExp(`(\\d{${places}})$`), '.$1')}`;

function cell(value: Cell, ref: string, style?: number): string {
  if (value === null) return '';
  if (typeof value === 'number') return `<c r="${ref}"><v>${value}</v></c>`;
  // Text is text, also where it begins with = or +: Excel works nothing out from it.
  if (typeof value === 'string') return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  return 'paise' in value ? `<c r="${ref}" s="2"><v>${point(value.paise, 2)}</v></c>` : `<c r="${ref}" s="3"><v>${point(value.milli, 3)}</v></c>`;
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006';

function sheet(s: SheetOfCells): string {
  const notes = s.notes ?? [], top = notes.length + 1;
  const row = (n: number, cells: string) => `<row r="${n}">${cells}</row>`;
  return `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${top}" topLeftCell="A${top + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${s.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`).join('')}</cols><sheetData>`
    + notes.map((n, i) => row(i + 1, cell(n, `A${i + 1}`))).join('')
    + row(top, s.columns.map((c, i) => cell(c.title, `${column(i)}${top}`, 1)).join(''))
    + s.rows.map((r, n) => row(top + 1 + n, r.map((v, i) => cell(v, `${column(i)}${top + 1 + n}`)).join(''))).join('')
    + '</sheetData></worksheet>';
}

/** A workbook for Excel: Office Open XML with nothing in it but text, numbers and four formats. */
export function xlsx(sheets: readonly SheetOfCells[]): Buffer {
  const files: Array<[string, string]> = [
    ['[Content_Types].xml', `${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${PKG}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="2"><numFmt numFmtId="164" formatCode="0.00"/><numFmt numFmtId="165" formatCode="0.000"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...sheets.map((s, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, sheet(s)]),
  ];

  const parts: Buffer[] = [], index: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const raw = Buffer.from(text, 'utf8'), packed = deflateRawSync(raw), path = Buffer.from(name, 'utf8');
    // The fields both records share: version, UTF-8 names, deflate, 1 January 1980, checksum, sizes, name length, no extra.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x0800, 2); common.writeUInt16LE(8, 4); common.writeUInt16LE(0, 6); common.writeUInt16LE(0x21, 8);
    common.writeUInt32LE(crc32(raw), 10); common.writeUInt32LE(packed.length, 14); common.writeUInt32LE(raw.length, 18); common.writeUInt16LE(path.length, 22);
    parts.push(Buffer.from([0x50, 0x4b, 3, 4]), common, path, packed);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(offset, 10);
    index.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), common, rest, path);
    offset += 30 + path.length + packed.length;
  }
  const directory = Buffer.concat(index), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}
