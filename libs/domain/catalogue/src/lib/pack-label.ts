/**
 * What the label of a pack made up in advance must say (WSO-044, ADR-023): the
 * Legal Metrology (Packaged Commodities) Rules, 2011, as read in the gazette
 * (`Docs/Research/Raw/A8-shop-barcodes-and-pack-labels.md`, section 5; RC-089
 * to RC-091 and RC-096 to RC-099). Pure: the admin draws the label with these
 * and the tests check them one by one. How it is drawn, the height of the
 * letters and the free space around the net quantity (rule 8), is in the style
 * sheet (`.ws-pack`) and is measured in the browser suite.
 *
 * Every word of a declaration is in capitals. Rule 7 sets a least height for
 * "any numeral and letter", and a small letter is lower than a capital of the
 * same print; in capitals the question of how a small letter is measured does
 * not arise. The only small letters left are the symbols of the units (g, kg,
 * ml, cm, m), which the International System writes that way and which the
 * label draws larger for the same reason.
 *
 * A pack of food needs more, under FSSAI's regulations. That is not here.
 */

/** The size of the side of the pack that faces the buyer, in the bands of rule 7's table I. */
export type DisplayArea = 'upTo50' | 'upTo100' | 'upTo500' | 'upTo2500' | 'above2500';

export const DISPLAY_AREAS: readonly DisplayArea[] = ['upTo50', 'upTo100', 'upTo500', 'upTo2500', 'above2500'];

/** Rule 7(2), table I: the least height of numerals and letters, in millimetres. */
export const LETTER_HEIGHT_MM: Record<DisplayArea, number> = { upTo50: 1, upTo100: 1.5, upTo500: 2.5, upTo2500: 4, above2500: 6 };

/** The units a net quantity is typed in: weight, volume, length, or a word for what is sold by number (rule 13(5)). */
export type NetUnit = 'g' | 'kg' | 'ml' | 'L' | 'cm' | 'm' | 'piece' | 'unit' | 'pair' | 'set';

export const NET_UNITS: readonly NetUnit[] = ['g', 'kg', 'ml', 'L', 'cm', 'm', 'piece', 'unit', 'pair', 'set'];

type Kind = 'weight' | 'volume' | 'length' | 'number';
const MEASURES: Record<NetUnit, { kind: Kind; small: number }> = {
  g: { kind: 'weight', small: 1 },
  kg: { kind: 'weight', small: 1000 },
  ml: { kind: 'volume', small: 1 },
  L: { kind: 'volume', small: 1000 },
  cm: { kind: 'length', small: 1 },
  m: { kind: 'length', small: 100 },
  piece: { kind: 'number', small: 1 },
  unit: { kind: 'number', small: 1 },
  pair: { kind: 'number', small: 1 },
  set: { kind: 'number', small: 1 },
};
/** The small unit, the large unit, and how many of the small make one of the large. */
const SCALES = { weight: ['g', 'kg', 1000], volume: ['ml', 'L', 1000], length: ['cm', 'm', 100] } as const;
const WORDS: Record<string, [string, string]> = { piece: ['PIECE', 'PIECES'], unit: ['UNIT', 'UNITS'], pair: ['PAIR', 'PAIRS'], set: ['SET', 'SETS'] };

/** What a net unit measures. */
export function netUnitKind(unit: NetUnit): Kind {
  return MEASURES[unit].kind;
}

/** The net unit a unit of the catalogue starts a label with: kilograms for what is sold by weight, pieces for what is sold by number. */
export function netUnitFor(unitCode: string): NetUnit {
  const known: Record<string, NetUnit> = { KG: 'kg', G: 'g', L: 'L', ML: 'ml', M: 'm', PCS: 'piece', DOZ: 'piece' };
  return known[unitCode.toUpperCase()] ?? 'unit';
}

/** What an item's unit in the catalogue is: a measure (and how many of the small unit it holds), or a pack in itself. */
const SOLD_BY: Record<string, { kind: Kind | 'pack'; small: number }> = {
  KG: { kind: 'weight', small: 1000 },
  G: { kind: 'weight', small: 1 },
  L: { kind: 'volume', small: 1000 },
  ML: { kind: 'volume', small: 1 },
  M: { kind: 'length', small: 100 },
  PCS: { kind: 'number', small: 1 },
  DOZ: { kind: 'number', small: 12 },
  PKT: { kind: 'pack', small: 1 },
  BOX: { kind: 'pack', small: 1 },
  BAG: { kind: 'pack', small: 1 },
};

