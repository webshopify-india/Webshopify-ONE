import { gstinFits, isGstin, stateName, states, stateTaxName } from './states';

describe('States and GSTINs', () => {
  it('names the tax beside CGST: that of the State, or of a Union territory', () => {
    expect(['33', '07', '34', '01', '04', '26', '31', '35', '38'].map(stateTaxName)).toEqual(['SGST', 'SGST', 'SGST', 'SGST', 'UTGST', 'UTGST', 'UTGST', 'UTGST', 'UTGST']);
    expect(states()).toHaveLength(36);
    expect(states().every((s) => stateName(s.code) === s.name)).toBe(true);
  });
  it('knows a GSTIN by its form and State, and one whose last sign does not fit', () => {
    expect(['27AAPFU0939F1ZV', '99AAPFU0939F1ZV', '27AAPFU0939F1V', '27aapfu0939f1zv', ''].map(isGstin)).toEqual([true, false, false, false, false]);
    // As printed in public examples (RC-105); then two signs changed places, and one was mistyped.
    expect(['27AAPFU0939F1ZV', '29AAGCB7383J1Z4', '06AAGCH6000C1Z9', '27AAPFU0993F1ZV', '27AAPFU0938F1ZV'].map(gstinFits)).toEqual([true, true, true, false, false]);
  });
});
