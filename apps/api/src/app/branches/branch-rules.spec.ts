import { describe, expect, it } from 'vitest';
import { EVERYWHERE, NOWHERE, inScope, mayGrant, narrow, parseBranchPatch, parseNewBranch, prefixesClash, proposePrefix, scopeOf } from './branch-rules';

describe('a new branch as the owner sends it', () => {
  it('needs a name; everything else may be left out', () => {
    expect(parseNewBranch({ name: '  Anna Nagar  ' })).toEqual({ value: { name: 'Anna Nagar', nameTa: null, invoicePrefix: undefined, address: {}, fssaiNumber: null, stateCode: undefined }, errors: [] });
    expect(parseNewBranch({}).errors.map((e) => e.field)).toEqual(['name']);
    expect(parseNewBranch({ name: 'x'.repeat(121) }).errors.map((e) => e.field)).toEqual(['name']);
    expect(parseNewBranch({ name: 'Anna Nagar', nameTa: 'அண்ணா நகர்' }).value.nameTa).toBe('அண்ணா நகர்');
    expect(parseNewBranch({ name: 'Anna Nagar', nameTa: '' }).value.nameTa).toBeNull();
    expect(parseNewBranch({ name: 'Anna Nagar', nameTa: 'x'.repeat(121) }).errors.map((e) => e.field)).toEqual(['nameTa']);
  });

  it('takes an FSSAI number of fourteen digits and refuses thirteen or fifteen (AC-ADMIN-002)', () => {
    expect(parseNewBranch({ name: 'A', fssaiNumber: '12345678901234' }).value.fssaiNumber).toBe('12345678901234');
    // As people copy it from the licence, in groups.
    expect(parseNewBranch({ name: 'A', fssaiNumber: '1234 5678 9012 34' }).value.fssaiNumber).toBe('12345678901234');
    for (const wrong of ['1234567890123', '123456789012345', '1234567890123A', 12345678901234]) {
      expect(parseNewBranch({ name: 'A', fssaiNumber: wrong }).errors).toEqual([{ field: 'fssaiNumber', message: 'Fourteen digits, as printed on the licence or registration', code: 'FSSAI_FORMAT' }]);
    }
    expect(parseNewBranch({ name: 'A', fssaiNumber: '' }).value.fssaiNumber).toBeNull();
    expect(parseNewBranch({ name: 'A', fssaiNumber: null }).value.fssaiNumber).toBeNull();
  });

  it('takes a bill prefix of two or three letters or digits, in capitals', () => {
    expect(parseNewBranch({ name: 'A', invoicePrefix: ' an2 ' }).value.invoicePrefix).toBe('AN2');
    for (const wrong of ['A', 'ABCD', 'A-B', 'அண', 12]) {
      expect(parseNewBranch({ name: 'A', invoicePrefix: wrong }).errors.map((e) => [e.field, e.code])).toEqual([['invoicePrefix', 'PREFIX_FORMAT']]);
    }
    expect(parseNewBranch({ name: 'A', invoicePrefix: '' }).value.invoicePrefix).toBeUndefined();
  });

  it('takes an address in parts and a PIN code of six digits', () => {
    expect(parseNewBranch({ name: 'A', address: { line1: ' 12 Main Road ', line2: '', city: 'Madurai', pincode: '625001' } }).value.address).toEqual({ line1: '12 Main Road', city: 'Madurai', pincode: '625001' });
    expect(parseNewBranch({ name: 'A', address: { pincode: '062500' } }).errors.map((e) => [e.field, e.code])).toEqual([['address.pincode', 'PINCODE_FORMAT']]);
    expect(parseNewBranch({ name: 'A', address: { pincode: '62500' } }).errors.map((e) => e.field)).toEqual(['address.pincode']);
    expect(parseNewBranch({ name: 'A', address: { line1: 'x'.repeat(121), city: 'y'.repeat(81) } }).errors.map((e) => e.field)).toEqual(['address.line1', 'address.city']);
    expect(parseNewBranch({ name: 'A', address: 'Madurai' }).errors.map((e) => e.field)).toEqual(['address']);
    expect(parseNewBranch({ name: 'A', address: [] }).errors.map((e) => e.field)).toEqual(['address']);
  });

  it('hands on a State only for the service to compare with the shop\'s', () => {
    expect(parseNewBranch({ name: 'A', stateCode: 29 }).value.stateCode).toBe('29');
    expect(parseNewBranch({ name: 'A' }).value.stateCode).toBeUndefined();
  });
});

describe('changing a branch afterwards', () => {
  it('changes the name, the address and the FSSAI number, each on its own', () => {
    expect(parseBranchPatch({ name: 'Anna Nagar West' })).toEqual({ value: { name: 'Anna Nagar West' }, errors: [] });
    expect(parseBranchPatch({ nameTa: '' })).toEqual({ value: { nameTa: null }, errors: [] });
    expect(parseBranchPatch({ fssaiNumber: '' })).toEqual({ value: { fssaiNumber: null }, errors: [] });
    expect(parseBranchPatch({ fssaiNumber: '123' }).errors.map((e) => e.code)).toEqual(['FSSAI_FORMAT']);
    expect(parseBranchPatch({ address: { city: 'Madurai' } }).value).toEqual({ address: { city: 'Madurai' } });
    expect(parseBranchPatch({ name: '' }).errors.map((e) => e.field)).toEqual(['name']);
  });

  it('never changes the prefix, the State, the code or the status, and says so', () => {
    expect(parseBranchPatch({ invoicePrefix: 'XY', stateCode: '29', placeOfSupply: '29', code: 'X', status: 'closed' }).errors.map((e) => [e.field, e.code])).toEqual([
      ['invoicePrefix', 'FIXED'],
      ['stateCode', 'FIXED'],
      ['placeOfSupply', 'FIXED'],
      ['code', 'FIXED'],
      ['status', 'FIXED'],
    ]);
    expect(parseBranchPatch({}).errors).toEqual([{ field: 'name', message: 'Nothing to change' }]);
  });
});

