/**
 * The rules of a branch that need no database (WSO-043, ADR-019; F-ADMIN-002):
 * what a branch may be called and where it is, the letters that start its bill
 * numbers, its FSSAI number, and who may act at which branch.
 */

export interface FieldError {
  field: string;
  message: string;
  /** Set where a screen says the reason in its reader's language. */
  code?: string;
}

export interface BranchAddress {
  line1?: string;
  line2?: string;
  city?: string;
  pincode?: string;
}

export interface BranchDetails {
  name: string;
  nameTa: string | null;
  address: BranchAddress;
  fssaiNumber: string | null;
}

export interface NewBranchInput extends BranchDetails {
  /** As the owner typed it, in capitals; absent when the product is to choose. */
  invoicePrefix?: string;
  /** Sent only by a caller that names a State; it has to be the shop's own. */
  stateCode?: string;
}

/** Two or three capital letters or digits (Offline-Sync-Architecture §5). */
export const PREFIX = /^[A-Z0-9]{2,3}$/;
/** An FSSAI licence or registration number has fourteen digits (AC-ADMIN-002). */
export const FSSAI = /^[0-9]{14}$/;
/** An Indian PIN code: six digits, the first not zero. */
export const PINCODE = /^[1-9][0-9]{5}$/;

type Body = Record<string, unknown>;
const present = (value: unknown): boolean => value !== undefined && value !== null && value !== '';
const text = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : undefined;
};

function parseAddress(raw: unknown, errors: FieldError[]): BranchAddress {
  if (!present(raw)) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push({ field: 'address', message: 'An address with line1, line2, city and pincode' });
    return {};
  }
  const a = raw as Body;
  const address: BranchAddress = {};
  for (const [key, max] of [['line1', 120], ['line2', 120], ['city', 80]] as const) {
    if (!present(a[key])) continue;
    const value = text(a[key], max);
    if (value === undefined) errors.push({ field: `address.${key}`, message: `Up to ${max} characters` });
    else address[key] = value;
  }
  if (present(a['pincode'])) {
    const pincode = typeof a['pincode'] === 'string' ? a['pincode'].trim() : '';
    if (!PINCODE.test(pincode)) errors.push({ field: 'address.pincode', message: 'Six digits', code: 'PINCODE_FORMAT' });
    else address.pincode = pincode;
  }
  return address;
}

function parseFssai(raw: unknown, errors: FieldError[]): string | null {
  if (!present(raw)) return null;
  const value = typeof raw === 'string' ? raw.replace(/\s+/g, '') : '';
  if (!FSSAI.test(value)) {
    errors.push({ field: 'fssaiNumber', message: 'Fourteen digits, as printed on the licence or registration', code: 'FSSAI_FORMAT' });
    return null;
  }
  return value;
}

/** A new branch as sent by the owner. The State is never taken from here: a branch is in the shop's State (ADR-019). */
export function parseNewBranch(body: unknown): { value: NewBranchInput; errors: FieldError[] } {
  const b = (body ?? {}) as Body;
  const errors: FieldError[] = [];
  const name = text(b['name'], 120);
  if (!name) errors.push({ field: 'name', message: 'Required, up to 120 characters' });
  const nameTa = present(b['nameTa']) ? text(b['nameTa'], 120) : null;
  if (nameTa === undefined) errors.push({ field: 'nameTa', message: 'Up to 120 characters' });
  let invoicePrefix: string | undefined;
  if (present(b['invoicePrefix'])) {
    invoicePrefix = typeof b['invoicePrefix'] === 'string' ? b['invoicePrefix'].trim().toUpperCase() : '';
    if (!PREFIX.test(invoicePrefix)) errors.push({ field: 'invoicePrefix', message: 'Two or three letters or digits, for example AN or AN2', code: 'PREFIX_FORMAT' });
  }
  const address = parseAddress(b['address'], errors);
  const fssaiNumber = parseFssai(b['fssaiNumber'], errors);
  const stateCode = present(b['stateCode']) ? String(b['stateCode']) : undefined;
  return { value: { name: name ?? '', nameTa: nameTa ?? null, invoicePrefix, address, fssaiNumber, stateCode }, errors };
}

