import { describe, expect, it } from 'vitest';
import cases from './import.cases.json';
import { csvToObjects, normaliseHeader, parseCsv } from './csv';
import { isValidEan13, mapHeaders, normaliseTaxClass, parseImportRows } from './import';

const ctx = {
  unitCodes: new Set(['PCS', 'KG', 'G', 'L', 'ML', 'PKT']),
  taxClassCodes: new Set(['NIL', 'EXEMPT', 'GST5', 'GST18', 'GST40']),
  unitDecimals: new Map([
    ['PCS', 0],
    ['KG', 3],
    ['G', 0],
    ['L', 3],
    ['ML', 0],
    ['PKT', 0],
  ]),
};

describe('parseCsv', () => {
  it('handles quotes, commas inside quotes, CRLF, BOM and blank lines', () => {
    const text = '\uFEFFsku,name,name_ta\r\nR1,"Rice, Ponni","பொன்னி அரிசி"\r\n\r\nS1,"Say ""hi""",\n';
    expect(parseCsv(text)).toEqual([
      ['sku', 'name', 'name_ta'],
      ['R1', 'Rice, Ponni', 'பொன்னி அரிசி'],
      ['S1', 'Say "hi"', ''],
    ]);
  });

  it('normalises headers and builds objects', () => {
    expect(normaliseHeader(' Name (Tamil) ')).toBe('name_tamil');
    expect(normaliseHeader('Selling Price')).toBe('selling_price');
    expect(normaliseHeader('HSN/SAC')).toBe('hsn_sac');
    const { headers, rows } = csvToObjects('Name,Name (Tamil),Price\nRice,அரிசி,50');
    expect(headers).toEqual(['name', 'name_tamil', 'price']);
    expect(rows[0]).toEqual({ name: 'Rice', name_tamil: 'அரிசி', price: '50' });
    expect(mapHeaders(headers).mapping).toEqual({ name: 'name', name_tamil: 'name_ta', price: 'selling_price' });
  });
});