/** Whether so much of an item can be sold: above nought, and no finer than the item's unit is sold in. */
export function canBeSold(quantity: number, decimals: number): boolean {
  if (!Number.isFinite(quantity) || !(quantity > 0)) return false;
  const steps = quantity * 10 ** decimals;
  return Math.abs(steps - Math.round(steps)) < 1e-6;
}

/**
 * How much of the item one pack is, in the unit the item is sold in: what the
 * counter takes when it scans the code on the pack. Null where that does not
 * follow from the label and has to be asked; a wrong guess here would be a
 * wrong bill and a wrong stock.
 *
 * - Sold by weight, volume or length: the pack's quantity, where both measure
 *   the same thing and the item is sold finely enough to say it. 100 g of an
 *   item sold by the kilogram is 0.1; 910 g of one sold by the litre is unknown.
 * - Sold by the piece, the pack said by weight, volume or length: the item is
 *   itself the pack, so one.
 * - Sold by the piece or the dozen, the pack said by number: that many. A pair
 *   or a set may be one of the item or several, so only a single one follows.
 * - Sold by the packet, the box or the bag: that is the pack, so one.
 */
export function packOfItem(quantity: number, unit: NetUnit, item: { unitCode: string; decimals: number }): number | null {
  const q = inSmall(quantity, unit);
  const sold = SOLD_BY[item.unitCode.toUpperCase()] as { kind: Kind | 'pack'; small: number } | undefined;
  if (q === null || !sold) return null;
  if (sold.kind === 'pack') return 1;
  if (sold.kind === 'number' && q.kind !== 'number') return sold.small === 1 ? 1 : null;
  if (sold.kind !== q.kind) return null;
  if ((unit === 'pair' || unit === 'set') && (q.small !== 1 || sold.small !== 1)) return null;
  const of = q.small / sold.small;
  return canBeSold(of, item.decimals) ? Math.round(of * 1e6) / 1e6 : null;
}

/** A number without the zeros a calculation leaves behind: 1.5, not 1.500; 0.09, not 0.090000001. */
function plain(value: number, decimals: number): string {
  return String(Math.round(value * 10 ** decimals) / 10 ** decimals);
}

/** The quantity in the small unit (grams, millilitres, centimetres) or by number; null for what is not a quantity. */
function inSmall(quantity: number, unit: NetUnit): { kind: Kind; small: number } | null {
  const measure = MEASURES[unit] as { kind: Kind; small: number } | undefined;
  if (!measure || !Number.isFinite(quantity) || !(quantity > 0)) return null;
  const small = Math.round(quantity * measure.small * 1000) / 1000;
  if (small <= 0 || (measure.kind === 'number' && !Number.isInteger(small))) return null;
  return { kind: measure.kind, small };
}

/** A net quantity as the label says it: the number, and the unit either as a symbol of the International System or as a word. */
export interface NetQuantity {
  amount: string;
  unit: string;
  /** True for g, kg, ml, L, cm and m, which stay as the International System writes them; false for a word, which is in capitals. */
  symbol: boolean;
}

/**
 * The net quantity as rule 13 wants it said: in grams, millilitres or
 * centimetres below one kilogram, litre or metre, and in kilograms, litres or
 * metres with decimals from there (sub-rules 2 and 3); for what is sold by
 * number, the number and a word for it (sub-rule 5 as substituted in 2021).
 * Null for a quantity that is not above nought, or a number that is not whole.
 */
export function netQuantity(quantity: number, unit: NetUnit): NetQuantity | null {
  const q = inSmall(quantity, unit);
  if (q === null) return null;
  if (q.kind === 'number') return { amount: String(q.small), unit: WORDS[unit][q.small === 1 ? 0 : 1], symbol: false };
  const [small, large, factor] = SCALES[q.kind];
  return q.small < factor ? { amount: plain(q.small, 3), unit: small, symbol: true } : { amount: plain(q.small / factor, 3), unit: large, symbol: true };
}

/** The net quantity in one piece of text, as tests and the QR code's reader want it. */
export function netQuantityText(quantity: number, unit: NetUnit): string | null {
  const net = netQuantity(quantity, unit);
  return net === null ? null : `${net.amount} ${net.unit}`;
}

export interface UnitSalePrice {
  /** Rupees, rounded to two decimals as rule 6(11) says. */
  price: number;
  /** What the price is for: a symbol (g, kg, ml, L, cm, m) or a word in capitals (PIECE, UNIT, PAIR, SET). */
  per: string;
  symbol: boolean;
}

/**
 * The unit sale price of rule 6(11): per gram where the net quantity is less
 * than one kilogram and per kilogram where it is more, likewise per millilitre
 * or litre and per centimetre or metre, and per number. Null where the rule
 * asks for none because the price of the pack is the unit sale price: a pack
 * of exactly one kilogram, litre, metre or piece.
 */
