import type { SiteDetails, SiteHours } from '@webshopify-one/contracts';

export interface FieldError {
  field: string;
  message: string;
}

const MOBILE = /^[6-9][0-9]{9}$/;
const PHONE = /^[0-9+][0-9 -]{4,18}[0-9]$/;
const CLOCK = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const SLUG = /^[a-z0-9](?:[a-z0-9]|-(?!-)){1,38}[a-z0-9]$/;

/** Addresses that would pass for the platform's own, or for the machinery of a domain. */
const RESERVED = new Set(
  'www api app admin administrator mail email smtp imap pop ftp ns ns1 ns2 dns mx cdn static assets status help support billing account accounts login signin sign-in signup sign-up auth security abuse postmaster hostmaster webmaster root test demo staging shop store one webshopify webshopify-one webshopify-india autodiscover autoconfig'.split(' '),
);

/** Words without control characters; line breaks only where several lines make sense. */
function words(value: unknown, max: number, lines = false): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return undefined;
  const plain = value
    .replace(/\r\n?/g, '\n')
    // Direction marks could make an address or a number read as another one.
    .replace(/(?!\n)[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const text = lines ? plain : plain.replace(/\s+/g, ' ');
  return text.length > max ? undefined : text || null;
}

export function parseSlug(value: unknown): { slug: string } | FieldError {
  const slug = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!SLUG.test(slug)) return { field: 'slug', message: 'Small Latin letters, digits and single hyphens, 3 to 40 in all' };
  if (RESERVED.has(slug) || slug.includes('webshopify')) return { field: 'slug', message: 'This address is kept for the platform' };
  return { slug };
}

export function parseDetails(body: unknown): { value: SiteDetails; errors: FieldError[] } {
  const b = (body ?? {}) as Record<string, unknown>;
  const errors: FieldError[] = [];
  const text = (field: string, max: number, lines = false): string | null => {
    const found = words(b[field], max, lines);
    if (found === undefined) errors.push({ field, message: `Up to ${max} characters` });
    return found ?? null;
  };
  const name = text('name', 80);
  if (!name && !errors.some((e) => e.field === 'name')) errors.push({ field: 'name', message: 'Required' });

  const phone = text('phone', 20);
  if (phone && !PHONE.test(phone)) errors.push({ field: 'phone', message: 'A phone number, in digits' });
  const sent = text('whatsapp', 20);
  const whatsapp = sent ? sent.replace(/[ -]/g, '').replace(/^(?:\+91|91(?=\d{10}$)|0)/, '') : null;
  if (whatsapp && !MOBILE.test(whatsapp)) errors.push({ field: 'whatsapp', message: 'A mobile number of ten digits' });

  const days = b['hours'];
  const hours: Array<SiteHours | null> = [];
  if (!Array.isArray(days) || days.length !== 7) errors.push({ field: 'hours', message: 'Seven days, Monday first' });
  else
    days.forEach((day: unknown, i) => {
      if (day === null) return void hours.push(null);
      const { open, close } = (day ?? {}) as Partial<SiteHours>;
      if (typeof open !== 'string' || typeof close !== 'string' || !CLOCK.test(open) || !CLOCK.test(close) || close <= open) errors.push({ field: `hours.${i}`, message: 'Opening before closing, both on the same day' });
      else hours.push({ open, close });
    });

  if (b['lang'] !== 'ta' && b['lang'] !== 'en') errors.push({ field: 'lang', message: 'ta or en' });
  if (typeof b['showPrices'] !== 'boolean') errors.push({ field: 'showPrices', message: 'true or false' });

  return {
    errors,
    value: {
      lang: b['lang'] === 'en' ? 'en' : 'ta',
      name: name ?? '',
      nameTa: text('nameTa', 80),
      about: text('about', 600, true),
      aboutTa: text('aboutTa', 600, true),
      address: text('address', 300, true),
      addressTa: text('addressTa', 300, true),
      phone,
      whatsapp,
      hours,
      hoursNote: text('hoursNote', 160),
      hoursNoteTa: text('hoursNoteTa', 160),
      showPrices: b['showPrices'] === true,
    },
  };
}

/** The slug a visitor's host names, when it is one label under the zone; null for every other host. */
export function slugOfHost(host: string | undefined, zone: string | null): string | null {
  if (!host || !zone) return null;
  const name = host.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  if (!name.endsWith(`.${zone}`)) return null;
  const slug = name.slice(0, -zone.length - 1);
  return SLUG.test(slug) ? slug : null;
}

/** The zone as set for this installation; the placeholder of the tile's file counts as none. */
export function zoneOf(setting: string | undefined): string | null {
  const zone = (setting ?? '').trim().toLowerCase();
  return /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(zone) && !zone.endsWith('.invalid') ? zone : null;
}

/** A first suggestion from the name in Latin letters; null when there is not enough of it. */
export function slugFrom(name: string): string | null {
  const made = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');
  const parsed = parseSlug(made);
  return 'slug' in parsed ? parsed.slug : null;
}