describe('parseImportRows', () => {
  it('accepts a well-formed bilingual row with defaults', () => {
    const { rows, errors } = parseImportRows([{ name: 'Ponni Rice', name_ta: 'பொன்னி அரிசி', unit: 'kg', tax: '5%', price: '₹ 62.50', mrp: '65', barcode: '8901030895470', loose: 'yes' }], ctx);
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({ row: 1, name: 'Ponni Rice', nameTa: 'பொன்னி அரிசி', unitCode: 'KG', taxClassCode: 'GST5', sellingPrice: 62.5, mrp: 65, barcode: '8901030895470', isLoose: true });
    expect(rows[0].sku).toBeUndefined();
  });

  it('reports every problem by row and field and keeps good rows', () => {
    const { rows, errors } = parseImportRows(
      [
        { sku: 'A1', name: '', unit: 'KG', tax_class: 'GST5', selling_price: '10' },
        { sku: 'A1', name: 'Dup sku', unit: 'BOX', tax_class: 'GST99', selling_price: 'ten', mrp: '5', hsn: '12345', barcode: '8901030895471', is_loose: 'maybe', reorder_level: '1.5' },
        { sku: 'OK1', name: 'Fine', unit: 'PCS', tax_class: 'nil', selling_price: '12', reorder_level: '3' },
        { name: 'Decimal pieces', unit: 'PCS', tax_class: 'GST18', selling_price: '12', reorder_level: '2.5' },
      ],
      ctx,
    );
    expect(rows.map((r) => r.sku)).toEqual(['OK1']);
    const byRow = (n: number) => errors.filter((e) => e.row === n).map((e) => e.field).sort();
    expect(byRow(1)).toEqual(['name']);
    expect(byRow(2)).toEqual(['barcode', 'hsn', 'is_loose', 'selling_price', 'sku', 'tax_class', 'unit']);
    expect(errors.find((e) => e.row === 2 && e.field === 'sku')?.message).toContain('row 1');
    expect(byRow(4)).toEqual(['reorder_level']);
  });

  it('reads "kept by batch" as yes or no, and leaves it unsaid when the file does not say', () => {
    const { rows, errors } = parseImportRows(
      [
        { name: 'Milk 500 ml', tax_class: 'NIL', selling_price: '30', track_batches: 'Yes' },
        { name: 'Biscuits', tax_class: 'GST18', selling_price: '10', track_batches: 'ஆம்' },
        { name: 'Broom', tax_class: 'GST5', selling_price: '90', track_batches: 'no' },
        { name: 'Rope', tax_class: 'GST5', selling_price: '40', track_batches: '' },
        { name: 'Soap', tax_class: 'GST18', selling_price: '30' },
        { name: 'Curd', tax_class: 'GST5', selling_price: '25', track_batches: 'sometimes' },
      ],
      ctx,
    );
    expect(rows.map((r) => [r.name, r.trackBatches])).toEqual([
      ['Milk 500 ml', true],
      ['Biscuits', true],
      ['Broom', false],
      ['Rope', undefined],
      ['Soap', undefined],
    ]);
    expect(errors).toEqual([{ row: 6, field: 'track_batches', message: 'yes or no' }]);
    expect(mapHeaders(['batches', 'batch_tracking']).mapping).toEqual({ batches: 'track_batches', batch_tracking: 'track_batches' });
    // A file may call the column by another name.
    expect(parseImportRows([{ name: 'Bread', tax_class: 'NIL', selling_price: '40', by_batch: 'y' }], ctx).rows[0].trackBatches).toBe(true);
  });

  it('flags a selling price above MRP and a repeated barcode', () => {
    const { errors } = parseImportRows(
      [
        { name: 'A', tax_class: 'GST5', selling_price: '70', mrp: '65', barcode: '12345678' },
        { name: 'B', tax_class: 'GST5', selling_price: '10', barcode: '12345678' },
      ],
      ctx,
    );
    expect(errors).toEqual([
      { row: 1, field: 'selling_price', message: 'Above MRP', code: 'ABOVE_MRP' },
      { row: 2, field: 'barcode', message: 'Repeated in the file (row 1)' },
    ]);
  });
});

describe('the cases the engine is held to as well (apps/engine/src/rows.rs)', () => {
  const known = {
    unitCodes: new Set(['PCS', 'KG', 'BAG']),
    taxClassCodes: new Set(['NIL', 'EXEMPT', 'GST5', 'GST18', 'GST0_25']),
    unitDecimals: new Map([['PCS', 0], ['KG', 3], ['BAG', 1]]),
  };
  const whole = (n: number | undefined, by: number) => (n === undefined ? undefined : Math.round(n * by));
  it.each(cases.map((c) => [JSON.stringify(c.rows), c] as const))('%s', (_, c) => {
    const { rows, errors } = parseImportRows(c.rows as unknown as Record<string, string>[], known);
    expect(errors).toEqual(c.faults);
    // Money in paise and quantities in thousandths, as the engine has them.
    expect(rows.map((r) => JSON.parse(JSON.stringify({ ...r, mrp: whole(r.mrp, 100), sellingPrice: whole(r.sellingPrice, 100), costPrice: whole(r.costPrice, 100), reorderLevel: whole(r.reorderLevel, 1000) })))).toEqual(c.read);
  });
});

describe('codes', () => {
  it('normalises tax class spellings', () => {
    expect(normaliseTaxClass('5')).toBe('GST5');
    expect(normaliseTaxClass('18%')).toBe('GST18');
    expect(normaliseTaxClass('gst 40')).toBe('GST40');
    expect(normaliseTaxClass('0.25%')).toBe('GST0_25');
    expect(normaliseTaxClass('Nil')).toBe('NIL');
    expect(normaliseTaxClass('exempt')).toBe('EXEMPT');
    expect(normaliseTaxClass('')).toBeUndefined();
  });

  it('checks EAN-13 digits', () => {
    expect(isValidEan13('8901030895470')).toBe(true);
    expect(isValidEan13('8901030895471')).toBe(false);
    expect(isValidEan13('890103089547')).toBe(false);
  });
});