export function unitSalePrice(mrp: number, quantity: number, unit: NetUnit): UnitSalePrice | null {
  const q = inSmall(quantity, unit);
  if (q === null || !Number.isFinite(mrp) || !(mrp > 0)) return null;
  const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  if (q.kind === 'number') return q.small === 1 ? null : { price: round(mrp / q.small), per: WORDS[unit][0], symbol: false };
  const [small, large, factor] = SCALES[q.kind];
  if (q.small === factor || q.small === 1) return null;
  return q.small < factor ? { price: round(mrp / q.small), per: small, symbol: true } : { price: round(mrp / (q.small / factor)), per: large, symbol: true };
}

/**
 * Rule 9(4) asks for a declaration in English or in Hindi; another language may
 * stand beside it, not in its place. This label prints English: its capitals
 * are the letters whose height is measured, so Hindi alone is refused as Tamil
 * alone is, and either may stand beside the English.
 */
export function inEnglish(text: string): boolean {
  return /[A-Za-z]/.test(text);
}

/** The packer and the contact for complaints: what a shop says once and prints on every pack (rules 6(1)(a), 6(2), 10). */
export interface PackDeclarations {
  packerName: string;
  /** The complete address of rule 10: street and number, city, State and PIN code. */
  packerAddress: string;
  careName: string;
  /** Empty when complaints go to the packer's address. */
  careAddress: string;
  carePhone: string;
  careEmail: string;
}

const tidy = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null;
  const t = value.trim().replace(/\s+/g, ' ');
  return t.length > 0 && t.length <= max ? t : null;
};
/** A PIN code: six digits, the first not nought, written 625001 or 625 001. */
const hasPin = (address: string) => /(^|\D)[1-9]\d{2} ?\d{3}(\D|$)/.test(address);
/** A telephone number a buyer anywhere can call: ten digits at least, so with its STD code, in whatever way it is spaced. */
const isPhone = (text: string) => {
  const digits = text.replace(/\D/g, '').length;
  return /^\+?[0-9(][0-9 ()-]*$/.test(text) && digits >= 10 && digits <= 15;
};

/**
 * Check the shop's declarations as sent: every part there and in English, an
 * address with its PIN code, a telephone number and an e-mail address that
 * look like one. The settings refuse what has an error here.
 */
export function parsePackDeclarations(value: unknown): { value: PackDeclarations; errors: Array<{ field: keyof PackDeclarations; code: string }> } {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const errors: Array<{ field: keyof PackDeclarations; code: string }> = [];
  const need = (field: keyof PackDeclarations, max: number, words: boolean): string => {
    const t = tidy(v[field], max);
    if (t === null) errors.push({ field, code: 'REQUIRED' });
    else if (words && !inEnglish(t)) errors.push({ field, code: 'ENGLISH_NEEDED' });
    return t ?? '';
  };
  const packerName = need('packerName', 120, true);
  const packerAddress = need('packerAddress', 240, true);
  if (packerAddress && inEnglish(packerAddress) && !hasPin(packerAddress)) errors.push({ field: 'packerAddress', code: 'PIN_NEEDED' });
  const careName = need('careName', 120, true);
  const raw = v['careAddress'];
  let careAddress = '';
  if (raw !== undefined && raw !== null && raw !== '') {
    const t = tidy(raw, 240);
    if (t === null) errors.push({ field: 'careAddress', code: 'REQUIRED' });
    else if (!inEnglish(t)) errors.push({ field: 'careAddress', code: 'ENGLISH_NEEDED' });
    else if (!hasPin(t)) errors.push({ field: 'careAddress', code: 'PIN_NEEDED' });
    careAddress = t ?? '';
  }
  const carePhone = need('carePhone', 20, false);
  if (carePhone && !isPhone(carePhone)) errors.push({ field: 'carePhone', code: 'PHONE_FORMAT' });
  const careEmail = need('careEmail', 120, false);
  if (careEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(careEmail)) errors.push({ field: 'careEmail', code: 'EMAIL_FORMAT' });
  return { value: { packerName, packerAddress, careName, careAddress, carePhone, careEmail }, errors };
}

export interface PackLabel {
  /** The common or generic name of what is in the pack (rule 6(1)(b)). */
  name: string;
  quantity: number;
  unit: NetUnit;
  /** The maximum retail price of the pack, inclusive of all taxes (rule 6(1)(e)). */
  mrp: number;
  /** The month and year of manufacture, as YYYY-MM (rule 6(1)(d)). */
  made: string;
  /** Best before, as YYYY-MM-DD, for what can become unfit to use (rule 6(1)(da)); empty otherwise. */
  bestBefore: string;
  /** The maker's name and complete address, where the maker is not the packer (rule 6(1)(a)); empty otherwise. */
  madeBy: string;
  declarations: PackDeclarations | null;
}

export type PackLabelProblem =
  | 'NAME_NEEDED'
  | 'NAME_NOT_ENGLISH'
  | 'QUANTITY_NEEDED'
  | 'NUMBER_NOT_WHOLE'
  | 'MRP_NEEDED'
  | 'MADE_NEEDED'
  | 'MADE_IN_FUTURE'
  | 'BEST_BEFORE_PAST'
  | 'MADE_BY_NOT_ENGLISH'
  | 'DECLARATIONS_NEEDED';

/** What is missing or cannot be true on a pack label; a label with any of these is not printed (AC-INV-009). `today` is YYYY-MM-DD. */
export function packLabelProblems(label: PackLabel, today: string): PackLabelProblem[] {
  const problems: PackLabelProblem[] = [];
  const name = label.name.trim();
  if (name.length === 0) problems.push('NAME_NEEDED');
  else if (!inEnglish(name)) problems.push('NAME_NOT_ENGLISH');
  if (!Number.isFinite(label.quantity) || !(label.quantity > 0)) problems.push('QUANTITY_NEEDED');
  else if (netQuantity(label.quantity, label.unit) === null) problems.push(netUnitKind(label.unit) === 'number' ? 'NUMBER_NOT_WHOLE' : 'QUANTITY_NEEDED');
  // A price finer than a paisa would be printed as another price than the one typed.
  if (!canBeSold(label.mrp, 2)) problems.push('MRP_NEEDED');
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(label.made)) problems.push('MADE_NEEDED');
  else if (label.made > today.slice(0, 7)) problems.push('MADE_IN_FUTURE');
  if (label.bestBefore !== '' && (!/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(label.bestBefore) || label.bestBefore < today)) problems.push('BEST_BEFORE_PAST');
  if (label.madeBy.trim() !== '' && !inEnglish(label.madeBy)) problems.push('MADE_BY_NOT_ENGLISH');
  if (label.declarations === null || parsePackDeclarations(label.declarations).errors.length > 0) problems.push('DECLARATIONS_NEEDED');
  return problems;
}

