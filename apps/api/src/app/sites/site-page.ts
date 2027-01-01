import { SITE_ORDER_LINES_MAX, type SiteDetails, type SiteGoods, type SiteItemPage, type SitePriceProblem, type SitePriced } from '@webshopify-one/contracts';
import type { BillLineInput, BillTotals } from '@webshopify-one/pos/bill';
import { createHash } from 'node:crypto';

/**
 * The page of a shop's website (ADR-049): one document of plain HTML, no script, no file to fetch besides it, so that
 * it is read at once on a slow phone and nothing a shop writes can run. Everything that comes from a shop goes through
 * `esc` or `json`.
 */
export type SiteLang = 'ta' | 'en';

export interface PageItem {
  name: string;
  nameTa: string | null;
  group: string | null;
  groupTa: string | null;
  unit: string;
  unitTa: string | null;
  price: number;
  mrp: number | null;
  /** The address of its picture, or the picture itself in the preview. */
  picture: string | null;
}

export interface PageInput {
  site: SiteDetails;
  items: PageItem[];
  /** The shop takes orders on its website now. */
  orders: boolean;
  picture: { small: string; large: string | null; width: number; height: number } | null;
  lang: SiteLang;
  /** https://murugan.example.in, without a slash at the end; null in the owner's preview. */
  origin: string | null;
  /** Search engines may list it. */
  listed: boolean;
  now: Date;
}

const WORDS = {
  ta: {
    days: ['திங்கள்', 'செவ்வாய்', 'புதன்', 'வியாழன்', 'வெள்ளி', 'சனி', 'ஞாயிறு'],
    hours: 'திறக்கும் நேரம்', closed: 'விடுமுறை', today: 'இன்று', where: 'முகவரி', call: 'அழைக்க', whatsapp: 'WhatsApp-இல் கேளுங்கள்', hello: 'வணக்கம், உங்கள் இணையதளத்தைப் பார்த்தேன்.',
    order: 'ஆர்டர் செய்ய', ask: 'வணக்கம், இந்தப் பொருளைப் பற்றிக் கேட்க விரும்புகிறேன்:', items: 'பொருட்கள்', other: 'மற்றவை', taxes: 'விலைகளில் எல்லா வரிகளும் அடங்கும்.', mrp: 'MRP', skip: 'பொருட்களுக்குச் செல்ல', toOther: 'English', contact: 'தொடர்பு',
    report: 'இந்த இணையதளத்தைப் பற்றிப் புகார்',
    missing: 'இந்த முகவரியில் இணையதளம் இல்லை', missingText: 'முகவரியைச் சரிபார்க்கவும்.',
  },
  en: {
    days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
    hours: 'Opening hours', closed: 'Closed', today: 'Today', where: 'Address', call: 'Call', whatsapp: 'Ask on WhatsApp', hello: 'Hello, I saw your website.',
    order: 'Order', ask: 'Hello, I would like to ask about this item:', items: 'Items', other: 'Other', taxes: 'Prices include all taxes.', mrp: 'MRP', skip: 'Skip to the items', toOther: 'தமிழ்', contact: 'Contact',
    report: 'Report this website',
    missing: 'There is no website at this address', missingText: 'Please check the address.',
  },
} as const;
const DAY_NAMES = WORDS.en.days;

