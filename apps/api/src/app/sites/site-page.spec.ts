import type { SiteDetails } from '@webshopify-one/contracts';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseDetails, parseSlug, slugFrom, slugOfHost, zoneOf } from './site-input';
import { PAGE_POLICY, clock, missingPage, robots, sitePage, sitemap, type PageItem } from './site-page';

const day = { open: '06:00', close: '22:00' };
const site: SiteDetails = {
  lang: 'ta', name: 'Murugan Stores', nameTa: 'முருகன் மளிகை', about: 'Rice and pulses.\nSince morning.', aboutTa: null, address: '12 Main Road\nMadurai 625001', addressTa: null,
  phone: '0452 234 5678', whatsapp: '9876543210', hours: [day, day, day, day, day, day, null], hoursNote: null, hoursNoteTa: null, showPrices: true,
};
const item: PageItem = { name: 'Ponni Rice', nameTa: 'பொன்னி அரிசி', group: 'Rice', groupTa: 'அரிசி', unit: 'Kilogram', unitTa: 'கிலோ', price: 62.5, mrp: 70, picture: null };
const page = (over: Partial<Parameters<typeof sitePage>[0]> = {}) => sitePage({ site, items: [item], orders: false, picture: null, lang: 'ta', origin: 'https://murugan.sites.test', listed: true, now: new Date('2027-01-01T20:00:00Z'), ...over });