describe('the letters that start a branch\'s bill numbers', () => {
  it('clash when they are the same or one begins with the other', () => {
    expect(prefixesClash('MUR', 'MUR')).toBe(true);
    // "MU" with counter "R1" and "MUR" with counter "1" would both write MUR1.
    expect(prefixesClash('MU', 'MUR')).toBe(true);
    expect(prefixesClash('MUR', 'MU')).toBe(true);
    expect(prefixesClash('MUR', 'MUA')).toBe(false);
    expect(prefixesClash('AN', 'MU')).toBe(false);
  });

  it('are proposed from the name, stepping aside for the ones in use', () => {
    expect(proposePrefix('Anna Nagar', ['MUR'])).toBe('ANN');
    expect(proposePrefix('Anna Nagar', ['MUR', 'ANN'])).toBe('ANA');
    expect(proposePrefix('Anna Nagar', ['MUR', 'ANN', 'ANA'])).toBe('ANG');
    // A two-letter prefix in use rules out every longer one that begins with it.
    expect(proposePrefix('Anna Nagar', ['AN'])).toBe('AAN');
    expect(proposePrefix('KK Nagar 2', [])).toBe('KKN');
    expect(proposePrefix('T2', [])).toBe('T2');
    expect(proposePrefix('T2', ['T2'])).toBe('B02');
  });

  it('are numbered when the name has no Latin letters', () => {
    expect(proposePrefix('அண்ணா நகர்', ['MN'])).toBe('B02');
    expect(proposePrefix('அண்ணா நகர்', ['MN', 'B02'])).toBe('B03');
    expect(proposePrefix('', [])).toBe('B02');
    // A shop whose first branch took "B": numbered ones would begin with it, so the name's letter is used.
    expect(proposePrefix('Q', ['B0', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B9'])).toBe('Q01');
  });

  it('never propose one that clashes, and say so when nothing is left', () => {
    const taken: string[] = [];
    for (let i = 0; i < 40; i += 1) {
      const next = proposePrefix('Sri Murugan Stores', taken) as string;
      expect(next).toMatch(/^[A-Z0-9]{2,3}$/);
      expect(taken.some((t) => prefixesClash(t, next))).toBe(false);
      taken.push(next);
    }
    const everything = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('').flatMap((a) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('').map((b) => a + b));
    expect(proposePrefix('Anna Nagar', everything)).toBeNull();
  });
});

describe('who may act at which branch', () => {
  const a = '00000000-0000-7000-8000-00000000000a';
  const b = '00000000-0000-7000-8000-00000000000b';
  const c = '00000000-0000-7000-8000-00000000000c';

  it('an owner works everywhere, whatever the list says; for others an empty list means every branch', () => {
    expect(scopeOf('owner', [a])).toEqual(EVERYWHERE);
    expect(scopeOf('manager', [])).toEqual(EVERYWHERE);
    expect(scopeOf('manager', [a])).toEqual({ all: false, ids: [a] });
    expect(inScope(scopeOf('manager', [a]), a)).toBe(true);
    expect(inScope(scopeOf('manager', [a]), b)).toBe(false);
    expect(inScope(EVERYWHERE, b)).toBe(true);
    expect(inScope(NOWHERE, a)).toBe(false);
  });

  it('two limits together allow what both allow', () => {
    expect(narrow(EVERYWHERE, { all: false, ids: [a] })).toEqual({ all: false, ids: [a] });
    expect(narrow({ all: false, ids: [a] }, EVERYWHERE)).toEqual({ all: false, ids: [a] });
    expect(narrow({ all: false, ids: [a, b] }, { all: false, ids: [b, c] })).toEqual({ all: false, ids: [b] });
    expect(narrow({ all: false, ids: [a] }, { all: false, ids: [b] })).toEqual(NOWHERE);
    expect(narrow(EVERYWHERE, EVERYWHERE)).toEqual(EVERYWHERE);
  });

  it('nobody hands out more than they hold', () => {
    expect(mayGrant(EVERYWHERE, [])).toBe(true);
    expect(mayGrant(EVERYWHERE, [a, b])).toBe(true);
    const limited = scopeOf('manager', [a, b]);
    expect(mayGrant(limited, [a])).toBe(true);
    expect(mayGrant(limited, [a, b])).toBe(true);
    // An empty list would mean every branch.
    expect(mayGrant(limited, [])).toBe(false);
    expect(mayGrant(limited, [a, c])).toBe(false);
    expect(mayGrant(NOWHERE, [a])).toBe(false);
  });
});