/** What may be changed about a branch afterwards: how it is called, where it is, its FSSAI number. Not its prefix, not its State. */
export function parseBranchPatch(body: unknown): { value: Partial<BranchDetails>; errors: FieldError[] } {
  const b = (body ?? {}) as Body;
  const errors: FieldError[] = [];
  const value: Partial<BranchDetails> = {};
  for (const fixed of ['invoicePrefix', 'stateCode', 'placeOfSupply', 'code', 'status'] as const) {
    if (b[fixed] !== undefined) errors.push({ field: fixed, message: 'This cannot be changed here', code: 'FIXED' });
  }
  if (b['name'] !== undefined) {
    const name = text(b['name'], 120);
    if (!name) errors.push({ field: 'name', message: 'Required, up to 120 characters' });
    else value.name = name;
  }
  if (b['nameTa'] !== undefined) {
    const nameTa = present(b['nameTa']) ? text(b['nameTa'], 120) : null;
    if (nameTa === undefined) errors.push({ field: 'nameTa', message: 'Up to 120 characters' });
    else value.nameTa = nameTa;
  }
  if (b['address'] !== undefined) value.address = parseAddress(b['address'], errors);
  if (b['fssaiNumber'] !== undefined) value.fssaiNumber = parseFssai(b['fssaiNumber'], errors);
  if (errors.length === 0 && Object.keys(value).length === 0) errors.push({ field: 'name', message: 'Nothing to change' });
  return { value, errors };
}

/** Two prefixes that could be read as one in a bill number: the same, or one the beginning of the other. */
export function prefixesClash(a: string, b: string): boolean {
  return a.startsWith(b) || b.startsWith(a);
}

/**
 * A prefix for a new branch that no bill number of the shop can be confused with:
 * from the Latin letters and digits of its name where possible (ANNA NAGAR gives
 * ANN, then ANA, ANG ...), otherwise B02, B03 and so on. Null only when a shop has
 * used up every one of them.
 */
export function proposePrefix(name: string, taken: readonly string[]): string | null {
  const free = (candidate: string) => PREFIX.test(candidate) && !taken.some((t) => prefixesClash(candidate, t));
  const letters = name.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const candidates: string[] = [];
  if (letters.length >= 3) {
    candidates.push(letters.slice(0, 3));
    for (let i = 3; i < Math.min(letters.length, 12); i += 1) candidates.push(letters.slice(0, 2) + letters[i]);
    for (let i = 2; i < Math.min(letters.length, 8); i += 1) for (let j = i + 1; j < Math.min(letters.length, 9); j += 1) candidates.push(letters[0] + letters[i] + letters[j]);
  } else if (letters.length === 2) {
    candidates.push(letters);
  }
  for (let n = 2; n <= 99; n += 1) candidates.push(`B${String(n).padStart(2, '0')}`);
  if (letters.length >= 1) for (let n = 1; n <= 99; n += 1) candidates.push(`${letters[0]}${String(n).padStart(2, '0')}`);
  return candidates.find(free) ?? null;
}

// ---- who may act where ------------------------------------------------------------------------

/** The branches a caller may act at: all of the shop's, or a list. */
export type BranchScope = { all: true } | { all: false; ids: readonly string[] };

export const EVERYWHERE: BranchScope = { all: true };
export const NOWHERE: BranchScope = { all: false, ids: [] };

/** An owner works everywhere, whatever the list says; for anyone else an empty list means every branch (Multi-Tenant-Architecture §4). */
export function scopeOf(role: string, branchScope: readonly string[]): BranchScope {
  if (role === 'owner' || branchScope.length === 0) return EVERYWHERE;
  return { all: false, ids: [...branchScope] };
}

export function inScope(scope: BranchScope, branchId: string): boolean {
  return scope.all || scope.ids.includes(branchId);
}

/** What two limits allow together: a person unlocked on a counter works at that counter's branch, and only if they work there at all. */
export function narrow(a: BranchScope, b: BranchScope): BranchScope {
  if (a.all) return b;
  if (b.all) return a;
  return { all: false, ids: a.ids.filter((id) => b.ids.includes(id)) };
}

/**
 * May someone with `scope` give or change access that reads `wanted` (a
 * membership's list, where empty means every branch)? Nobody hands out more than
 * they hold: a person limited to branches gives a list, all of it their own.
 */
export function mayGrant(scope: BranchScope, wanted: readonly string[]): boolean {
  if (scope.all) return true;
  return wanted.length > 0 && wanted.every((id) => scope.ids.includes(id));
}