const STYLE = `
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font:17px/1.6 system-ui,"Noto Sans Tamil","Nirmala UI",sans-serif;color:#16211f;background:#fff;overflow-wrap:anywhere}
a{color:#0b5f58}a:focus-visible{outline:3px solid #0b5f58;outline-offset:3px}
.in{max-width:960px;margin:0 auto;padding:0 20px}
.skip{position:absolute;left:-9999px}.skip:focus{left:8px;top:8px;background:#fff;padding:8px 12px;z-index:1}
.top{text-align:right;padding-top:12px}.top a{display:inline-block;padding:10px 4px;min-height:44px}
header{background:#eef6f4;padding-bottom:36px}
h1{font-size:clamp(30px,7vw,48px);line-height:1.25;margin:12px 0 8px}h2{font-size:24px;line-height:1.35;margin:0 0 12px}h3{font-size:18px;margin:28px 0 4px}
.lines{white-space:pre-line;margin:0}.about{max-width:60ch}.acts{display:flex;flex-wrap:wrap;gap:12px;margin-top:22px}
.act{display:inline-flex;align-items:center;min-height:48px;padding:8px 20px;border-radius:8px;font-weight:600;text-decoration:none;border:2px solid #0b5f58}.act.main{background:#0b5f58;color:#fff}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:32px;padding-top:36px;padding-bottom:36px}
table{border-collapse:collapse;width:100%}.hours th{font-weight:400;text-align:left;padding:5px 12px 5px 0}.hours td{text-align:right;white-space:nowrap;padding:5px 0;font-variant-numeric:tabular-nums}.hours .now *{font-weight:700}
.items{border-top:1px solid #d5dfdd;padding-top:36px;padding-bottom:56px}
ul{list-style:none;margin:0;padding:0}li{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 16px;padding:11px 0;border-bottom:1px solid #e5ecea}
li img{width:72px;height:72px;object-fit:contain;flex:0 0 auto;background:#f6f9f8;border-radius:6px}li .n{flex:1 1 8em}.own{display:flex;align-items:flex-start;gap:16px;flex:1 1 8em;min-height:44px}li .price{margin-left:auto}.photo{display:block;width:100%;height:auto;max-height:440px;object-fit:cover;border-radius:10px;margin-top:28px}
.price{text-align:right;white-space:nowrap;font-weight:600;font-variant-numeric:tabular-nums}.price small{display:block;font-weight:400}small,.note{color:#52605d;font-size:15px}.note{margin:12px 0 0}
@media(min-width:760px){ul{columns:2;column-gap:48px}li{break-inside:avoid}}
footer{border-top:1px solid #d5dfdd;padding-top:12px;padding-bottom:28px;font-size:15px}footer a{display:inline-block;padding:10px 0}
@media print{footer,.acts,.top{display:none}}
`.trim();

