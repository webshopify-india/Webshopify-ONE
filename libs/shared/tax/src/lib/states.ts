/**
 * The States and Union Territories by their GST code, as the master codes of the e-invoice portal name them
 * (einvoice1.gst.gov.in/Others/MasterCodes, read 2026-12-31; RC-101). 25 was merged into 26, whose name is the one the
 * e-way bill portal gives.
 */
const STATES: Readonly<Record<string, string>> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar',
  '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha',
  '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala',
  '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
};

/** The name of a State as a bill writes it; null for a code that is none. */
export const stateName = (code: string): string | null => STATES[code] ?? null;

/** Every State there is, by code. */
export const states = (): ReadonlyArray<{ code: string; name: string }> => Object.entries(STATES).map(([code, name]) => ({ code, name })).sort((a, b) => (a.name < b.name ? -1 : 1));

/** Union territories by the CGST Act, section 2(114): the tax beside CGST is there the Union territory's. Delhi, Puducherry, and Jammu and Kashmir are not among them. */
const UNION_TERRITORIES = new Set(['04', '26', '31', '35', '38']);
export const stateTaxName = (code: string): 'SGST' | 'UTGST' => (UNION_TERRITORIES.has(code) ? 'UTGST' : 'SGST');

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** Has it the form of a GSTIN, of a State there is? The form is what the law's forms use; whether it belongs to anybody only the GST portal knows. */
export const isGstin = (text: string): boolean => /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(text) && stateName(text.slice(0, 2)) !== null;

/**
 * Does the last sign of a GSTIN fit the others, as widely used programs work it out? No official text of the rule was
 * found (RC-105), so that a number that does not fit is asked again and not refused.
 */
export function gstinFits(gstin: string): boolean {
  const sum = [...gstin.slice(0, 14)].reduce((n, c, i) => {
    const p = DIGITS.indexOf(c) * (i % 2 === 0 ? 1 : 2);
    return n + Math.floor(p / 36) + (p % 36);
  }, 0);
  return DIGITS[(36 - (sum % 36)) % 36] === gstin[14];
}