/** The words of a pack label, declaration by declaration, as they are printed. */
export interface PackLabelText {
  name: string;
  /** "NET QUANTITY:" and what follows it. */
  net: NetQuantity;
  mrp: string;
  /** "UNIT SALE PRICE: ₹0.80 PER" and the unit it is for; null where the rule asks for none. */
  unitPrice: { text: string; per: string; symbol: boolean } | null;
  made: string;
  bestBefore: string | null;
  madeBy: string | null;
  packedBy: string;
  care: string;
}

/** The declarations in English, in capitals, in the order a buyer reads them. Null while the label has a problem. */
export function packLabelText(label: PackLabel, today: string): PackLabelText | null {
  if (packLabelProblems(label, today).length > 0) return null;
  const net = netQuantity(label.quantity, label.unit);
  const d = label.declarations;
  if (net === null || d === null) return null;
  const caps = (text: string) => text.trim().replace(/\s+/g, ' ').toUpperCase();
  const rupees = (n: number) => `₹${n.toFixed(2)}`;
  const usp = unitSalePrice(label.mrp, label.quantity, label.unit);
  return {
    name: caps(label.name),
    net,
    mrp: `MRP ${rupees(label.mrp)} (INCLUSIVE OF ALL TAXES)`,
    unitPrice: usp === null ? null : { text: `UNIT SALE PRICE: ${rupees(usp.price)} PER`, per: usp.per, symbol: usp.symbol },
    made: `MFD.: ${label.made.slice(5, 7)}/${label.made.slice(0, 4)}`,
    bestBefore: label.bestBefore === '' ? null : `BEST BEFORE: ${label.bestBefore.slice(8, 10)}/${label.bestBefore.slice(5, 7)}/${label.bestBefore.slice(0, 4)}`,
    madeBy: label.madeBy.trim() === '' ? null : `MANUFACTURED BY: ${caps(label.madeBy)}`,
    packedBy: `PACKED BY: ${caps(d.packerName)}, ${caps(d.packerAddress)}`,
    care: `CONSUMER CARE: ${caps(d.careName)}, ${d.careAddress === '' ? 'AT THE ADDRESS ABOVE' : caps(d.careAddress)}, PHONE: ${caps(d.carePhone)}, E-MAIL: ${caps(d.careEmail)}`,
  };
}