/** The one style the page's policy lets through, named by its content. Nothing else may load, run or be sent. */
export const PAGE_POLICY = `default-src 'none'; style-src 'sha256-${createHash('sha256').update(STYLE).digest('base64')}'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

export const esc = (v: string): string => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Structured data inside a script element: no character that could end the element. */
const json = (v: unknown): string => JSON.stringify(v).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

const rupees = (v: number): string => `₹${v.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;

export function clock(time: string, lang: SiteLang): string {
  const [h, m] = time.split(':').map(Number) as [number, number];
  const short = `${h % 12 || 12}:${String(m).padStart(2, '0')}`;
  if (lang === 'en') return `${short} ${h < 12 ? 'am' : 'pm'}`;
  return `${h < 4 ? 'இரவு' : h < 12 ? 'காலை' : h < 16 ? 'பிற்பகல்' : h < 19 ? 'மாலை' : 'இரவு'} ${short}`;
}

/** Monday is 0, by the calendar of India. */
const dayInIndia = (now: Date): number => (new Date(now.getTime() + 330 * 60_000).getUTCDay() + 6) % 7;

/** One address for each language: the site's own first language at the root. */
export const pathOf = (site: Pick<SiteDetails, 'lang'>, lang: SiteLang): string => (lang === site.lang ? '/' : `/${lang}`);

const shell = (lang: SiteLang, head: string, body: string): string =>
  `<!doctype html>\n<html lang="${lang}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<meta name="color-scheme" content="light">\n<link rel="icon" href="data:,">\n${head}\n<style>${STYLE}</style>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;

export function sitePage({ site, orders, items, picture, lang, origin, listed, now }: PageInput): string {
  const w = WORDS[lang];
  const other: SiteLang = lang === 'ta' ? 'en' : 'ta';
  const pick = (en: string | null, ta: string | null): string | null => (lang === 'ta' ? (ta ?? en) : (en ?? ta));
  const name = pick(site.name, site.nameTa) as string;
  const about = pick(site.about, site.aboutTa);
  const address = pick(site.address, site.addressTa);
  const note = pick(site.hoursNote, site.hoursNoteTa);
  const today = dayInIndia(now);

  const groups = new Map<string, PageItem[]>();
  for (const item of items) {
    const key = pick(item.group, item.groupTa) ?? w.other;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }

  // One line for search results: the shop's own words, or its name and place.
  const line = (about ?? [name, address].filter(Boolean).join(', ')).replace(/\s+/g, ' ');
  const description = line.length > 155 ? `${line.slice(0, 154).replace(/\s\S*$/, '')}…` : line;
  const place = address?.split('\n').slice(-1)[0]?.trim();
  const title = place && place.length <= 40 ? `${name} – ${place}` : name;

  const head = [`<title>${esc(title)}</title>`, `<meta name="description" content="${esc(description)}">`];
  if (!listed) head.push('<meta name="robots" content="noindex, nofollow">');
  if (origin) {
    const url = (l: SiteLang) => esc(origin + pathOf(site, l));
    head.push(
      `<link rel="canonical" href="${url(lang)}">`,
      `<link rel="alternate" hreflang="ta-IN" href="${url('ta')}">`,
      `<link rel="alternate" hreflang="en-IN" href="${url('en')}">`,
      `<link rel="alternate" hreflang="x-default" href="${url(site.lang)}">`,
      `<meta property="og:type" content="website">`,
      `<meta property="og:title" content="${esc(title)}">`,
      `<meta property="og:description" content="${esc(description)}">`,
      `<meta property="og:url" content="${url(lang)}">`,
      `<meta property="og:locale" content="${lang}_IN">`,
      ...(picture?.large ? [`<meta property="og:image" content="${esc(origin + picture.large)}">`, `<meta property="og:image:width" content="${picture.width}">`, `<meta property="og:image:height" content="${picture.height}">`, `<meta property="og:image:alt" content="${esc(name)}">`] : []),
      `<script type="application/ld+json">${json({
        '@context': 'https://schema.org',
        '@type': 'Store',
        name,
        url: origin + pathOf(site, lang),
        ...(picture?.large ? { image: origin + picture.large } : {}),
        ...(about ? { description: about } : {}),
        ...(address ? { address: { '@type': 'PostalAddress', streetAddress: address.replace(/\n/g, ', '), addressCountry: 'IN' } } : {}),
        ...(site.phone ? { telephone: site.phone } : {}),
        openingHoursSpecification: site.hours.flatMap((h, i) => (h ? [{ '@type': 'OpeningHoursSpecification', dayOfWeek: `https://schema.org/${DAY_NAMES[i]}`, opens: h.open, closes: h.close }] : [])),
      })}</script>`,
    );
  }

  const whatsapp = site.whatsapp ? `<a class="act main" href="${asking(site, w.hello)}" rel="noopener">${w.whatsapp}</a>` : '';
  const order = orders && items.length ? `<a class="act main" href="/${lang}/order" rel="nofollow">${w.order}</a>` : '';
  const call = site.phone ? `<a class="act" href="tel:${esc(site.phone.replace(/[^0-9+]/g, ''))}">${w.call}: ${esc(site.phone)}</a>` : '';
  const row = (i: PageItem): string => {
    const { price: amount, mrp } = priced(site, i, lang);
    const price = amount ? `<span class="price">${esc(amount)}${mrp ? `<small>${esc(mrp)}</small>` : ''}</span>` : '';
    // The name stands beside it: to a screen reader the picture says nothing more.
    const shown = i.picture ? `<img src="${esc(i.picture)}" alt="" width="72" height="72" loading="lazy" decoding="async">` : '';
    const text = `${shown}<span class="n">${esc(pick(i.name, i.nameTa) as string)}</span>`;
    // With a picture it has a page of its own, named by that picture.
    const key = /^\/p\/([0-9a-f]{32})-s\.webp$/.exec(i.picture ?? '')?.[1];
    return `<li>${key ? `<a class="own" href="/${lang}/item/${key}">${text}</a>` : text}${price}</li>`;
  };
  const photo = picture ? `<img class="photo" src="${esc(picture.small)}"${picture.large ? ` srcset="${esc(picture.small)} 640w, ${esc(picture.large)} 1280w" sizes="(min-width: 960px) 920px, 100vw"` : ''} alt="${esc(name)}" width="${picture.width}" height="${picture.height}" fetchpriority="high">\n` : '';
  // A single nameless group needs no heading of its own.
  const named = groups.size > 1 || !groups.has(w.other);

  return shell(
    lang,
    head.join('\n'),
    `${items.length ? `<a class="skip" href="#items">${w.skip}</a>\n` : ''}<header><div class="in">
<div class="top"><a href="${origin ? pathOf(site, other) : '#'}" lang="${other}" hreflang="${other}">${w.toOther}</a></div>
<h1>${esc(name)}</h1>
${about ? `<p class="lines about">${esc(about)}</p>\n` : ''}${order || whatsapp || call ? `<div class="acts">${order}${order ? whatsapp.replace('act main', 'act') : whatsapp}${call}</div>\n` : ''}${photo}</div></header>
<main>
<div class="in facts">
<section><h2>${w.hours}</h2><table class="hours"><tbody>${site.hours.map((h, i) => `<tr${i === today ? ' class="now"' : ''}><th scope="row">${w.days[i]}${i === today ? ` (${w.today})` : ''}</th><td>${h ? `${clock(h.open, lang)} – ${clock(h.close, lang)}` : w.closed}</td></tr>`).join('')}</tbody></table>${note ? `<p class="note">${esc(note)}</p>` : ''}</section>
${address ? `<section><h2>${w.where}</h2><p class="lines">${esc(address)}</p></section>\n` : ''}</div>
${items.length ? `<section class="in items" id="items"><h2>${w.items}</h2>${site.showPrices ? `<p class="note">${w.taxes}</p>` : ''}${[...groups].map(([g, list]) => `${named ? `<h3>${esc(g)}</h3>` : ''}<ul>${list.map(row).join('')}</ul>`).join('')}</section>\n` : ''}</main>
<footer class="in"><a href="${origin ? `/${lang}/report` : '#'}" rel="nofollow">${w.report}</a></footer>`,
  );
}

type Priced = Pick<PageItem, 'name' | 'nameTa' | 'unit' | 'unitTa' | 'price' | 'mrp'>;

/** The price as it is said everywhere on the site; none where the shop shows none. */
const priced = (site: SiteDetails, i: Priced, lang: SiteLang): { price: string | null; mrp: string | null } =>
  site.showPrices ? { price: `${rupees(i.price)} / ${(lang === 'ta' ? i.unitTa : null) ?? i.unit}`, mrp: i.mrp !== null && i.mrp > i.price ? `${WORDS[lang].mrp} ${rupees(i.mrp)}` : null } : { price: null, mrp: null };

const asking = (site: SiteDetails, words: string): string | null => (site.whatsapp ? `https://wa.me/91${site.whatsapp}?text=${encodeURIComponent(words)}` : null);

/** An item for a page of its own, which the engine writes (ADR-054). */
export function itemPage(site: SiteDetails, item: Priced, lang: SiteLang, pictures: SiteItemPage['pictures']): SiteItemPage {
  const w = WORDS[lang];
  const ta = lang === 'ta';
  const name = (ta ? item.nameTa : null) ?? item.name;
  const href = asking(site, `${w.ask} ${name}`);
  return { lang, shop: (ta ? site.nameTa : null) ?? site.name, name, ...priced(site, item, lang), taxes: site.showPrices ? w.taxes : null, ask: href ? { href, label: w.whatsapp } : null, back: pathOf(site, lang), pictures };
}

export interface OrderItem extends Omit<PageItem, 'picture'> {
  id: string;
  /** Of its unit: none for pieces. */
  decimals: number;
}

export function goodsPage(site: SiteDetails, items: readonly OrderItem[], lang: SiteLang): SiteGoods {
  const ta = lang === 'ta';
  return {
    shop: (ta ? site.nameTa : null) ?? site.name,
    back: pathOf(site, lang),
    items: items.map((i) => ({ id: i.id, name: (ta ? i.nameTa : null) ?? i.name, group: (ta ? i.groupTa : null) ?? i.group ?? WORDS[lang].other, price: priced(site, i, lang).price, unit: (ta ? i.unitTa : null) ?? i.unit, step: i.decimals > 0 ? '0.05' : '1' })),
  };
}

/** At most this much of one item: more is a matter for the telephone. */
const QTY_MOST_MILLI = 999_000;

export function pricedOrder(site: SiteDetails, items: readonly OrderItem[], lang: SiteLang, asked: readonly unknown[], totals: (lines: BillLineInput[]) => BillTotals): SitePriced {
  const ta = lang === 'ta';
  const byId = new Map(items.map((i) => [i.id, i]));
  const wanted = new Map<string, number>();
  let problem: SitePriceProblem | null = null;
  for (const a of asked) {
    const { id, qty } = (a ?? {}) as { id?: unknown; qty?: unknown };
    const text = typeof qty === 'string' ? qty.trim().replace(',', '.') : '';
    if (text === '' || /^0*(\.0*)?$/.test(text)) continue;
    const item = typeof id === 'string' ? byId.get(id) : undefined;
    // Sold out of the list, or hidden, since the page was opened.
    if (!item) problem ??= 'GONE';
    else if (!/^\d{1,3}(\.\d{1,3})?$/.test(text) || Math.round(Number(text) * 1000) % 10 ** (3 - Math.min(3, item.decimals)) !== 0 || Number(text) * 1000 > QTY_MOST_MILLI) problem ??= 'QTY';
    else wanted.set(item.id, Math.round(Number(text) * 1000));
  }
  if (wanted.size > SITE_ORDER_LINES_MAX) problem ??= 'MANY';
  if (wanted.size === 0) problem ??= 'EMPTY';
  const chosen = items.filter((i) => wanted.has(i.id)).slice(0, SITE_ORDER_LINES_MAX);
  // Prices include the tax; what part of them it is, is the bill's matter at the counter.
  const sum = totals(chosen.map((i) => ({ variantId: i.id, name: i.name, nameTa: i.nameTa, unit: i.unit, hsnCode: null, qtyMilli: wanted.get(i.id) as number, pricePaise: Math.round(i.price * 100), mrpPaise: null, ratePercent: 0, cessPercent: 0, discountPaise: 0 })));
  const money = (paise: number) => (paise / 100).toFixed(2);
  const show = (paise: number) => (site.showPrices ? rupees(paise / 100) : null);
  return {
    shop: (ta ? site.nameTa : null) ?? site.name,
    back: pathOf(site, lang),
    problem,
    lines: chosen.map((i, n) => {
      const qty = String((wanted.get(i.id) as number) / 1000);
      const total = sum.lines[n].totalPaise;
      return { id: i.id, name: i.name, nameTa: i.nameTa, unit: i.unit, unitTa: i.unitTa, qty, price: i.price.toFixed(2), total: money(total), shown: { name: (ta ? i.nameTa : null) ?? i.name, qty: `${qty} ${(ta ? i.unitTa : null) ?? i.unit}`, total: show(total) } };
    }),
    total: money(sum.grandPaise),
    shownTotal: show(sum.grandPaise),
  };
}

/** For an address without a site: the same words whether it never was one, was taken down or belongs to an ended demo. */
export const missingPage = (): string =>
  shell('ta', `<title>${WORDS.ta.missing}</title>\n<meta name="robots" content="noindex, nofollow">`, (['ta', 'en'] as const).map((l, i) => `<section class="in" lang="${l}">${i ? `<h2>${WORDS[l].missing}</h2>` : `<h1>${WORDS[l].missing}</h1>`}<p>${WORDS[l].missingText}</p></section>`).join('\n'));

/** A site not to be listed says so on its page; a search engine has to be let in to read that. */
export const robots = (origin: string, listed: boolean): string => `User-agent: *\nAllow: /\n${listed ? `Sitemap: ${origin}/sitemap.xml\n` : ''}`;

export function sitemap(origin: string, site: Pick<SiteDetails, 'lang'>): string {
  const url = (l: SiteLang) => esc(origin + pathOf(site, l));
  const links = (['ta', 'en'] as const).map((l) => `<xhtml:link rel="alternate" hreflang="${l}-IN" href="${url(l)}"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${(['ta', 'en'] as const).map((l) => `<url><loc>${url(l)}</loc>${links}</url>`).join('')}</urlset>\n`;
}
