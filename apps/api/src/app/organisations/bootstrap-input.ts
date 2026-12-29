/**
 * Input for creating an organisation at signup (F-ADMIN-001, F-ADMIN-002).
 * Hand-written validation for the first slice; a schema library can replace it
 * once the contracts library carries the shared types.
 */
export type GstScheme = 'regular' | 'composition' | 'unregistered';

export interface BootstrapOrganisationInput {
  legalName: string;
  tradeName: string;
  tradeNameTa?: string;
  gstin?: string;
  gstScheme: GstScheme;
  /** GST State code, two digits; 33 is Tamil Nadu. */
  stateCode: string;
  defaultLanguage: 'ta' | 'en';
  ownerName: string;
  /** Indian mobile number, ten digits, used for OTP sign-in later. */
  ownerPhone: string;
}

export type ParseResult =
  | { ok: true; value: BootstrapOrganisationInput }
  | { ok: false; errors: Array<{ field: string; message: string }> };

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const STATE_CODE = /^[0-9]{2}$/;
const PHONE = /^[6-9][0-9]{9}$/;

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : undefined;
}

export function parseBootstrapInput(body: unknown): ParseResult {
  const errors: Array<{ field: string; message: string }> = [];
  const b = (body ?? {}) as Record<string, unknown>;

  const legalName = text(b['legalName'], 160);
  if (!legalName) errors.push({ field: 'legalName', message: 'Required, up to 160 characters' });
  const tradeName = text(b['tradeName'], 120);
  if (!tradeName) errors.push({ field: 'tradeName', message: 'Required, up to 120 characters' });
  const tradeNameTa = b['tradeNameTa'] === undefined ? undefined : text(b['tradeNameTa'], 120);
  if (b['tradeNameTa'] !== undefined && !tradeNameTa) errors.push({ field: 'tradeNameTa', message: 'Up to 120 characters' });

  const gstScheme = (b['gstScheme'] ?? 'unregistered') as GstScheme;
  if (!['regular', 'composition', 'unregistered'].includes(gstScheme)) {
    errors.push({ field: 'gstScheme', message: 'One of regular, composition, unregistered' });
  }
  const gstinRaw = b['gstin'];
  const gstin = typeof gstinRaw === 'string' && gstinRaw.trim() ? gstinRaw.trim().toUpperCase() : undefined;
  if (gstin && !GSTIN.test(gstin)) errors.push({ field: 'gstin', message: 'Not a valid GSTIN' });
  if (gstScheme !== 'unregistered' && !gstin) errors.push({ field: 'gstin', message: 'Required for registered and composition businesses' });

  const stateCode = String(b['stateCode'] ?? '33');
  if (!STATE_CODE.test(stateCode)) errors.push({ field: 'stateCode', message: 'Two-digit GST State code' });
  if (gstin && stateCode !== gstin.slice(0, 2)) errors.push({ field: 'stateCode', message: 'Must match the first two digits of the GSTIN' });

  const defaultLanguage = (b['defaultLanguage'] ?? 'ta') as 'ta' | 'en';
  if (!['ta', 'en'].includes(defaultLanguage)) errors.push({ field: 'defaultLanguage', message: 'ta or en' });

  const ownerName = text(b['ownerName'], 120);
  if (!ownerName) errors.push({ field: 'ownerName', message: 'Required, up to 120 characters' });
  const ownerPhone = typeof b['ownerPhone'] === 'string' ? b['ownerPhone'].replace(/[\s-]/g, '') : '';
  if (!PHONE.test(ownerPhone)) errors.push({ field: 'ownerPhone', message: 'Ten-digit Indian mobile number' });

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      legalName: legalName as string,
      tradeName: tradeName as string,
      tradeNameTa,
      gstin,
      gstScheme,
      stateCode,
      defaultLanguage,
      ownerName: ownerName as string,
      ownerPhone,
    },
  };
}

/** Two or three Latin letters from the trade name for the invoice series prefix; 'MN' when none. */
export function invoicePrefixFrom(tradeName: string): string {
  const letters = tradeName.toUpperCase().replace(/[^A-Z]/g, '');
  return letters.length >= 2 ? letters.slice(0, 3) : 'MN';
}
