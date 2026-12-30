import { labelCode, readLabelCode } from './label-code';
import { DEFAULT_SCHEME, readScan } from './scheme';

describe('what the QR code of a label says', () => {
  it('is the item’s own code when the label says nothing else', () => {
    expect(labelCode({ item: '0400000000015' })).toBe('0400000000015');
    expect(labelCode({ item: 'SOAP-100' })).toBe('SOAP-100');
    // Such a text is no label to the reader: it is looked up as any barcode or SKU is.
    expect(readLabelCode('0400000000015')).toBeNull();
    expect(readLabelCode('SOAP-100')).toBeNull();
    expect(readLabelCode('W100')).toBeNull();
  });

  it('is the item and what else the label knows, each part with its letter', () => {
    expect(labelCode({ item: '0400000000015', quantity: 0.25, price: 45.5 })).toBe('W1*0400000000015*Q0.25*P45.50');
    expect(labelCode({ item: 'T1', quantity: 2 })).toBe('W1*T1*Q2');
    expect(labelCode({ item: 'T1', quantity: 1.005, price: 140.7, batch: 'Lot 42', expiry: '2027-01-31', packed: '2026-12-30' })).toBe('W1*T1*Q1.005*P140.70*BLot 42*E270131*D261230');
    expect(labelCode({ item: 'T1', batch: 'M1' })).toBe('W1*T1*BM1');
  });

  it('is read back as what was written', () => {
    for (const facts of [
      { item: '0400000000015', quantity: 0.25, price: 45.5 },
      { item: 'T1', quantity: 2 },
      { item: 'RICE/5-KG.A', quantity: 999999.999, price: 9999999.99 },
      { item: 'T1', quantity: 1.005, price: 140.7, batch: 'Lot 42', expiry: '2027-01-31', packed: '2026-12-30' },
      { item: 'T1', batch: 'அ1' },
      { item: 'T1', expiry: '2028-02-29' },
    ]) {
      expect(readLabelCode(labelCode(facts) as string), JSON.stringify(facts)).toEqual({ facts });
    }
    // In any order, and a part with a letter of a later format is passed over.
    expect(readLabelCode('W1*T1*P45.50*Z9*Q0.25')).toEqual({ facts: { item: 'T1', quantity: 0.25, price: 45.5 } });
    expect(readLabelCode('W1*T1')).toEqual({ facts: { item: 'T1' } });
  });

  it('is not written for what it cannot say', () => {
    for (const facts of [
      { item: '' },
      { item: 'A*B' },
      { item: 'with space' },
      { item: 'x'.repeat(41) },
      { item: 'T1', quantity: 0 },
      { item: 'T1', quantity: -1 },
      { item: 'T1', quantity: 0.2505 },
      { item: 'T1', quantity: 1_000_000 },
      { item: 'T1', quantity: Number.NaN },
      { item: 'T1', price: 0 },
      { item: 'T1', price: 45.505 },
      { item: 'T1', price: 10_000_000 },
      { item: 'T1', batch: '' },
      { item: 'T1', batch: 'A*1' },
      { item: 'T1', batch: ' M1' },
      { item: 'T1', batch: 'x'.repeat(41) },
      { item: 'T1', batch: 'two\nlines' },
      { item: 'T1', expiry: '2027-02-30' },
      { item: 'T1', expiry: '27-01-31' },
      { item: 'T1', expiry: '1999-12-31' },
      { item: 'T1', packed: 'today' },
    ]) {
      expect(labelCode(facts), JSON.stringify(facts)).toBeNull();
    }
  });

  it('is refused when it starts as a label and does not hold together', () => {
    for (const text of [
      'W1',
      'W1*',
      'W1**Q1',
      'W1*T 1*Q1',
      'W1*T1*',
      'W1*T1*B',
      'W1*T1*Z',
      'W1*T1*Q',
      'W1*T1*Q0',
      'W1*T1*Q-1',
      'W1*T1*Q1.2345',
      'W1*T1*Q1,5',
      'W1*T1*Q1e3',
      'W1*T1*Q1*Q2',
      'W1*T1*P45.5',
      'W1*T1*P45',
      'W1*T1*P0.00',
      'W1*T1*P12345678.00',
      'W1*T1*E270230',
      'W1*T1*E2701',
      'W1*T1*D26123A',
      'W1*T1*B' + 'x'.repeat(41),
    ]) {
      expect(readLabelCode(text), text).toEqual({ error: 'LABEL_NOT_READ' });
    }
  });

  it('is told from every other code by the one reading of a scan', () => {
    const scheme = { ...DEFAULT_SCHEME, weighedPrefix: '21' };
    expect(readScan(scheme, 'W1*0400000000015*Q0.25*P45.50')).toEqual({ kind: 'label', code: 'W1*0400000000015*Q0.25*P45.50', facts: { item: '0400000000015', quantity: 0.25, price: 45.5 } });
    // A scanner's line ending is dropped; a space inside a batch number is kept.
    expect(readScan(scheme, ' W1*T1*BLot 42\r\n')).toEqual({ kind: 'label', code: 'W1*T1*BLot 42', facts: { item: 'T1', batch: 'Lot 42' } });
    expect(readScan(scheme, 'W1*T1*Q1.2345')).toEqual({ kind: 'damaged', code: 'W1*T1*Q1.2345', reason: 'LABEL_NOT_READ' });
    // The same with no weighed barcodes set up: a label needs none.
    expect(readScan(DEFAULT_SCHEME, 'W1*T1*Q2')).toMatchObject({ kind: 'label', facts: { item: 'T1', quantity: 2 } });
    // Everything else is read as before.
    expect(readScan(scheme, '2100042002500')).toMatchObject({ kind: 'weighed', scaleCode: 42 });
    expect(readScan(scheme, 'W1-SOAP')).toEqual({ kind: 'plain', code: 'W1-SOAP' });
    expect(readScan(scheme, '8901030895470')).toEqual({ kind: 'plain', code: '8901030895470' });
  });
});
