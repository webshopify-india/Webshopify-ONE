/**
 * Check digits as the GS1 General Specifications define them (Release 26.0,
 * section 7.9). Pure: the API, the admin and later the counter use the same.
 */

/** The standard GS1 check digit (7.9.1) for a number given without it: weights 3 and 1 from the right. */
export function gs1CheckDigit(withoutCheck: string): number {
  if (!/^\d+$/.test(withoutCheck)) throw new Error('digits only');
  let sum = 0;
  for (let i = withoutCheck.length - 1, weight = 3; i >= 0; i--, weight = weight === 3 ? 1 : 3) sum += Number(withoutCheck[i]) * weight;
  return (10 - (sum % 10)) % 10;
}

/** True for a number of 8, 12, 13 or 14 digits whose last digit is its check digit. */
export function hasGs1CheckDigit(code: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(code)) return false;
  return gs1CheckDigit(code.slice(0, -1)) === Number(code.slice(-1));
}

// Weighted products of the price and weight verifier (7.9.2, tables 7-10 to 7-13), by digit.
const TWO_MINUS = [0, 2, 4, 6, 8, 9, 1, 3, 5, 7];
const THREE = [0, 3, 6, 9, 2, 5, 8, 1, 4, 7];
const FIVE_PLUS = [0, 5, 1, 6, 2, 7, 3, 8, 4, 9];
const FIVE_MINUS = [0, 5, 9, 4, 8, 3, 7, 2, 6, 1];

/**
 * The verifier digit of a price or measure field of four digits (7.9.3) or
 * five digits (7.9.4). It guards the field itself, beside the check digit of
 * the whole number.
 */
export function verifierDigit(field: string): number {
  const d = field.split('').map(Number);
  if (/^\d{4}$/.test(field)) {
    const sum = TWO_MINUS[d[0]] + TWO_MINUS[d[1]] + THREE[d[2]] + FIVE_MINUS[d[3]];
    return (sum * 3) % 10;
  }
  if (/^\d{5}$/.test(field)) {
    const sum = FIVE_PLUS[d[0]] + TWO_MINUS[d[1]] + FIVE_MINUS[d[2]] + FIVE_PLUS[d[3]] + TWO_MINUS[d[4]];
    return FIVE_MINUS.indexOf((10 - (sum % 10)) % 10);
  }
  throw new Error('a price or measure field has four or five digits');
}