describe('the page of a shop website (ADR-049)', () => {
  it('speaks the language asked for and falls back to the other where a text is missing', () => {
    const [ta, en] = [page(), page({ lang: 'en' })];
    expect(ta).toContain('<html lang="ta">');
    expect(ta).toContain('<h1>முருகன் மளிகை</h1>');
    expect(ta).toContain('Rice and pulses.');
    expect(ta).toContain('பொன்னி அரிசி');
    expect(ta).toContain('₹62.50 / கிலோ<small>MRP ₹70</small>');
    expect(en).toContain('<h1>Murugan Stores</h1>');
    expect(en).toContain('₹62.50 / Kilogram');
    expect(en).toContain('6:00 am – 10:00 pm');
  });

  it('gives each language its own address, title, canonical link and structured data (AC-SITES-003)', () => {
    const [ta, en] = [page(), page({ lang: 'en' })];
    const of = (html: string, r: RegExp) => r.exec(html)?.[1];
    expect(of(ta, /<title>(.*)<\/title>/)).toBe('முருகன் மளிகை – Madurai 625001');
    expect(of(en, /<title>(.*)<\/title>/)).toBe('Murugan Stores – Madurai 625001');
    expect(of(ta, /rel="canonical" href="([^"]+)"/)).toBe('https://murugan.sites.test/');
    expect(of(en, /rel="canonical" href="([^"]+)"/)).toBe('https://murugan.sites.test/en');
    const data = JSON.parse(of(en, /ld\+json">(.*)<\/script>/) as string) as Record<string, unknown>;
    expect(data).toMatchObject({ '@type': 'Store', name: 'Murugan Stores', telephone: '0452 234 5678', url: 'https://murugan.sites.test/en' });
    expect(data['openingHoursSpecification']).toHaveLength(6);
    expect(sitemap('https://murugan.sites.test', site).match(/<loc>[^<]+/g)).toEqual(['<loc>https://murugan.sites.test/', '<loc>https://murugan.sites.test/en']);
    expect(robots('https://a.test', true)).toContain('Sitemap: https://a.test/sitemap.xml');
  });

  it('lets nothing a shop writes become markup, in any field', () => {
    const evil = `"><script>alert(1)</script><img src=x onerror='y'>&</script>`;
    const bad = { ...site, name: evil, nameTa: evil, about: evil, aboutTa: evil, address: evil, addressTa: evil, phone: evil, hoursNote: evil, hoursNoteTa: evil };
    const html = page({ site: bad, items: [{ ...item, name: evil, nameTa: evil, group: evil, groupTa: evil, unit: evil, unitTa: evil }] });
    expect(html.replace(/<script type="application\/ld\+json">.*<\/script>/, '')).not.toMatch(/<img|<script|onerror='/);
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html.match(/<\/script/g)).toHaveLength(1);
    expect(JSON.parse(/ld\+json">(.*)<\/script>/.exec(html)?.[1] as string)).toMatchObject({ name: evil });
  });

  it('carries one style, the one its policy names, and asks for no file', () => {
    const html = page();
    const style = /<style>([\s\S]*)<\/style>/.exec(html)?.[1] as string;
    expect(PAGE_POLICY).toContain(`'sha256-${createHash('sha256').update(style).digest('base64')}'`);
    expect(PAGE_POLICY).not.toContain('unsafe');
    expect(html).not.toMatch(/\ssrc=|\sstyle="|@import|url\(/);
  });

  it('shows pictures from its own host, says what the shop’s shows, and nothing twice', () => {
    const photo = { small: '/p/a-s.webp', large: '/p/a-l.webp', width: 1280, height: 720 };
    const html = page({ picture: photo, items: [{ ...item, picture: '/p/b-s.webp' }, item] });
    expect(html).toContain('<img class="photo" src="/p/a-s.webp" srcset="/p/a-s.webp 640w, /p/a-l.webp 1280w"');
    expect(html).toContain('alt="முருகன் மளிகை" width="1280" height="720"');
    expect(html).toContain('<meta property="og:image" content="https://murugan.sites.test/p/a-l.webp">');
    expect(JSON.parse(/ld\+json">(.*)<\/script>/.exec(html)?.[1] as string)).toMatchObject({ image: 'https://murugan.sites.test/p/a-l.webp' });
    expect(html.match(/<li><img [^>]*alt="" width="72" height="72" loading="lazy"/g)).toHaveLength(1);
    expect(PAGE_POLICY).toContain("img-src 'self' data:;");
  });

  it('hides prices when told to, MRP that is not above the price always, and the list when it is empty', () => {
    expect(page({ site: { ...site, showPrices: false } })).not.toContain('₹');
    expect(page({ items: [{ ...item, mrp: 62.5 }] })).not.toContain('MRP');
    expect(page({ items: [] })).not.toContain('id="items"');
  });

  it('marks the day by the calendar of India, and a site that is not to be listed', () => {
    // 20:00 UTC on Friday is half past one on Saturday morning in India.
    expect(page({ lang: 'en' })).toContain('<tr class="now"><th scope="row">Saturday (Today)');
    expect(page()).not.toContain('noindex');
    expect(page({ listed: false })).toContain('noindex');
    expect(missingPage()).toContain('noindex');
  });

  it('says the time as people do', () => {
    expect(['00:30', '06:05', '12:00', '16:30', '21:00'].map((c) => clock(c, 'en'))).toEqual(['12:30 am', '6:05 am', '12:00 pm', '4:30 pm', '9:00 pm']);
    expect(['06:05', '12:00', '16:30', '21:00'].map((c) => clock(c, 'ta'))).toEqual(['காலை 6:05', 'பிற்பகல் 12:00', 'மாலை 4:30', 'இரவு 9:00']);
  });
});

describe('what an owner may write', () => {
  const body = { ...site, hours: [...site.hours] };
  const wrong = (over: Record<string, unknown>) => parseDetails({ ...body, ...over }).errors.map((e) => e.field);

  it('takes a right one as it is and cleans what was pasted', () => {
    expect(parseDetails(body)).toEqual({ errors: [], value: site });
    expect(parseDetails({ ...body, name: '  Murugan \u202e Stores\n ', whatsapp: '+91 98765-43210' }).value).toMatchObject({ name: 'Murugan Stores', whatsapp: '9876543210' });
    expect(parseDetails({ ...body, surprise: 1 }).value).not.toHaveProperty('surprise');
  });

  it('names each field that is wrong', () => {
    expect(wrong({ name: ' ' })).toEqual(['name']);
    expect(wrong({ about: 'x'.repeat(601) })).toEqual(['about']);
    expect(wrong({ phone: 'javascript:1' })).toEqual(['phone']);
    expect(wrong({ whatsapp: '12345' })).toEqual(['whatsapp']);
    expect(wrong({ hours: [day] })).toEqual(['hours']);
    expect(wrong({ hours: [day, { open: '22:00', close: '06:00' }, day, day, { open: '9', close: '10' }, day, null] })).toEqual(['hours.1', 'hours.4']);
    expect(wrong({ lang: 'hi', showPrices: 'yes' })).toEqual(['lang', 'showPrices']);
  });

  it('keeps the platform’s own addresses and odd ones out', () => {
    for (const s of ['murugan-stores', 'abc', 'a1b', 'x'.repeat(40)]) expect(parseSlug(s)).toEqual({ slug: s });
    expect(parseSlug(' Murugan ')).toEqual({ slug: 'murugan' });
    for (const s of ['ab', '-abc', 'abc-', 'a--b', 'xn--abc', 'a.b', 'முருகன்', 'x'.repeat(41), 'www', 'admin', 'my-webshopify', null]) expect(parseSlug(s)).toHaveProperty('message');
    expect(slugFrom('Sri Murugan & Co.')).toBe('sri-murugan-co');
    expect(slugFrom('முருகன்')).toBeNull();
  });

  it('finds the shop in a host under the zone and in no other', () => {
    expect(slugOfHost('Murugan.Sites.test:443', 'sites.test')).toBe('murugan');
    for (const h of ['sites.test', 'a.b.sites.test', 'murugan.sites.test.evil.in', 'muruganxsites.test', 'one.webshopify.in', undefined]) expect(slugOfHost(h, 'sites.test')).toBeNull();
    expect(slugOfHost('murugan.sites.test', null)).toBeNull();
    expect([zoneOf('Sites.Test'), zoneOf('sites.invalid'), zoneOf(''), zoneOf(undefined), zoneOf('a b.in')]).toEqual(['sites.test', null, null, null, null]);
  });
});
