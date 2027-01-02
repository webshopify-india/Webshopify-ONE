import { sealLikeACounter } from './second-copy';
import { expect, test as base, type Locator, type Page, type Response } from '@playwright/test';
import { LANGS, adminDictionaries, entryDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import pg from 'pg';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

/**
 * The product's home at one.webshopify.in, once per language (ADR-011, ADR-012):
 * a visitor reads the introduction, starts a 5-day demo, signs in by OTP, sets
 * up the shop, registers a billing counter, adds people, products and stock;
 * the demo ends and the shop is read-only until a paid plan is chosen.
 *
 * Runs against the real API and database (see playwright.config.mts) with fresh
 * phone numbers per language and run, so repeated runs never collide. The
 * scenarios share one database and one plan catalogue, so the file runs in
 * order in one worker.
 */
/**
 * Every scenario runs under the product's content policy (ADR-016): the development server
 * sends the same policy as the gateway, with the placeholder standing for the nonce. A
 * scenario fails if the browser had to block anything on the way: an inline style or
 * script, an event handler in markup, a request to another site.
 */
const test = base.extend({
  page: async ({ page }, use) => {
    const blocked: string[] = [];
    await page.addInitScript(() =>
      document.addEventListener('securitypolicyviolation', (e) => console.error(`content policy blocked ${e.violatedDirective} ${e.blockedURI} at ${e.sourceFile ?? 'the page'}:${e.lineNumber}`)),
    );
    page.on('console', (message) => {
      if (message.type() === 'error' && message.text().startsWith('content policy blocked')) blocked.push(message.text());
    });
    await use(page);
    if (blocked.length > 0) throw new Error(`The content policy had to block something during this scenario:\n${blocked.join('\n')}`);
  },
});
test.describe.configure({ mode: 'default' });

const workspaceRoot = path.resolve(__dirname, '../../..'); // specs compile as CommonJS, hence __dirname
/** The bilingual sample catalogue served by the admin and used by the import scenario. */
const samplePath = path.resolve(workspaceRoot, 'apps/admin-web/public/samples/catalogue-sample.csv');
/**
 * The API allows five OTP requests per number per hour, so scenarios that only
 * need the owner signed in reuse the browser state saved by an earlier scenario
 * instead of requesting a new code.
 */
const stateDir = path.resolve(workspaceRoot, 'dist/.playwright/apps/admin-web-e2e/state');
mkdirSync(stateDir, { recursive: true });

const SITE = 'https://one.webshopify.in';
const FIXTURE_SOURCE = 'test fixture, not a real price';
const shop = { ta: 'முருகன் மளிகை', en: 'Murugan Stores' } as const;
const owner = { ta: 'கவிதா', en: 'Kavitha' } as const;
const languageName = { ta: 'தமிழ்', en: 'English' } as const;
const demoPlanName = { ta: 'ஐந்து நாள் டெமோ', en: 'Five-day demo' } as const;
const testPlanName = { ta: 'சோதனை ரீடெய்ல்', en: 'Test Retail' } as const;
const stamp = Date.now();

/**
 * The owner connection moves a demo's dates and publishes a test plan. It comes
 * from the job environment in CI and from .env locally; only this one value is
 * read, so nothing else in .env reaches the servers this run starts.
 */
function ownerConnection(): string | undefined {
  const fromEnvironment = process.env['DATABASE_OWNER_URL'];
  if (fromEnvironment) return fromEnvironment;
  try {
    const name = 'DATABASE_OWNER_URL=';
    const line = readFileSync(path.join(workspaceRoot, '.env'), 'utf8')
      .split('\n')
      .find((l) => l.startsWith(name));
    return line?.slice(name.length).trim().replace(/^"(.*)"$/, '$1') || undefined;
  } catch {
    return undefined;
  }
}
const ownerUrl = ownerConnection();

async function asOwner<T>(run: (db: pg.Client) => Promise<T>): Promise<T> {
  expect(ownerUrl, 'DATABASE_OWNER_URL is needed: set it in .env or in the job environment').toBeTruthy();
  const db = new pg.Client({ connectionString: ownerUrl });
  await db.connect();
  try {
    return await run(db);
  } finally {
    await db.end();
  }
}

async function expectPath(page: Page, pathname: string): Promise<void> {
  await expect.poll(() => new URL(page.url()).pathname).toBe(pathname);
}

/** The words of the first main heading in a page's HTML, without the markup and comments inside it. */
function headingText(html: string): string {
  const inner = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? '';
  return inner.replace(/<!--[\s\S]*?-->|<[^>]+>/g, '');
}

/** Prerendered pages are complete before JavaScript runs; wait until Angular has taken them over before clicking. */
/**
 * Barcodes are read back by a decoder other people wrote (ZXing, through zxing-wasm): a label
 * that looks right and reads as something else, or not at all, fails its scenario.
 */
const zxingWasm = readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
prepareZXingModule({ overrides: { wasmBinary: zxingWasm.buffer.slice(zxingWasm.byteOffset, zxingWasm.byteOffset + zxingWasm.byteLength) as ArrayBuffer } });
async function barcodesIn(png: Buffer): Promise<string[]> {
  const found = await readBarcodes(png, { formats: ['EAN-13', 'EAN-8', 'Code128', 'QRCode'], tryHarder: true });
  return found.filter((r) => r.isValid).map((r) => `${r.format} ${r.text}`);
}

/** CSS pixels as millimetres: what a length on screen is on paper. */
const mm = (px: number) => (px * 25.4) / 96;

/** A screenshot as rows of pixels: as much of the PNG format as a browser's screenshot uses (eight bits, RGB or RGBA, not interlaced). */
function decodePng(png: Buffer): { width: number; height: number; channels: number; data: Buffer } {
  if (png.toString('latin1', 1, 4) !== 'PNG') throw new Error('not a PNG');
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const parts: Buffer[] = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('latin1', offset + 4, offset + 8);
    const body = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || (body[9] !== 2 && body[9] !== 6) || body[12] !== 0) throw new Error('a PNG of a kind a screenshot is not');
      channels = body[9] === 6 ? 4 : 3;
    }
    if (type === 'IDAT') parts.push(body);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? data[y * stride + x - channels] : 0;
      const up = y > 0 ? data[(y - 1) * stride + x] : 0;
      const upLeft = y > 0 && x >= channels ? data[(y - 1) * stride + x - channels] : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) {
        const estimate = left + up - upLeft;
        const [a, b, c] = [Math.abs(estimate - left), Math.abs(estimate - up), Math.abs(estimate - upLeft)];
        predicted = a <= b && a <= c ? left : b <= c ? up : upLeft;
      } else if (filter !== 0) throw new Error(`a PNG filter that does not exist: ${filter}`);
      data[y * stride + x] = (raw[line + x] + predicted) & 255;
    }
  }
  return { width, height, channels, data };
}

/** Whether one pixel of a screenshot is dark: more than half covered, since the edge of a letter lies where its grey passes the middle. */
function dark(image: ReturnType<typeof decodePng>, x: number, y: number): boolean {
  const at = (y * image.width + x) * image.channels;
  return image.data[at] * 0.299 + image.data[at + 1] * 0.587 + image.data[at + 2] * 0.114 < 128;
}

/** Where the dark ink inside one box of a screenshot is and how large, in pixels of the screenshot; a height of nought where the box is blank. */
function inkIn(image: ReturnType<typeof decodePng>, box: { x: number; y: number; width: number; height: number }): { top: number; left: number; height: number; width: number } {
  const [x0, x1] = [Math.max(0, Math.floor(box.x)), Math.min(image.width, Math.ceil(box.x + box.width))];
  const [y0, y1] = [Math.max(0, Math.floor(box.y)), Math.min(image.height, Math.ceil(box.y + box.height))];
  let [top, bottom, left, right] = [-1, -1, -1, -1];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (!dark(image, x, y)) continue;
      if (top < 0) top = y;
      bottom = y;
      if (left < 0 || x < left) left = x;
      if (x > right) right = x;
    }
  }
  return top < 0 ? { top: 0, left: 0, height: 0, width: 0 } : { top, left, height: bottom - top + 1, width: right - left + 1 };
}

/**
 * The free space around the net quantity on a pack label as drawn, in heights of its own numerals (rule 8(1)).
 * The label is photographed twice, once with only the net quantity showing and once with only the rest, so that the
 * ink of the one is never taken for the ink of the other. Above and below are looked at across the width the
 * declaration and its side spaces take, left and right across its height and the spaces above and below; where
 * there is no other ink the space ends at the edge of the label.
 */
async function spaceAroundQuantity(label: Locator): Promise<{ numeralMm: number; above: number; below: number; left: number; right: number }> {
  const show = (what: 'quantity' | 'rest' | 'all') =>
    label.evaluate((el, what) => {
      // The lines are hidden, never the label: a photograph waits for what it is of to be visible.
      for (const line of Array.from(el.children) as HTMLElement[]) {
        line.style.visibility = what === 'all' || (what === 'quantity') === line.classList.contains('ws-pack__net') ? '' : 'hidden';
      }
    }, what);
  const { dotsPerPixel, numerals } = await label.evaluate((el) => {
    const origin = el.getBoundingClientRect();
    const numerals: Array<{ x: number; y: number; width: number; height: number }> = [];
    const words = document.createTreeWalker(el.querySelector('.ws-pack__net') as HTMLElement, NodeFilter.SHOW_TEXT);
    for (let node = words.nextNode(); node; node = words.nextNode()) {
      for (const found of (node.textContent ?? '').matchAll(/\d/g)) {
        const range = document.createRange();
        range.setStart(node, found.index);
        range.setEnd(node, found.index + 1);
        const r = range.getBoundingClientRect();
        numerals.push({ x: r.left - origin.left, y: r.top - origin.top, width: r.width, height: r.height });
      }
    }
    return { dotsPerPixel: window.devicePixelRatio, numerals };
  });
  await show('quantity');
  const quantity = decodePng(await label.screenshot({ timeout: 10_000 }));
  await show('rest');
  const rest = decodePng(await label.screenshot({ timeout: 10_000 }));
  await show('all');
  const own = inkIn(quantity, { x: 0, y: 0, width: quantity.width, height: quantity.height });
  const numeral = Math.max(...numerals.map((n) => inkIn(quantity, { x: n.x * dotsPerPixel, y: n.y * dotsPerPixel, width: n.width * dotsPerPixel, height: n.height * dotsPerPixel }).height));
  const clamp = (n: number, most: number) => Math.min(Math.max(Math.round(n), 0), most);
  const [x0, x1] = [clamp(own.left - 2 * numeral, rest.width), clamp(own.left + own.width + 2 * numeral, rest.width)];
  const [y0, y1] = [clamp(own.top - numeral, rest.height), clamp(own.top + own.height + numeral, rest.height)];
  const rowHasInk = (y: number) => Array.from({ length: x1 - x0 }, (_, i) => x0 + i).some((x) => dark(rest, x, y));
  const columnHasInk = (x: number) => Array.from({ length: y1 - y0 }, (_, i) => y0 + i).some((y) => dark(rest, x, y));
  /** How far from one line outwards until a line with ink, or to the edge. */
  const free = (from: number, step: 1 | -1, end: number, hasInk: (line: number) => boolean) => {
    let line = from;
    while (line !== end && !hasInk(line)) line += step;
    return Math.abs(line - from);
  };
  return {
    numeralMm: mm(numeral / dotsPerPixel),
    above: free(own.top - 1, -1, -1, rowHasInk) / numeral,
    below: free(own.top + own.height, 1, rest.height, rowHasInk) / numeral,
    left: free(own.left - 1, -1, -1, columnHasInk) / numeral,
    right: free(own.left + own.width, 1, rest.width, columnHasInk) / numeral,
  };
}

/** The capitals and numerals a declaration is written in, and the small letters of the unit symbols. */
const PACK_CAPITALS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const PACK_UNIT_LETTERS = 'gkmlcL';

/**
 * Draw every letter and numeral a pack label can hold, each in a cell of its own, in the classes the label itself
 * uses for a pack of that size; photograph them and measure the ink. Beside them a black block twenty CSS pixels
 * high and forty wide (5.29 by 10.58 mm), which shows that the measuring itself is right.
 */
interface PackLetters {
  block: { height: number; width: number };
  letters: Array<{ glyph: string; unit: boolean; height: number; width: number }>;
  fontSizeMm: number;
  adjust: string;
  /** How the photograph's width compares with the drawing's: 1 when it is a photograph of exactly that. */
  photographed: number;
}

async function measurePackLetters(page: Page, heightClass: string): Promise<PackLetters> {
  const draw = () =>
    page.evaluate(
      ({ heightClass, capitals, units }) => {
        let probe = document.getElementById('pack-probe');
        if (!probe) {
          probe = document.createElement('div');
          probe.id = 'pack-probe';
          probe.className = `ws-sticker ws-pack ws-pack--${heightClass}`;
          // Set one property at a time: the content policy lets a script do that, and nothing else of an inline style.
          probe.style.position = 'absolute';
          probe.style.left = '0';
          probe.style.top = '0';
          probe.style.zIndex = '99999';
          probe.style.width = 'max-content';
          probe.style.height = 'auto';
          probe.style.outline = 'none';
          const row = (glyphs: string, unit: boolean) => {
            const line = document.createElement('div');
            line.className = 'ws-pack__line';
            line.style.whiteSpace = 'nowrap';
            for (const glyph of glyphs) {
              const cell = document.createElement('span');
              cell.style.display = 'inline-block';
              cell.style.padding = '0 1.5mm';
              cell.dataset['glyph'] = glyph;
              cell.dataset['unit'] = unit ? '1' : '0';
              const letter = document.createElement('span');
              if (unit) letter.className = 'ws-pack__unit';
              letter.textContent = glyph;
              cell.appendChild(letter);
              line.appendChild(cell);
            }
            return line;
          };
          probe.appendChild(row(capitals, false));
          probe.appendChild(row(units, true));
          const block = document.createElement('div');
          block.dataset['block'] = '1';
          // Whole CSS pixels: the browser draws the edges of a box on whole pixels, and a size in millimetres is none.
          block.style.width = '40px';
          block.style.height = '20px';
          block.style.margin = '8px';
          block.style.background = '#000';
          probe.appendChild(block);
          document.body.appendChild(probe);
        }
        const origin = probe.getBoundingClientRect();
        const at = (el: Element) => {
          const r = el.getBoundingClientRect();
          return { x: r.left - origin.left, y: r.top - origin.top, width: r.width, height: r.height };
        };
        const style = getComputedStyle(probe.querySelector('.ws-pack__line') as HTMLElement);
        return {
          dotsPerPixel: window.devicePixelRatio,
          width: origin.width,
          height: origin.height,
          block: at(probe.querySelector('[data-block]') as HTMLElement),
          cells: Array.from(probe.querySelectorAll<HTMLElement>('[data-glyph]')).map((cell) => ({ glyph: String(cell.dataset['glyph']), unit: cell.dataset['unit'] === '1', box: at(cell) })),
          fontSizePx: parseFloat(style.fontSize),
          adjust: style.getPropertyValue('font-size-adjust'),
        };
      },
      { heightClass, capitals: PACK_CAPITALS, units: PACK_UNIT_LETTERS },
    );
  await page.evaluate(() => document.getElementById('pack-probe')?.remove());
  // A font that arrives while the drawing is photographed moves it: photograph again until it stood still.
  let drawn = await draw();
  let image = decodePng(await page.locator('#pack-probe').screenshot());
  for (let again = 0; again < 5; again++) {
    const after = await draw();
    if (JSON.stringify(after) === JSON.stringify(drawn)) break;
    drawn = after;
    image = decodePng(await page.locator('#pack-probe').screenshot());
  }
  await page.evaluate(() => document.getElementById('pack-probe')?.remove());
  // The browser's own count of dots to a CSS pixel; the block of known size shows that the whole of the measuring agrees with it.
  const scale = drawn.dotsPerPixel;
  const scaled = (box: { x: number; y: number; width: number; height: number }, around = 0) => ({ x: (box.x - around) * scale, y: (box.y - around) * scale, width: (box.width + 2 * around) * scale, height: (box.height + 2 * around) * scale });
  const onPaper = (ink: { height: number; width: number }) => ({ height: mm(ink.height / scale), width: mm(ink.width / scale) });
  return {
    // The block has eight pixels of white on every side: it is looked for a little beyond its own edge.
    block: onPaper(inkIn(image, scaled(drawn.block, 4))),
    letters: drawn.cells.map((cell) => ({ glyph: cell.glyph, unit: cell.unit, ...onPaper(inkIn(image, scaled(cell.box))) })),
    fontSizeMm: mm(drawn.fontSizePx),
    adjust: drawn.adjust,
    photographed: image.width / (drawn.width * scale),
  };
}

/** One part of an answer, made as long as `long` has it; what is no text or number there stays as it is. An empty Tamil name or GST number is filled in. */
function swollen(long: Record<string, unknown>, key: string, part: unknown): unknown {
  if (!(key in long)) return part;
  return part === null || typeof part === typeof long[key] ? long[key] : part;
}

async function hydrated(page: Page): Promise<void> {
  await expect(page.locator('[ngh]')).toHaveCount(0);
}

/** Nothing may scroll sideways; a failure names the widest elements. */
async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    const culprits = Array.from(document.querySelectorAll<HTMLElement>('body *'))
      .filter((el) => el.getBoundingClientRect().right > limit + 1)
      .slice(0, 8)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}→${Math.round(el.getBoundingClientRect().right)}px`);
    return { pixels: document.documentElement.scrollWidth - limit, culprits };
  });
  expect(overflow.pixels, `overflowing: ${overflow.culprits.join(', ')}`).toBeLessThanOrEqual(0);
}

/**
 * Nothing may reach past the right edge of the screen. Stricter than the scroll check: a page that
 * hides its overflow does not scroll, yet a button pushed past the edge is still cut off.
 */
/** The content policy a page was served with; empty when there was none. */
function policyOf(response: Response | null): string {
  return response?.headers()['content-security-policy'] ?? '';
}

async function expectNothingCutOff(page: Page): Promise<void> {
  const culprits = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    return Array.from(document.querySelectorAll<HTMLElement>('body *'))
      .filter((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().right > limit + 1)
      .slice(0, 8)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}→${Math.round(el.getBoundingClientRect().right)}px of ${limit}`);
  });
  expect(culprits, 'reaching past the right edge').toEqual([]);
}

test.beforeAll(async () => {
  // A run that was interrupted can leave its test plan published; the public pages would then show it.
  await asOwner((db) =>
    db.query(`UPDATE core.plan SET status = 'retired' WHERE kind = 'paid' AND status = 'published' AND code IN (SELECT plan_code FROM core.plan_price WHERE source = $1)`, [FIXTURE_SOURCE]),
  );
});

for (const lang of LANGS) {
  const other: Lang = lang === 'ta' ? 'en' : 'ta';
  const locale = lang === 'ta' ? 'ta-IN' : 'en-IN';
  /** One address per language: English at the root, Tamil under /ta. */
  const home = lang === 'ta' ? '/ta' : '/';
  const otherHome = lang === 'ta' ? '/' : '/ta';
  const pricing = lang === 'ta' ? '/ta/pricing' : '/pricing';
  const t = (key: string, params?: Record<string, string | number>) => translate(adminDictionaries, lang, key, params);
  const tOther = (key: string) => translate(adminDictionaries, other, key);
  const e = (key: string, params?: Record<string, string | number>) => translate(entryDictionaries, lang, key, params);
  const eOther = (key: string) => translate(entryDictionaries, other, key);
  const shopName = (l: Lang) => (l === 'ta' ? shop.ta : shop.en);
  const suffix = String(stamp + (lang === 'ta' ? 0 : 1)).slice(-9);
  const phone = `9${suffix}`;
  const cashierPhone = `8${suffix}`;
  const keyboardPhone = `7${suffix}`;
  const setupPhone = `6${suffix}`;
  const cashierName = lang === 'ta' ? 'செல்வி' : 'Selvi';
  /** What the person types or reads in the purchase scenario, in the language of the run. */
  const typed =
    lang === 'ta'
      ? { supplier: 'ஸ்ரீ பாலாஜி ஏஜென்சீஸ்', rice: 'பொன்னி அரிசி', soap: 'குளியல் சோப்பு 100 கி', damp: 'ஈரமான மூட்டைகள்', tea: 'தேயிலை 250 கி', past: 'தேதி கடந்தது', rack: 'அலமாரி 1', busy: 'கடையில் கூட்டம் அதிகம்', dal: 'துவரம் பருப்பு', why: '50-க்கு பதில் 500 என்று பதிவானது', waived: 'சில்லறை தள்ளுபடி' }
      : { supplier: 'Sri Balaji Agencies', rice: 'Ponni Rice', soap: 'Bath Soap 100 g', damp: 'Damp bags', tea: 'Tea 250 g', past: 'Past its date', rack: 'Rack 1', busy: 'The shop was too busy', dal: 'Toor Dal', why: 'Typed 500 for 50', waived: 'Small change waived' };
  const ownerState = path.join(stateDir, `owner-${lang}.json`);
  const testPlanCode = `E2E${suffix}${lang === 'ta' ? 'T' : 'E'}`;

  /** On the sign-in page: ask for a code, read it from the development sender, and verify. */
  async function completeSignIn(page: Page, number: string = phone): Promise<void> {
    await page.getByLabel(t('signIn.phone'), { exact: true }).fill(number);
    await page.getByRole('button', { name: t('signIn.sendCode'), exact: true }).click();
    // Development sender: the API returns the code and the page shows it.
    const banner = page.locator('.ws-banner--info');
    await expect(banner).toBeVisible();
    const code = /\d{6}/.exec((await banner.textContent()) ?? '')?.[0];
    expect(code).toBeTruthy();
    await page.getByLabel(t('signIn.code'), { exact: true }).fill(code as string);
    await page.getByRole('button', { name: t('signIn.verify'), exact: true }).click();
  }

  async function signIn(page: Page, number: string = phone): Promise<void> {
    await page.goto('/sign-in');
    await completeSignIn(page, number);
  }

  test.describe(`one.webshopify.in in ${lang} (browser locale ${locale})`, () => {
    test.describe.configure({ mode: 'serial' });
    test.use({ locale });

    test('a visitor reads the introduction in their own language; the other language is one link away', async ({ page }) => {
      // The root address follows the browser: a Tamil browser is taken to /ta.
      const opened = await page.goto('/');
      await expectPath(page, home);
      await hydrated(page);
      // The suite really runs under the content policy: no inline script or style without the nonce (ADR-016).
      const policy = policyOf(opened);
      expect(policy).toContain("script-src 'self' 'nonce-");
      expect(policy).toContain("style-src 'self' 'nonce-");
      expect(policy).not.toContain('unsafe-');
      // And the page is styled under it: a component's own stylesheet applies.
      expect(await page.evaluate(() => getComputedStyle(document.querySelector('ws-brand') as Element).display)).toBe('contents');
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(e('entry.hero.title'));
      await expect(page).toHaveTitle(e('entry.meta.title'));
      await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', e('entry.meta.description'));
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'index, follow');
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', SITE + home);
      await expect(page.locator(`link[rel="alternate"][hreflang="${other}-IN"]`)).toHaveAttribute('href', SITE + otherHome);
      await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute('href', `${SITE}/`);

      // Keyboard: the first stop skips the header and lands on the content.
      await page.keyboard.press('Tab');
      const skip = page.getByRole('link', { name: e('entry.nav.skip'), exact: true });
      await expect(skip).toBeFocused();
      await expect(skip).toBeInViewport();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('main')).toBeFocused();
      await expectPath(page, home);

      // What works today is told apart from what is still being built.
      await expect(page.locator('.tiles .tile')).toHaveCount(6);
      await expect(page.locator('.soon__item')).toHaveCount(4);
      await expect(page.locator('.soon__item').first()).toContainText(e('entry.coming.badge'));
      await expect(page.getByRole('banner').getByRole('link', { name: e('entry.nav.signIn'), exact: true })).toBeVisible();

      // The page is complete without JavaScript: the server sends the words and the head tags.
      const served = await (await page.request.get(home)).text();
      expect(served).toMatch(new RegExp(`<html[^>]*lang="${lang}"`));
      // The heading's last words are highlighted, so its text is read without the markup around them.
      expect(headingText(served)).toBe(e('entry.hero.title'));
      expect(served).toContain(`<link rel="canonical" href="${SITE + home}"`);
      await page.screenshot({ path: test.info().outputPath(`00-introduction-${lang}.png`), fullPage: true });

      // Phone width: one column, nothing scrolls sideways.
      await page.setViewportSize({ width: 390, height: 844 });
      await expectNoSidewaysScroll(page);
      await expectNothingCutOff(page);
      await page.screenshot({ path: test.info().outputPath(`00-introduction-mobile-${lang}.png`), fullPage: true });

      // The narrowest phones: the header still fits, and its menu opens over the page with every link in reach.
      await page.setViewportSize({ width: 360, height: 740 });
      await expectNothingCutOff(page);
      const menuButton = page.getByRole('button', { name: e('entry.nav.openMenu'), exact: true });
      await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
      await menuButton.click();
      const menu = page.getByRole('navigation', { name: e('entry.nav.menu'), exact: true });
      await expect(menu.getByRole('link')).toHaveCount(5);
      await expect(menu.getByRole('link', { name: e('entry.nav.plans'), exact: true })).toBeVisible();
      // The page behind is dimmed; the menu itself is not: its start button is on top and can be pressed.
      await expect(menu.getByRole('link', { name: e('entry.nav.start'), exact: true })).toBeVisible();
      await menu.getByRole('link', { name: e('entry.nav.start'), exact: true }).click({ trial: true });
      await page.screenshot({ path: test.info().outputPath(`00-introduction-menu-${lang}.png`) });
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: e('entry.nav.openMenu'), exact: true })).toBeFocused();
      await page.setViewportSize({ width: 1280, height: 800 });

      // The other language is a link to its own address, and back.
      const header = page.getByRole('banner');
      await header.getByRole('link', { name: languageName[other], exact: true }).click();
      await expectPath(page, otherHome);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(eOther('entry.hero.title'));
      await expect(page.locator('html')).toHaveAttribute('lang', other);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', SITE + otherHome);
      await header.getByRole('link', { name: languageName[lang], exact: true }).click();
      await expectPath(page, home);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(e('entry.hero.title'));

      // Plans: the demo is there; paid plans appear only when a price is in force, and the page says so.
      await header.getByRole('link', { name: e('entry.nav.plans'), exact: true }).click();
      await expectPath(page, pricing);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(e('entry.pricing.title'));
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', SITE + pricing);
      await expect(page.getByRole('heading', { level: 2, name: e('entry.pricing.demo.title'), exact: true })).toBeVisible();
      await expect(page.getByText(e('entry.pricing.none'), { exact: true })).toBeVisible();
      await expect(page.locator('.tiles .tile')).toHaveCount(1);
      await page.screenshot({ path: test.info().outputPath(`00-plans-${lang}.png`), fullPage: true });

      // Search engines get the public addresses and are kept out of the application.
      const robots = await (await page.request.get('/robots.txt')).text();
      expect(robots).toContain('Disallow: /app');
      expect(robots).toContain(`Sitemap: ${SITE}/sitemap.xml`);
      const sitemap = await (await page.request.get('/sitemap.xml')).text();
      for (const address of ['/', '/ta', '/pricing', '/ta/pricing']) expect(sitemap).toContain(`<loc>${SITE}${address}</loc>`);
    });

    test('an address that does not exist says so, answers 404 and leads back home', async ({ page }) => {
      const response = await page.goto('/no-such-page');
      expect(response?.status()).toBe(404);
      expect(response?.headers()['x-robots-tag']).toBe('noindex, nofollow');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(e('notFound.title'));
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
      await page.getByRole('main').getByRole('link', { name: e('notFound.home'), exact: true }).click();
      await expectPath(page, home);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(e('entry.hero.title'));

      // The way in is served, but kept out of search results before any script runs.
      const signIn = await page.goto('/sign-in');
      expect(signIn?.status()).toBe(200);
      expect(signIn?.headers()['x-robots-tag']).toBe('noindex, nofollow');
      // A public page carries no such header.
      const introduction = await page.goto(home);
      expect(introduction?.status()).toBe(200);
      expect(introduction?.headers()['x-robots-tag']).toBeUndefined();
    });

    test('the start page says so when new sign-ups are closed', async ({ page }) => {
      // The switch is SIGNUP_MODE on the API; here the public offer is answered as the API answers when it is closed.
      await page.route('**/api/v1/plans', (route) =>
        route.fulfill({ json: { signupOpen: false, paymentsAvailable: false, demo: { code: 'DEMO', name: demoPlanName.en, nameTa: demoPlanName.ta, days: 5 }, plans: [] } }),
      );
      await page.goto('/start');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(e('start.title'));
      await expect(page.getByText(e('start.closed'), { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: e('start.demo.cta'), exact: true })).toBeDisabled();
      await expect(page.getByRole('button', { name: e('start.paid.cta'), exact: true })).toBeDisabled();
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
    });

    test('a new owner starts a 5-day demo from the introduction, sets up the shop and registers a counter', async ({ page }) => {
      await page.goto(home);
      await hydrated(page);
      await page.locator('.hero').getByRole('link', { name: e('entry.hero.cta'), exact: true }).click();

      // Start: the demo's length comes from the plan catalogue; paid plans stay closed until a price is in force.
      await expectPath(page, '/start');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(e('start.title'));
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expect(page.getByRole('heading', { level: 2, name: e('start.demo.title', { days: 5 }), exact: true })).toBeVisible();
      await expect(page.getByText(e('start.paid.closed'), { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: e('start.paid.cta'), exact: true })).toBeDisabled();
      await page.screenshot({ path: test.info().outputPath(`01-start-${lang}.png`), fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await expectNoSidewaysScroll(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.getByRole('button', { name: e('start.demo.cta'), exact: true }).click();

      // Sign in by OTP, in the language the visitor was reading. Pages behind sign-in are not offered to search engines.
      await expectPath(page, '/sign-in');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('signIn.title'));
      await expect(page).toHaveTitle(`${t('signIn.title')} · Webshopify One`);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
      await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
      await page.screenshot({ path: test.info().outputPath(`01-sign-in-${lang}.png`) });
      await completeSignIn(page);

      // No shop yet, so setup comes first.
      await expectPath(page, '/setup');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('setup.title'));
      await page.getByLabel(t('setup.ownerName'), { exact: true }).fill(owner[lang]);
      await page.getByLabel(t('setup.tradeNameTa'), { exact: true }).fill(shop.ta);
      await page.getByLabel(t('setup.tradeName'), { exact: true }).fill(shop.en);
      await page.getByLabel(t('setup.legalName'), { exact: true }).fill(shop.en);
      await page.screenshot({ path: test.info().outputPath(`02-setup-${lang}.png`), fullPage: true });
      await page.getByRole('button', { name: t('setup.create'), exact: true }).click();

      // The shop opens as a 5-day demo: dashboard in the same language, the shop selected, the days left on screen.
      await expectPath(page, '/app');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('dashboard.title'));
      await expect(page).toHaveTitle(`${t('nav.dashboard')} · Webshopify One`);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
      await expect(page.locator('.shell__orgname')).toHaveText(shopName(lang));
      await expect(page.getByText(t('dashboard.welcome', { name: owner[lang] }))).toBeVisible();
      const notice = page.locator('.shell__notice');
      await expect(notice).toContainText(t('account.demoLeftMany', { days: 5 }));
      await expect(notice.getByRole('link', { name: t('account.seePlans'), exact: true })).toBeVisible();
      await page.screenshot({ path: test.info().outputPath(`03-dashboard-${lang}.png`), fullPage: true });

      // The toggle switches every string, the document language and the shop name; and back.
      await page.getByRole('button', { name: t('common.language'), exact: true }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(tOther('dashboard.title'));
      await expect(page.locator('html')).toHaveAttribute('lang', other);
      await expect(page.locator('.shell__orgname')).toHaveText(shopName(other));
      await expect(page).toHaveTitle(`${tOther('nav.dashboard')} · Webshopify One`);
      await page.getByRole('button', { name: tOther('common.language'), exact: true }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('dashboard.title'));

      // Billing counters: create one and get a one-time registration code.
      await page.getByRole('link', { name: t('nav.terminals'), exact: true }).click();
      await expectPath(page, '/app/terminals');
      await expect(page).toHaveTitle(`${t('nav.terminals')} · Webshopify One`);
      await expect(page.getByText(t('terminals.empty'), { exact: true })).toBeVisible();

      await page.getByRole('button', { name: t('terminals.add'), exact: true }).click();
      await page.getByLabel(t('terminals.name'), { exact: true }).fill(`${t('nav.terminals')} 1`);
      await page.getByLabel(t('terminals.code'), { exact: true }).fill('t1');
      await page.getByRole('button', { name: t('common.create'), exact: true }).click();

      const codeCard = page.locator('.code-card__code');
      await expect(codeCard).toBeVisible();
      const registrationCode = ((await codeCard.textContent()) ?? '').trim();
      expect(registrationCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
      const row1 = page.getByRole('row', { name: /\b1\b/ }).filter({ hasText: 'T1' });
      await expect(row1).toContainText(t('terminals.status.pending'));
      await page.screenshot({ path: test.info().outputPath(`05-terminal-code-${lang}.png`), fullPage: true });

      // The shop PC redeems the code (what the POS installer does) and the row turns active.
      const registered = await page.request.post('/api/v1/terminals/register', {
        data: { code: registrationCode, devicePublicKey: 'e2e-device-public-key', appVersion: 'e2e' },
      });
      expect(registered.status()).toBe(200);
      const { deviceToken } = (await registered.json()) as { deviceToken: string };
      expect(deviceToken).toBeTruthy();
      await page.reload();
      await expect(page.getByRole('row').filter({ hasText: 'T1' })).toContainText(t('terminals.status.active'));

      // Demo plan: a second counter on the same branch is refused with the plan message.
      await page.getByRole('button', { name: t('terminals.add'), exact: true }).click();
      await page.getByLabel(t('terminals.name'), { exact: true }).fill(`${t('nav.terminals')} 2`);
      await page.getByLabel(t('terminals.code'), { exact: true }).fill('T2');
      await page.getByRole('button', { name: t('common.create'), exact: true }).click();
      await expect(page.locator('.ws-banner--error')).toHaveText(t('terminals.limitReached'));
      await page.getByRole('button', { name: t('common.cancel'), exact: true }).click();

      // Deactivate the first counter: its device token stops working at once.
      await page.getByRole('row').filter({ hasText: 'T1' }).getByRole('button', { name: t('terminals.deactivate'), exact: true }).click();
      await page.getByLabel(t('terminals.deactivateReason'), { exact: true }).fill('PC replaced');
      await page.getByRole('row').filter({ hasText: 'T1' }).getByRole('button', { name: t('terminals.deactivate'), exact: true }).click();
      await expect(page.getByRole('row').filter({ hasText: 'T1' })).toContainText(t('terminals.status.deactivated'));
      const revoked = await page.request.get('/api/v1/organisations/current', { headers: { authorization: `Device ${deviceToken}` } });
      expect(revoked.status()).toBe(401);

      // The slot is free again.
      await page.getByRole('button', { name: t('terminals.add'), exact: true }).click();
      await page.getByLabel(t('terminals.name'), { exact: true }).fill(`${t('nav.terminals')} 2`);
      await page.getByLabel(t('terminals.code'), { exact: true }).fill('T2');
      await page.getByRole('button', { name: t('common.create'), exact: true }).click();
      await expect(page.locator('.code-card__label')).toContainText(`${t('nav.terminals')} 2`);
      await expect(page.getByRole('row').filter({ hasText: 'T2' })).toContainText(t('terminals.status.pending'));

      // Phone width: nothing overflows horizontally.
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.locator('.shell__nav')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await page.screenshot({ path: test.info().outputPath(`06-terminals-mobile-${lang}.png`), fullPage: true });
      await page.setViewportSize({ width: 1280, height: 800 });

      // Sign out closes the session; the application goes back to sign-in.
      await page.getByRole('button', { name: t('common.signOut'), exact: true }).click();
      await expectPath(page, '/sign-in');
      await page.goto('/app/terminals');
      await expectPath(page, '/sign-in');
    });

    test('an existing owner lands on the dashboard; the language choice is kept on the account', async ({ page }) => {
      await signIn(page);
      await expectPath(page, '/app');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('dashboard.title'));
      await expect(page.locator('.shell__orgname')).toHaveText(shopName(lang));
      await expect(page.getByRole('combobox', { name: /கடை|Shop/ })).toHaveCount(0); // one shop: no switcher

      // The account started in the sign-up language; a toggle updates the account preference.
      const me = async () => ((await (await page.request.get('/api/v1/auth/me')).json()) as { user: { preferredLanguage: string } }).user.preferredLanguage;
      expect(await me()).toBe(lang);
      await page.getByRole('button', { name: t('common.language'), exact: true }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(tOther('dashboard.title'));
      await expect.poll(me).toBe(other);
      await page.getByRole('button', { name: tOther('common.language'), exact: true }).click();
      await expect.poll(me).toBe(lang);

      // Signed in: the root address follows the language chosen on this device, and the introduction offers the way back to the shop.
      await page.goto('/');
      await expectPath(page, home);
      await hydrated(page);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(e('entry.hero.title'));
      await page.getByRole('banner').getByRole('link', { name: e('entry.nav.myShop'), exact: true }).click();
      await expectPath(page, '/app');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('dashboard.title'));
      expect(await me()).toBe(lang);

      // Keep this signed-in state for the scenarios below.
      await page.context().storageState({ path: ownerState });
    });

    test('the owner adds a cashier with a counter PIN; the cashier sees only their part', async ({ page }) => {
      await signIn(page);
      await page.getByRole('link', { name: t('nav.users'), exact: true }).click();
      await expectPath(page, '/app/users');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('users.title'));
      const ownerRow = page.getByRole('row').filter({ hasText: owner[lang] });
      await expect(ownerRow).toContainText(t('role.owner'));
      await expect(ownerRow).toContainText(t('users.you'));

      // Add a cashier by phone.
      await page.getByRole('button', { name: t('users.add'), exact: true }).click();
      await page.getByLabel(t('users.name'), { exact: true }).fill(cashierName);
      await page.getByLabel(t('users.phone'), { exact: true }).fill(cashierPhone);
      await page.getByLabel(t('users.role'), { exact: true }).selectOption('cashier');
      await page.getByRole('button', { name: t('common.create'), exact: true }).click();
      const cashierRow = page.getByRole('row').filter({ hasText: cashierName });
      await expect(cashierRow).toContainText(t('users.status.active'));
      await expect(cashierRow.getByRole('combobox', { name: t('users.role') })).toHaveValue('cashier');
      await expect(cashierRow).toContainText(t('users.pinNotSet'));

      // Generate a PIN: shown once, then the row says it is set.
      await cashierRow.getByRole('button', { name: t('users.generatePin'), exact: true }).click();
      await cashierRow.getByRole('button', { name: t('users.generatePin'), exact: true }).click();
      const pinCard = page.locator('.pin-card__code');
      await expect(pinCard).toHaveText(/^[0-9]{6}$/);
      await expect(page.locator('.pin-card__help')).toContainText(cashierName);
      await expect(cashierRow).toContainText(t('users.pinSet'));
      await page.screenshot({ path: test.info().outputPath(`07-people-${lang}.png`), fullPage: true });

      // A sign-out that does not reach the server is no sign-out, and is said (ISS-085).
      await page.route('**/api/v1/auth/logout', (route) => route.abort('connectionreset'), { times: 1 });
      await page.getByRole('button', { name: t('common.signOut'), exact: true }).click();
      await expect(page.getByTestId('still-signed-in')).toHaveText(t('lost.stillSignedIn'));
      await page.reload();
      await expectPath(page, '/app/users');

      // The cashier signs in: dashboard, no People, and the People address sends them home.
      await page.getByRole('button', { name: t('common.signOut'), exact: true }).click();
      await expectPath(page, '/sign-in');
      await signIn(page, cashierPhone);
      await expectPath(page, '/app');
      await expect(page.locator('.shell__orgname')).toHaveText(shopName(lang));
      await expect(page.getByRole('link', { name: t('nav.users'), exact: true })).toHaveCount(0);
      await page.goto('/app/users');
      await expectPath(page, '/app');
      await page.getByRole('button', { name: t('common.signOut'), exact: true }).click();
    });

    test.describe('with the owner signed in', () => {
      test.use({ storageState: ownerState });

      test('the owner adds a product in both languages and imports the sample file', async ({ page }) => {
        await page.goto('/app');
        await page.getByRole('link', { name: t('nav.products'), exact: true }).click();
        await expectPath(page, '/app/products');
        await expect(page.getByText(t('products.empty'), { exact: true })).toBeVisible();

        await page.getByRole('button', { name: t('products.add'), exact: true }).click();
        await page.getByLabel(t('products.name'), { exact: true }).fill('Ponni Rice');
        await page.getByLabel(t('products.nameTa'), { exact: true }).fill('பொன்னி அரிசி');
        await page.getByLabel(t('products.unit'), { exact: true }).selectOption('KG');
        await page.getByLabel(t('products.taxClass'), { exact: true }).selectOption('GST5');
        await page.getByLabel(t('products.mrp'), { exact: true }).fill('65');
        // Above the MRP: refused, and said at the field in the reader's language.
        await page.getByLabel(t('products.price'), { exact: true }).fill('65.50');
        await page.getByRole('button', { name: t('products.save'), exact: true }).click();
        await expect(page.locator('.ws-error').filter({ hasText: t('products.error.ABOVE_MRP') })).toBeVisible();
        // Any other refused field as well: the API's sentence and the field's name, in the reader's language.
        await page.getByLabel(t('products.price'), { exact: true }).fill('62.505');
        await page.getByRole('button', { name: t('products.save'), exact: true }).click();
        const priceSaid = { ta: 'இது தேவை: ரூபாயில், இரண்டு தசம இடம் வரை.', en: 'Required, rupees with up to two decimals' }[lang];
        await expect(page.locator('.ws-error').filter({ hasText: priceSaid })).toBeVisible();
        await expect(page.locator('.ws-banner--error')).toHaveText(`${{ ta: 'விற்பனை விலை', en: 'Selling price' }[lang]}: ${priceSaid}`);
        await page.getByLabel(t('products.price'), { exact: true }).fill('62.50');
        await page.getByLabel(t('products.barcode'), { exact: true }).fill('8901030895470');
        await page.getByLabel(t('products.loose'), { exact: true }).check();
        await page.getByRole('button', { name: t('products.save'), exact: true }).click();
        const rice = page.getByRole('row').filter({ hasText: 'பொன்னி அரிசி' });
        await expect(rice).toContainText('Ponni Rice');
        await expect(rice).toContainText('5%');
        await expect(rice).toContainText('₹62.50');

        // Found by a Tamil prefix.
        await page.getByLabel(t('products.search'), { exact: true }).fill('பொன்');
        await expect(page.getByRole('row').filter({ hasText: 'Ponni Rice' })).toHaveCount(1);
        await page.screenshot({ path: test.info().outputPath(`08-products-${lang}.png`), fullPage: true });

        // The sample file: check, then import.
        await page.getByRole('link', { name: t('products.import'), exact: true }).click();
        await expectPath(page, '/app/products/import');
        await page.getByLabel(t('import.choose'), { exact: true }).setInputFiles(samplePath);
        await expect(page.getByText(t('import.rows', { count: 8 }), { exact: true })).toBeVisible();
        await page.getByRole('button', { name: t('import.check'), exact: true }).click();
        await expect(page.getByText(t('import.ok', { count: 8 }), { exact: true })).toBeVisible();
        await page.getByRole('button', { name: t('import.run'), exact: true }).click();
        await expect(page.getByText(t('import.done', { created: 8, updated: 0 }), { exact: true })).toBeVisible();
        await page.screenshot({ path: test.info().outputPath(`09-import-${lang}.png`), fullPage: true });

        // Imported items are searchable in Tamil too (the page's own back link, not the nav entry of the same name).
        await page.getByRole('main').getByRole('link', { name: t('products.title'), exact: true }).click();
        // The whole list, as the introduction page shows it: scripts/design/entry-screens.mjs makes its picture from this.
        await expect(page.getByRole('row').filter({ hasText: 'Toor Dal' })).toHaveCount(1);
        await page.screenshot({ path: test.info().outputPath(`entry-products-${lang}.png`) });
        await page.getByLabel(t('products.search'), { exact: true }).fill('பருப்பு');
        await expect(page.getByRole('row').filter({ hasText: 'Toor Dal' })).toHaveCount(1);
      });

      test('the owner writes the shop’s website, chooses items, looks at it and publishes it; a visitor reads it in both languages (ADR-049)', async ({ page }) => {
        const slug = `kadai-${lang}-${stamp}`;
        await page.goto('/app/website');
        await expect(page.getByTestId('site-state')).toHaveText(t('website.state.none'));
        const frame = page.frameLocator('iframe');
        // Before a word is written there is already a page to look at, with the shop's name.
        await expect(frame.getByRole('heading', { level: 1 })).not.toBeEmpty();

        // A phone number typed wrongly is named and nothing is lost.
        await page.getByLabel(t('website.address'), { exact: true }).fill(slug);
        await page.getByLabel(t('website.aboutTa'), { exact: true }).fill('தினமும் புதிய மளிகைப் பொருட்கள்.\nவீட்டுத் தேவை எல்லாம் ஒரே இடத்தில்.');
        await page.getByLabel(t('website.aboutEn'), { exact: true }).fill('Fresh groceries every day.\n<b>Everything</b> for the home.');
        await page.getByLabel(t('website.placeEn'), { exact: true }).fill('12 Main Road\nMadurai 625001');
        await page.getByLabel(t('website.placeTa'), { exact: true }).fill('12 மெயின் ரோடு\nமதுரை 625001');
        await page.getByLabel(t('website.phone'), { exact: true }).fill('04522345678');
        await page.getByLabel(t('website.whatsapp'), { exact: true }).fill('12345');
        await page.getByRole('button', { name: t('website.save'), exact: true }).click();
        await expect(page.getByRole('alert')).toContainText(t('website.whatsapp'));
        await expect(page.getByLabel(t('website.whatsapp'), { exact: true })).toHaveAttribute('aria-invalid', 'true');
        await page.getByLabel(t('website.whatsapp'), { exact: true }).fill('98765 43210');
        // What the law asks of a site that takes orders, all but one of it (ADR-061).
        for (const [field, text] of [['legalName', 'Murugan & Sons'], ['email', 'shop@example.in'], ['fssai', '10012345678901'], ['officerName', 'அன்பு'], ['officerRole', 'Owner'], ['officerPhone', '98765 00000'], ['returnsTa', '3 நாட்களுக்குள், பில்லுடன்.']] as const) {
          if (field !== 'email') await page.getByLabel(t(`website.${field}`), { exact: true }).fill(text);
        }
        const sunday = page.getByRole('group', { name: t('website.day6') });
        await sunday.getByRole('checkbox').uncheck();
        await expect(sunday.getByLabel(t('website.from'))).toHaveCount(0);
        const publish = page.getByRole('button', { name: t('website.publish'), exact: true });
        await expect(publish).toBeDisabled();
        await page.getByRole('button', { name: t('website.save'), exact: true }).click();
        await expect(page.getByText(t('website.saved'), { exact: true })).toBeVisible();

        // Items: all, then one of them off again. Each choice is kept at once.
        await page.getByRole('button', { name: t('website.showAll') }).click();
        const ticks = page.locator('.items').getByRole('checkbox');
        await expect(ticks.first()).toBeChecked();
        const off = (await page.locator('.items li').first().locator('label span').innerText()).trim();
        await ticks.first().uncheck();
        await expect(page.getByTestId('site-items')).not.toContainText(t('website.itemsCount', { shown: 0, all: 0 }));
        await expect(frame.getByText('₹').first()).toBeVisible();
        await expect(frame.getByText(off, { exact: true })).toHaveCount(0);
        // Goods the law keeps off: named with the reason, and not to be ticked (ADR-050).
        await page.route('**/api/v1/site/items?**', async (route) => {
          const response = await route.fetch(), found = (await response.json()) as { items: object[] };
          await route.fulfill({ response, json: { ...found, items: [{ id: '00000000-0000-4000-8000-000000000001', name: 'Cigarettes', nameTa: 'சிகரெட்', price: 10, shown: false, keptOff: 'tobacco' }, ...found.items] } });
        });
        await page.getByLabel(t('website.find'), { exact: true }).fill(' ');
        const shut = page.locator('.items li', { hasText: t('website.off.tobacco') });
        await expect(shut.getByRole('checkbox')).toBeDisabled();
        await shut.scrollIntoViewIfNeeded();
        await page.locator('.items').screenshot({ path: test.info().outputPath(`65-website-kept-off-${lang}.png`) });
        await page.unroute('**/api/v1/site/items?**');
        await page.getByLabel(t('website.find'), { exact: true }).fill('');
        await expect(shut).toHaveCount(0);
        // Pictures: made smaller here, and once more on the server. What is no picture is said and changes nothing.
        const file = page.getByTestId('site-file');
        const choose = async (button: Locator, what: Parameters<Locator['setInputFiles']>[0]) => {
          const asked = page.waitForEvent('filechooser');
          await button.click();
          await asked;
          await file.setInputFiles(what);
        };
        const photo = path.join(workspaceRoot, 'apps/admin-web/public/brand/share-en.png');
        const shopPhoto = page.getByRole('button', { name: t('website.photoChoose'), exact: true });
        await choose(shopPhoto, { name: 'photo.heic', mimeType: 'image/heic', buffer: Buffer.from('not a picture') });
        await expect(page.getByRole('alert')).toHaveText(t('website.error.PICTURE_UNKNOWN'));
        const sending = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/site/picture'));
        await choose(shopPhoto, photo);
        expect((await sending).headers()['content-type']).toBe('image/jpeg');
        await expect(page.getByTestId('site-photo')).toBeVisible();
        // In its own shape.
        expect(await page.getByTestId('site-photo').evaluate((el: HTMLImageElement) => Math.abs(el.clientWidth / el.clientHeight - el.naturalWidth / el.naturalHeight))).toBeLessThan(0.02);
        await expect(frame.locator('img.photo')).toBeVisible();
        // Two pictures for an item; the second put first, both on a page of its own (ADR-054).
        const second = page.locator('.items > li').nth(1);
        await second.getByRole('button', { name: t('website.pictures') }).click();
        const laid = second.locator('.gallery figure');
        await choose(second.getByRole('button', { name: t('website.photoChoose'), exact: true }), photo);
        await expect(laid).toHaveCount(1);
        await choose(second.getByRole('button', { name: t('website.photoChoose'), exact: true }), photo.replace('-en', '-ta'));
        await expect(laid).toHaveCount(2);
        const added = await laid.nth(1).locator('img').getAttribute('src');
        await laid.nth(1).getByRole('button', { name: t('website.pictureMakeFirst') }).click();
        await expect(laid.first().locator('img')).toHaveAttribute('src', added as string);
        await expect(frame.locator('li img')).toHaveCount(1);
        await page.locator('.items').screenshot({ path: test.info().outputPath(`67-website-gallery-${lang}.png`) });
        // The preview is styled under this page's own policy, and what was typed as markup is words.
        expect(await frame.locator('.act.main').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(11, 95, 88)');
        await page.getByRole('button', { name: 'English', exact: true }).last().click();
        await expect(frame.getByText('<b>Everything</b> for the home.')).toBeVisible();
        await page.locator('iframe').screenshot({ path: test.info().outputPath(`63a-website-preview-${lang}.png`) });
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: test.info().outputPath(`63-website-${lang}.png`), fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await expectNoSidewaysScroll(page);
        await page.screenshot({ path: test.info().outputPath(`63b-website-phone-${lang}.png`), fullPage: true });
        await page.setViewportSize({ width: 1280, height: 800 });

        await publish.click();
        await expect(page.getByTestId('site-state')).toHaveText(t('website.state.live'));
        await expect(page.getByRole('link', { name: `${slug}.sites.test` })).toBeVisible();

        // A visitor: the host leads to the shop, as the gateway passes it on.
        const visitor = await page.context().browser()!.newContext({ viewport: { width: 390, height: 844 } });
        try {
          const site = await visitor.newPage();
          const blocked: string[] = [];
          site.on('console', (m) => void (m.type() === 'error' && blocked.push(m.text())));
          let led = '';
          await site.route(`https://${slug}.sites.test/**`, async (route) => {
            const answer = await page.request.fetch(`http://127.0.0.1:3090${new URL(route.request().url()).pathname}`, { method: route.request().method(), data: route.request().postDataBuffer() ?? undefined, maxRedirects: 0, headers: { host: `${slug}.sites.test`, ...(route.request().method() === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) } });
            // A browser asks for where it is led to without coming through here again: the scenario goes there itself.
            led = answer.headers()['location'] ?? '';
            if (answer.status() === 303) return route.fulfill({ status: 204 });
            await route.fulfill({ status: answer.status(), headers: answer.headers(), body: await answer.body() });
          });
          const answer = await site.goto(`https://${slug}.sites.test/`);
          expect(answer?.status()).toBe(200);
          const first = (await site.locator('html').getAttribute('lang')) as Lang;
          for (const spoken of [first, first === 'ta' ? 'en' : 'ta'] as const) {
            await expect(site.locator('html')).toHaveAttribute('lang', spoken);
            await expect(site.locator('tr.now')).toHaveCount(1);
            await expect(site.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/919876543210\?text=/);
            await expect(site.getByText(off, { exact: true })).toHaveCount(0);
            await site.locator('li img').scrollIntoViewIfNeeded();
            for (const img of await site.locator('img').all()) await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(100);
            await site.evaluate(() => window.scrollTo(0, 0));
            await expectNoSidewaysScroll(site);
            await site.screenshot({ path: test.info().outputPath(`64-shop-site-phone-${spoken}.png`), fullPage: true });
            await site.setViewportSize({ width: 1280, height: 800 });
            await site.screenshot({ path: test.info().outputPath(`64b-shop-site-${spoken}.png`), fullPage: true });
            await site.setViewportSize({ width: 390, height: 844 });
            if (spoken === first) await site.getByRole('link', { name: first === 'ta' ? 'English' : 'தமிழ்' }).click();
          }
          await site.locator('li a.own').click();
          await expect(site.locator('.pics img')).toHaveCount(2);
          for (const img of await site.locator('.pics img').all()) {
            await img.scrollIntoViewIfNeeded();
            await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(300);
          }
          await expectNoSidewaysScroll(site);
          await site.screenshot({ path: test.info().outputPath(`68-shop-item-${lang}.png`), fullPage: true });
          expect(blocked).toEqual([]);

          // The shop takes orders: a visitor orders without an account, the shop takes it, the visitor sees so (ADR-055).
          const side = page.getByRole('navigation');
          await side.getByRole('link', { name: t('nav.orders'), exact: true }).click();
          await expect(page.getByTestId('orders-open')).toHaveText(t('orders.isShut'));
          // Not before the published site says all the law asks for: what is missing is named.
          await expect(page.getByTestId('orders-owed')).toContainText(t('website.email'));
          await expect(page.getByRole('button', { name: t('orders.open'), exact: true })).toBeDisabled();
          await page.screenshot({ path: test.info().outputPath(`71-orders-owed-${lang}.png`), fullPage: true });
          await page.getByTestId('orders-owed').getByRole('link').click();
          await page.getByLabel(t('website.email'), { exact: true }).fill('shop@example.in');
          await page.getByRole('button', { name: t('website.save'), exact: true }).click();
          await page.getByRole('button', { name: t('website.publishAgain'), exact: true }).click();
          await expect(page.getByTestId('site-state')).toHaveText(t('website.state.live'));
          await side.getByRole('link', { name: t('nav.orders'), exact: true }).click();
          await page.getByRole('button', { name: t('orders.open'), exact: true }).click();
          await expect(page.getByTestId('orders-open')).toHaveText(t('orders.isOpen'));
          await site.goto(`https://${slug}.sites.test/`);
          await site.locator('a.act.main').click();
          await site.locator('input[type=number]').nth(0).fill('2');
          await site.locator('input[type=number]').nth(1).fill('1');
          await site.screenshot({ path: test.info().outputPath(`69-order-${lang}.png`), fullPage: true });
          await site.locator('button[value=look]').click();
          await site.locator('#name').fill('செல்வி');
          await site.locator('#phone').fill('98765 43210');
          await expectNoSidewaysScroll(site);
          await site.screenshot({ path: test.info().outputPath(`69b-order-look-${lang}.png`), fullPage: true });
          await site.locator('button[value=send]').click();
          await expect.poll(() => led).toMatch(/^\/(ta|en)\/order\/[0-9a-f]{32}$/);
          await site.goto(`https://${slug}.sites.test${led}`);
          await expect(site.locator('h1')).toContainText('1');
          await side.getByRole('link', { name: t('nav.dashboard'), exact: true }).click();
          await expect(page.getByTestId('orders-waiting')).toHaveText('1');
          await side.getByRole('link', { name: t('nav.orders'), exact: true }).click();
          const order = page.getByTestId('order');
          await expect(order).toContainText('செல்வி');
          await expect(order.getByRole('link', { name: '9876543210' })).toHaveAttribute('href', 'tel:+919876543210');
          await page.screenshot({ path: test.info().outputPath(`70-orders-${lang}.png`), fullPage: true });
          await order.getByRole('button', { name: t('orders.do.accepted'), exact: true }).click();
          await expect(order.getByText(t('orders.status.accepted'), { exact: true })).toBeVisible();
          await site.reload();
          await expect(site.locator('button[value=cancel]')).toHaveCount(0);
          await site.screenshot({ path: test.info().outputPath(`69c-order-stands-${lang}.png`), fullPage: true });
          await order.getByRole('button', { name: t('orders.do.done'), exact: true }).click();
          await expect(order).toHaveCount(0);

          // A complaint: written on the site, seen and answered by the shop, read where it was written (ADR-061).
          await site.goto(`https://${slug}.sites.test/${lang}/about`);
          await expect(site.getByText('Murugan & Sons')).toBeVisible();
          await expectNoSidewaysScroll(site);
          await site.screenshot({ path: test.info().outputPath(`72-about-${lang}.png`), fullPage: true });
          await site.locator('a.b').click();
          await site.locator('#message').fill('அரிசி ஈரமாக இருந்தது.');
          await site.locator('#order').fill('1');
          await site.locator('#name').fill('செல்வி');
          await site.locator('#phone').fill('98765 43210');
          await expectNoSidewaysScroll(site);
          await site.screenshot({ path: test.info().outputPath(`72b-complaint-${lang}.png`), fullPage: true });
          await site.locator('form button').click();
          await expect.poll(() => led).toMatch(/^\/(ta|en)\/complaint\/[0-9a-f]{32}$/);
          const told = `https://${slug}.sites.test${led}`;
          await site.goto(told);
          await expect(site.getByText('அரிசி ஈரமாக இருந்தது.')).toBeVisible();
          await side.getByRole('link', { name: t('nav.dashboard'), exact: true }).click();
          await expect(page.getByTestId('complaints-open')).toHaveText('1');
          await side.getByRole('link', { name: t('nav.complaints'), exact: true }).click();
          const complaint = page.getByTestId('complaint');
          await expect(complaint).toContainText('செல்வி');
          await complaint.getByRole('button', { name: t('complaints.markSeen'), exact: true }).click();
          await expect(complaint.getByText(t('complaints.isSeen'), { exact: true })).toBeVisible();
          await page.screenshot({ path: test.info().outputPath(`73-complaints-${lang}.png`), fullPage: true });
          await complaint.getByLabel(t('complaints.yourAnswer'), { exact: true }).fill('புதிய அரிசி தருகிறோம்.');
          await complaint.getByRole('button', { name: t('complaints.send'), exact: true }).click();
          await expect(complaint).toHaveCount(0);
          await site.goto(told);
          await expect(site.getByText('புதிய அரிசி தருகிறோம்.')).toBeVisible();
          await site.screenshot({ path: test.info().outputPath(`72c-complaint-answered-${lang}.png`), fullPage: true });
          await page.goto('/app/website');

          // Taken down by the platform: the owner reads why.
          await asOwner((db) => db.query(`UPDATE sites.site SET blocked_at = now(), blocked_reason = 'Pictures of other people.' WHERE org_id = (SELECT org_id FROM sites.address WHERE slug = $1)`, [slug]));
          await page.reload();
          await expect(page.getByTestId('site-state')).toHaveText(t('website.state.blocked'));
          await expect(page.getByTestId('site-blocked')).toContainText('Pictures of other people.');
          expect((await site.goto(`https://${slug}.sites.test/`))?.status()).toBe(404);
          await asOwner((db) => db.query(`UPDATE sites.site SET blocked_at = NULL, blocked_reason = NULL WHERE org_id = (SELECT org_id FROM sites.address WHERE slug = $1)`, [slug]));
          await page.reload();
          await expect(page.getByTestId('site-state')).toHaveText(t('website.state.live'));

          await page.getByRole('button', { name: t('website.unpublish') }).click();
          await page.getByRole('button', { name: t('website.unpublishYes') }).click();
          await expect(page.getByTestId('site-state')).toHaveText(t('website.state.none'));
          expect((await site.goto(`https://${slug}.sites.test/`))?.status()).toBe(404);
        } finally {
          await visitor.close();
        }
      });

      test('a line that is lost on the way leaves no empty page: it is said, and one press opens it (ISS-085)', async ({ page }) => {
        const once = async (url: string | RegExp) => page.route(url, (route) => route.abort('connectionreset'), { times: 1 });
        const nav = page.getByRole('link', { name: t('nav.stock'), exact: true });
        const lost = page.getByTestId('lost');
        // The first question to the server.
        await once('**/api/v1/auth/me');
        await page.goto('/app');
        await expect(lost).toContainText(t('lost.text'));
        await lost.getByRole('button', { name: t('lost.again'), exact: true }).click();
        await expect(nav).toBeVisible();
        // A part of the program, with the application open: the address wanted is the one that opens.
        await once(/\.js(\?|$)/);
        await nav.click();
        await expect(lost).toBeVisible();
        await lost.getByRole('button', { name: t('lost.again'), exact: true }).click();
        await expectPath(page, '/app/stock');
        await expect(page.getByRole('heading', { level: 1, name: t('nav.stock'), exact: true })).toBeVisible();
        // The program itself.
        await once(/\/main[^/]*\.js(\?|$)/);
        await page.goto('/app');
        const box = page.locator('#not-loaded');
        await expect(box).toBeVisible();
        await page.screenshot({ path: test.info().outputPath(`09-not-loaded-${lang}.png`) });
        await box.getByRole('button').click();
        await expect(nav).toBeVisible();
      });

      test('the owner records opening stock, wastage and a count; low and negative stock are visible', async ({ page }) => {
        await page.goto('/app');
        await page.getByRole('link', { name: t('nav.stock'), exact: true }).click();
        await expectPath(page, '/app/stock');

        // The imported dal (reorder level 5, nothing on hand) is low.
        const dal = page.getByRole('row').filter({ hasText: 'Toor Dal' }).first();
        await expect(dal).toContainText(t('stock.low'));

        // Opening stock 12 kg → OK.
        await dal.getByRole('button', { name: t('stock.adjust'), exact: true }).click();
        await page.getByLabel(t('stock.reason'), { exact: true }).selectOption('opening');
        await page.getByLabel(t('stock.quantity'), { exact: true }).fill('12');
        await page.getByRole('button', { name: t('stock.save'), exact: true }).click();
        await expect(dal.locator('.on-hand')).toHaveText('12');
        await expect(dal).toContainText(t('stock.ok'));

        // Wastage 1.5 → 10.5; a count of 10 → 10.
        await dal.getByRole('button', { name: t('stock.adjust'), exact: true }).click();
        await page.getByLabel(t('stock.reason'), { exact: true }).selectOption('wastage');
        await page.getByLabel(t('stock.quantity'), { exact: true }).fill('1.5');
        await page.getByRole('button', { name: t('stock.save'), exact: true }).click();
        await expect(dal.locator('.on-hand')).toHaveText('10.5');
        await dal.getByRole('button', { name: t('stock.adjust'), exact: true }).click();
        await page.getByLabel(t('stock.reason'), { exact: true }).selectOption('count');
        await page.getByLabel(t('stock.quantity'), { exact: true }).fill('10');
        await page.getByRole('button', { name: t('stock.save'), exact: true }).click();
        await expect(dal.locator('.on-hand')).toHaveText('10');

        // Blocking refuses a movement below zero; warning allows it and marks the item.
        await page.getByLabel(t('stock.negativeMode'), { exact: true }).selectOption('block');
        await dal.getByRole('button', { name: t('stock.adjust'), exact: true }).click();
        await page.getByLabel(t('stock.reason'), { exact: true }).selectOption('wastage');
        await page.getByLabel(t('stock.quantity'), { exact: true }).fill('100');
        await page.getByRole('button', { name: t('stock.save'), exact: true }).click();
        await expect(page.getByText(t('stock.error.negative'), { exact: true })).toBeVisible();
        await page.getByLabel(t('stock.negativeMode'), { exact: true }).selectOption('warn');
        await page.getByRole('button', { name: t('stock.save'), exact: true }).click();
        await expect(dal).toContainText(t('stock.negative'));
        await expect(dal.locator('.on-hand')).toHaveText('−90');

        // The ledger explains every change, newest first.
        await dal.getByRole('button', { name: t('stock.history'), exact: true }).click();
        const history = page.locator('table.history');
        await expect(history.getByRole('row')).toHaveCount(5); // header + 4 movements
        await expect(history).toContainText(t('stock.reason.opening'));
        await expect(history).toContainText('+12');
        await expect(history).toContainText('−100');
        await page.screenshot({ path: test.info().outputPath(`10-stock-${lang}.png`), fullPage: true });

        // The dashboard counts the items at or below their reorder level and the negative one.
        await page.getByRole('link', { name: t('nav.dashboard'), exact: true }).click();
        await expect(page.getByText(t('dashboard.lowStockCount', { count: 8 }), { exact: false })).toBeVisible();
        await expect(page.getByText(t('dashboard.negativeCount', { count: 1 }), { exact: false })).toBeVisible();
      });

      test('the owner adds a supplier, enters a bill that receives the stock, sends part of it back, pays, and cancels a bill typed wrongly', async ({ page }) => {
        const supplierName = typed.supplier;
        const riceName = typed.rice;
        const soapName = typed.soap;

        // A supplier, with what is already owed to them.
        await page.goto('/app');
        await page.getByRole('link', { name: t('nav.suppliers'), exact: true }).click();
        await expectPath(page, '/app/suppliers');
        await expect(page).toHaveTitle(`${t('nav.suppliers')} · Webshopify One`);
        await expect(page.getByText(t('suppliers.empty'), { exact: true })).toBeVisible();
        await page.getByRole('button', { name: t('suppliers.add'), exact: true }).click();
        await page.getByLabel(t('suppliers.name'), { exact: true }).fill('Sri Balaji Agencies');
        await page.getByLabel(t('suppliers.nameTa'), { exact: true }).fill('ஸ்ரீ பாலாஜி ஏஜென்சீஸ்');
        await page.getByLabel(t('suppliers.phone'), { exact: true }).fill('044 2345 6789');
        await page.getByLabel(t('suppliers.gstScheme'), { exact: true }).selectOption('regular');
        // A GSTIN that cannot be one is refused at its field.
        const gstin = page.getByLabel(t('setup.gstin'), { exact: true });
        await gstin.fill('33AABCB1234');
        await page.getByRole('button', { name: t('suppliers.save'), exact: true }).click();
        await expect(gstin).toHaveAttribute('aria-invalid', 'true');
        await gstin.fill('33AABCB1234D1Z9');
        await page.getByLabel(t('suppliers.terms'), { exact: true }).fill('15');
        await page.getByLabel(t('suppliers.opening'), { exact: true }).fill('1000');
        await page.getByRole('button', { name: t('suppliers.save'), exact: true }).click();
        await expect(page.getByText(t('suppliers.saved'), { exact: true })).toBeVisible();
        const supplierRow = page.getByRole('row').filter({ hasText: supplierName });
        await expect(supplierRow).toContainText('₹1,000.00');

        // The supplier's bill: two items, one with a batch and an expiry date.
        await page.getByRole('link', { name: t('nav.purchases'), exact: true }).click();
        await expect(page.getByText(t('purchases.empty'), { exact: true })).toBeVisible();
        await page.getByRole('link', { name: t('purchases.new'), exact: true }).click();
        await expectPath(page, '/app/purchases/new');
        await page.getByLabel(t('purchases.supplier'), { exact: true }).selectOption({ label: supplierName });
        // A regular GST supplier's bill carries tax lines.
        await expect(page.getByLabel(t('purchases.treatment'), { exact: true })).toHaveValue('gst');
        await page.getByLabel(t('purchases.invoiceNo'), { exact: true }).fill('INV-101');
        const addItem = async (query: string, name: string) => {
          await page.getByLabel(t('purchases.addItem'), { exact: true }).fill(query);
          await page.getByRole('button', { name: `${t('purchases.add')}: ${name}`, exact: true }).click();
        };
        const field = (key: string, name: string) => page.getByLabel(`${t(key)}: ${name}`, { exact: true });
        await addItem('Ponni', riceName);
        // The person goes on typing in the new line's quantity.
        await expect(field('purchases.qty', riceName)).toBeFocused();
        await field('purchases.qty', riceName).fill('10');
        await field('purchases.rate', riceName).fill('52.50');
        await field('purchases.batch', riceName).fill('R-01');
        await field('purchases.expiry', riceName).fill('2028-06-30');
        await addItem('Bath Soap', soapName);
        await field('purchases.qty', soapName).fill('24');
        await field('purchases.rate', soapName).fill('20');
        await field('purchases.discount', soapName).fill('12');

        // The amounts come from the API as the person types: 5% on the rice, 18% on the soap after its discount.
        await expect(page.getByRole('row').filter({ hasText: riceName })).toContainText('₹551.26');
        await expect(page.getByRole('row').filter({ hasText: soapName })).toContainText('₹552.24');
        await expect(page.getByTestId('grand-total')).toHaveText('₹1,103.50');
        await page.getByLabel(t('purchases.roundOff'), { exact: true }).fill('0.5');
        await expect(page.getByTestId('grand-total')).toHaveText('₹1,104.00');
        // Soap is counted in pieces: half a piece is refused where it was typed.
        await field('purchases.qty', soapName).fill('24.5');
        await expect(field('purchases.qty', soapName)).toHaveAttribute('aria-invalid', 'true');
        await field('purchases.qty', soapName).fill('24');
        await expect(field('purchases.qty', soapName)).not.toHaveAttribute('aria-invalid', 'true');
        await expect(page.getByTestId('grand-total')).toHaveText('₹1,104.00');
        // Every column of the bill's lines is on screen at desktop width: the line totals are not pushed out of sight.
        expect(await page.locator('.ws-table-wrap', { has: page.locator('table.lines') }).evaluate((el) => el.scrollWidth - el.clientWidth), 'the lines table scrolls sideways').toBeLessThanOrEqual(1);
        await page.screenshot({ path: test.info().outputPath(`16-purchase-new-${lang}.png`), fullPage: true });
        await page.getByRole('button', { name: t('purchases.save'), exact: true }).click();

        // Saved: the bill, with its batch; nothing on it can be edited.
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${supplierName} · INV-101`);
        await expect(page.getByText(t('purchases.saved'), { exact: true })).toBeVisible();
        await expect(page.locator('.totals__grand')).toContainText('₹1,104.00');
        const riceLine = page.getByRole('row').filter({ hasText: riceName });
        await expect(riceLine).toContainText('R-01');
        await expect(riceLine).toContainText('2028-06-30');

        // Four kilos go back: more than was bought is refused at the line.
        await page.getByRole('button', { name: t('returns.start'), exact: true }).click();
        const back = page.getByLabel(`${t('returns.qty')}: ${riceName}`, { exact: true });
        await back.fill('11');
        await page.getByRole('button', { name: t('returns.save'), exact: true }).click();
        await expect(back).toHaveAttribute('aria-invalid', 'true');
        await back.fill('4');
        await page.getByLabel(t('returns.reference'), { exact: true }).fill('DN-1');
        await page.getByLabel(t('returns.reason'), { exact: true }).fill(typed.damp);
        await page.getByRole('button', { name: t('returns.save'), exact: true }).click();
        await expect(page.getByText(t('returns.saved'), { exact: true })).toBeVisible();
        await expect(page.locator('ul.returns')).toContainText('DN-1');
        await expect(page.locator('ul.returns')).toContainText('₹220.50');
        await expect(riceLine).toContainText(`${t('purchases.returned')} 4`);
        await page.screenshot({ path: test.info().outputPath(`17-purchase-${lang}.png`), fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await expectNoSidewaysScroll(page);
        await page.setViewportSize({ width: 1280, height: 800 });

        // The stock ledger tells both: the purchase and what went back.
        await page.getByRole('link', { name: t('nav.stock'), exact: true }).click();
        await page.getByRole('row').filter({ hasText: riceName }).getByRole('button', { name: t('stock.history'), exact: true }).click();
        const stockHistory = page.locator('table.history');
        await expect(stockHistory).toContainText(t('stock.reason.purchase_return'));
        await expect(stockHistory).toContainText('−4');
        await expect(stockHistory).toContainText('+10');

        // The list of purchases shows the bill and what was returned.
        await page.getByRole('link', { name: t('nav.purchases'), exact: true }).click();
        const billRow = page.getByRole('row').filter({ hasText: 'INV-101' });
        await expect(billRow).toContainText('₹1,104.00');
        await expect(billRow).toContainText('₹220.50');

        // What is owed: the opening balance and the bill, less the return; then a payment.
        await page.getByRole('link', { name: t('nav.suppliers'), exact: true }).click();
        await expect(supplierRow).toContainText('₹1,883.50');
        await supplierRow.getByRole('button', { name: t('suppliers.pay'), exact: true }).click();
        const amount = page.getByLabel(t('payment.amount'), { exact: true });
        await expect(amount).toHaveValue('1883.5');
        await amount.fill('500');
        await page.getByLabel(t('payment.mode'), { exact: true }).selectOption('upi');
        await page.getByLabel(t('payment.reference'), { exact: true }).fill('UPI 4471');
        await page.getByRole('button', { name: t('payment.save'), exact: true }).click();
        await expect(page.getByText(t('payment.saved'), { exact: true })).toBeVisible();
        await expect(supplierRow).toContainText('₹1,383.50');
        await supplierRow.getByRole('button', { name: t('suppliers.statement'), exact: true }).click();
        const statement = page.locator('table.statement');
        await expect(statement.getByRole('row')).toHaveCount(5); // header, opening balance, bill, return, payment
        await expect(statement).toContainText(t('ledger.type.return'));
        await expect(statement.getByRole('row').last()).toContainText('₹1,383.50');

        // ---- a bill typed wrongly (500 for 50) is cancelled, never edited ----
        await page.getByRole('link', { name: t('nav.purchases'), exact: true }).click();
        await page.getByRole('link', { name: t('purchases.new'), exact: true }).click();
        await page.getByLabel(t('purchases.supplier'), { exact: true }).selectOption({ label: supplierName });
        await page.getByLabel(t('purchases.invoiceNo'), { exact: true }).fill('INV-102');
        await addItem('Bath Soap', soapName);
        await field('purchases.qty', soapName).fill('500');
        await field('purchases.rate', soapName).fill('20');
        await expect(page.getByTestId('grand-total')).toHaveText('₹11,800.00');
        await page.getByRole('button', { name: t('purchases.save'), exact: true }).click();
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${supplierName} · INV-102`);
        await page.getByRole('button', { name: t('purchases.cancel'), exact: true }).click();
        const why = page.getByLabel(t('purchases.cancel.reason'), { exact: true });
        await expect(why).toBeFocused();
        // It waits for a reason, and says what cancelling does.
        const confirm = page.getByRole('button', { name: t('purchases.cancel.confirm'), exact: true });
        await expect(confirm).toBeDisabled();
        await expect(page.getByText(t('purchases.cancel.help'), { exact: true })).toBeVisible();
        const whyText = typed.why;
        await why.fill(whyText);
        await page.screenshot({ path: test.info().outputPath(`18-purchase-cancel-${lang}.png`), fullPage: true });
        await confirm.click();
        await expect(page.getByText(t('purchases.cancel.done'), { exact: true })).toBeVisible();
        await expect(page.getByTestId('cancelled')).toContainText(t('purchases.cancelled'));
        await expect(page.getByTestId('cancelled')).toContainText(whyText);
        // Nothing more can be done with a cancelled bill.
        await expect(page.getByRole('button', { name: t('returns.start'), exact: true })).toHaveCount(0);
        await expect(page.getByRole('button', { name: t('purchases.cancel'), exact: true })).toHaveCount(0);
        await page.screenshot({ path: test.info().outputPath(`19-purchase-cancelled-${lang}.png`), fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await expectNoSidewaysScroll(page);
        await page.setViewportSize({ width: 1280, height: 800 });

        // The list marks it; the stock ledger shows the goods going out again under its own name.
        await page.getByRole('link', { name: t('nav.purchases'), exact: true }).click();
        await expect(page.getByRole('row').filter({ hasText: 'INV-102' })).toContainText(t('purchases.cancelled'));
        await page.screenshot({ path: test.info().outputPath(`20-purchases-${lang}.png`), fullPage: true });
        await page.getByRole('link', { name: t('nav.stock'), exact: true }).click();
        await page.getByRole('row').filter({ hasText: soapName }).getByRole('button', { name: t('stock.history'), exact: true }).click();
        await expect(page.locator('table.history')).toContainText(t('stock.reason.purchase_cancelled'));
        await expect(page.locator('table.history')).toContainText('−500');
        // The history shows the shop's own clock (India), not the server's.
        const clock = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
        await expect(page.locator('table.history tbody tr').first()).toContainText(clock);

        // What is owed is what it was before the mistake; the statement keeps both rows.
        await page.getByRole('link', { name: t('nav.suppliers'), exact: true }).click();
        await expect(supplierRow).toContainText('₹1,383.50');
        await supplierRow.getByRole('button', { name: t('suppliers.statement'), exact: true }).click();
        await expect(statement.getByRole('row')).toHaveCount(7); // header, opening balance, bill, return, payment, bill, cancellation
        await expect(statement).toContainText(t('ledger.type.cancellation'));

        // The owner corrects a balance with a row of its own that says why.
        await page.getByRole('button', { name: t('ledger.adjust'), exact: true }).click();
        await page.getByLabel(t('payment.amount'), { exact: true }).fill('3.50');
        await page.getByLabel(t('ledger.adjust.note'), { exact: true }).fill(typed.waived);
        await page.getByRole('button', { name: t('ledger.adjust.save'), exact: true }).click();
        await expect(page.getByText(t('ledger.adjust.saved'), { exact: true })).toBeVisible();
        await expect(supplierRow).toContainText('₹1,380.00');
        await expect(statement.getByRole('row')).toHaveCount(8);
        await expect(statement.getByRole('row').last()).toContainText('₹1,380.00');
        await page.screenshot({ path: test.info().outputPath(`15-suppliers-${lang}.png`), fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await expectNoSidewaysScroll(page);
        await page.setViewportSize({ width: 1280, height: 800 });
      });

      test('the owner keeps an item by batch: a bill brings two batches, stock shows them first-expiring first, and the one past its date is written off from the expiry list', async ({ page }) => {
        const teaName = typed.tea;
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
        const dayFrom = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

        // "Kept by batch" came with the sample file for the tea, and is a switch on any product.
        await page.goto('/app');
        await page.getByRole('link', { name: t('nav.products'), exact: true }).click();
        const teaProduct = page.getByRole('row').filter({ hasText: 'Tea 250 g' });
        await expect(teaProduct).toContainText(t('products.byBatch'));
        const paste = page.getByRole('row').filter({ hasText: 'Toothpaste 150 g' });
        await expect(paste).not.toContainText(t('products.byBatch'));
        await paste.getByRole('button', { name: t('products.edit'), exact: true }).click();
        await expect(page.getByText(t('products.trackBatchesHelp'), { exact: true })).toBeVisible();
        await page.getByLabel(t('products.trackBatches'), { exact: true }).check();
        await page.getByRole('button', { name: t('products.save'), exact: true }).click();
        await expect(paste).toContainText(t('products.byBatch'));
        expect(await page.locator('.ws-table-wrap').evaluate((el) => el.scrollWidth - el.clientWidth), 'the product list scrolls sideways').toBeLessThanOrEqual(1);

        // One delivery, two batches of the same tea: one already past its date, one with ten days left.
        await page.getByRole('link', { name: t('nav.purchases'), exact: true }).click();
        await page.getByRole('link', { name: t('purchases.new'), exact: true }).click();
        await page.getByLabel(t('purchases.supplier'), { exact: true }).selectOption({ label: typed.supplier });
        await page.getByLabel(t('purchases.invoiceNo'), { exact: true }).fill('INV-201');
        const addTea = async () => {
          await page.getByLabel(t('purchases.addItem'), { exact: true }).fill('Tea');
          await page.getByRole('button', { name: `${t('purchases.add')}: ${teaName}`, exact: true }).click();
        };
        const field = (key: string) => page.getByLabel(`${t(key)}: ${teaName}`, { exact: true });
        await addTea();
        await field('purchases.qty').fill('6');
        // An item kept by batch cannot be received without its batch number: the field says so.
        await page.getByRole('button', { name: t('purchases.save'), exact: true }).click();
        await expect(field('purchases.batch')).toHaveAttribute('aria-invalid', 'true');
        await expect(page.getByText(t('purchases.error.batchRequired'), { exact: true })).toBeVisible();
        await expectPath(page, '/app/purchases/new');
        await field('purchases.batch').fill('T-OLD');
        await field('purchases.expiry').fill(dayFrom(-3));
        await addTea();
        // The same item again is a line of its own, and the person goes on typing in it.
        await expect(field('purchases.qty')).toHaveCount(2);
        await expect(field('purchases.qty').last()).toBeFocused();
        await field('purchases.qty').last().fill('12');
        await field('purchases.batch').last().fill('T-NEW');
        await field('purchases.expiry').last().fill(dayFrom(10));
        // Each line keeps what was typed into it.
        await expect(field('purchases.batch').first()).toHaveValue('T-OLD');
        await expect(field('purchases.qty').first()).toHaveValue('6');
        await page.getByRole('button', { name: t('purchases.save'), exact: true }).click();
        await expect(page.getByText(t('purchases.saved'), { exact: true })).toBeVisible();

        // Stock: the item says what is past its date and what is near it, and lists its batches first-expiring first.
        await page.getByRole('link', { name: t('nav.stock'), exact: true }).click();
        const tea = page.getByRole('row').filter({ hasText: 'Tea 250 g' }).first();
        await expect(tea.locator('.on-hand')).toHaveText('18');
        await expect(tea).toContainText(t('stock.expiredQty', { qty: '6' }));
        await expect(tea).toContainText(t('stock.expiringQty', { qty: '12' }));
        await tea.getByRole('button', { name: t('stock.batches'), exact: true }).click();
        const batches = page.locator('table.history');
        await expect(page.getByText(t('stock.firstExpiring'), { exact: true })).toBeVisible();
        await expect(batches.getByRole('row')).toHaveCount(3); // header and the two batches
        await expect(batches.getByRole('row').nth(1)).toContainText('T-OLD');
        await expect(batches.getByRole('row').nth(1)).toContainText(dayFrom(-3));
        await expect(batches.getByRole('row').nth(1)).toContainText(t('expiry.ago.many', { days: 3 }));
        await expect(batches.getByRole('row').nth(2)).toContainText('T-NEW');
        await expect(batches.getByRole('row').nth(2)).toContainText(t('expiry.in.many', { days: 10 }));
        // The pill for what is past its date is the red one.
        await expect(batches.getByRole('row').nth(1).locator('.ws-pill')).toHaveClass(/ws-pill--danger/);
        // With three actions and three marks on one row, the list still fits the page in both languages:
        // neither the item's name nor its buttons are pushed out of sight.
        const fits = async () =>
          expect(await page.locator('.ws-page > .ws-table-wrap').evaluate((el) => el.scrollWidth - el.clientWidth), 'the list scrolls sideways').toBeLessThanOrEqual(1);
        await fits();
        await page.screenshot({ path: test.info().outputPath(`21-stock-batches-${lang}.png`), fullPage: true });

        // An entry by hand names its batch: the form starts on the batch that expires first and offers a new one.
        await tea.getByRole('button', { name: t('stock.adjust'), exact: true }).click();
        const part = page.getByLabel(t('stock.batch'), { exact: true });
        await expect(part).toBeEnabled();
        await expect(part.locator('option')).toHaveCount(3); // the two batches and "new batch": no "item as a whole" for an item kept by batch
        await expect(part.locator('option:checked')).toContainText('T-OLD');
        await part.selectOption('new');
        await expect(page.getByText(t('stock.monthYearHint'), { exact: true })).toBeVisible();
        // A new batch comes in or is counted: throwing away is not offered for it.
        await expect(page.getByLabel(t('stock.reason'), { exact: true }).locator('option')).toHaveCount(3);
        await page.getByLabel(t('stock.reason'), { exact: true }).selectOption('opening');
        // Without a number the entry is refused in the person's language.
        await page.getByLabel(t('stock.quantity'), { exact: true }).fill('4');
        await page.getByLabel(t('stock.batchNo'), { exact: true }).fill('   ');
        await page.getByRole('button', { name: t('stock.save'), exact: true }).click();
        await expect(page.getByText(t('stock.error.batchNoNeeded'), { exact: true })).toBeVisible();
        await page.getByLabel(t('stock.batchNo'), { exact: true }).fill('T-OPEN');
        await page.getByLabel(t('stock.expiry'), { exact: true }).fill(dayFrom(60));
        await page.getByRole('button', { name: t('stock.save'), exact: true }).click();
        await expect(page.getByText(t('stock.savedBatch', { batch: 'T-OPEN', qty: '4' }), { exact: true })).toBeVisible();
        await expect(tea.locator('.on-hand')).toHaveText('22');
        await expect(page.locator('table.history').getByRole('row')).toHaveCount(4);
        await expect(page.locator('table.history').getByRole('row').nth(3)).toContainText('T-OPEN');

        // The dashboard says so on its first screen and leads to the list.
        await page.getByRole('link', { name: t('nav.dashboard'), exact: true }).click();
        const alarm = page.locator('.ws-banner--error');
        await expect(alarm).toContainText(t('dashboard.expired', { count: 1 }));
        await expect(alarm).toContainText(t('dashboard.expiring', { days: 30, count: 1 }));
        await alarm.getByRole('link', { name: t('dashboard.viewExpiry'), exact: true }).click();
        await expectPath(page, '/app/expiry');
        await expect(page).toHaveTitle(`${t('nav.expiry')} · Webshopify One`);

        // The expiry list: past its date first, then what is near it, each with what it cost.
        const rows = page.locator('table.ws-table > tbody > tr');
        await expect(rows).toHaveCount(2);
        await expect(rows.nth(0)).toContainText('T-OLD');
        await expect(rows.nth(0)).toContainText(teaName);
        await expect(rows.nth(0)).toContainText(t('expiry.ago.many', { days: 3 }));
        await expect(rows.nth(0)).toContainText(/₹[\d,]+\.\d{2}/);
        await expect(rows.nth(1)).toContainText('T-NEW');
        await expect(rows.nth(1)).toContainText(t('expiry.in.many', { days: 10 }));
        // Only what is past its date can be written off from here.
        await expect(rows.nth(1).getByRole('button', { name: t('expiry.writeOff'), exact: true })).toHaveCount(0);
        await expect(page.getByText(t('expiry.howCounted'), { exact: true })).toBeVisible();
        const expiredCard = page.locator('.stat').filter({ hasText: t('expiry.summary.expired') });
        await expect(expiredCard.locator('.stat__value')).toHaveText('1');
        await fits();
        await page.screenshot({ path: test.info().outputPath(`22-expiry-${lang}.png`), fullPage: true });

        // How far ahead to look is the person's choice; how early to be warned is the owner's setting.
        const ahead = page.getByLabel(t('expiry.window'), { exact: true });
        await expect(ahead).toHaveValue('30');
        await ahead.selectOption('90');
        await expect(rows).toHaveCount(3);
        await expect(rows.nth(2)).toContainText('T-OPEN');
        await ahead.selectOption('0');
        await expect(rows).toHaveCount(1);
        const warn = page.getByLabel(t('expiry.alertDays'), { exact: true });
        await warn.fill('0');
        await page.getByRole('button', { name: t('expiry.alertSave'), exact: true }).click();
        await expect(page.getByText(t('expiry.alertInvalid'), { exact: true })).toBeVisible();
        await warn.fill('7');
        await page.getByRole('button', { name: t('expiry.alertSave'), exact: true }).click();
        await expect(page.getByText(t('expiry.alertSaved', { period: t('expiry.day.many', { days: 7 }) }), { exact: true })).toBeVisible();
        await expect(ahead).toHaveValue('7');
        await expect(rows).toHaveCount(1); // ten days is no longer "near"
        await warn.fill('30');
        await page.getByRole('button', { name: t('expiry.alertSave'), exact: true }).click();
        await expect(rows).toHaveCount(2);

        // Writing off the batch past its date: asked once, then one entry that names it.
        await rows.nth(0).getByRole('button', { name: t('expiry.writeOff'), exact: true }).click();
        const question = page.locator('tr.detail');
        await expect(question).toContainText('T-OLD');
        await fits();
        await page.screenshot({ path: test.info().outputPath(`23-expiry-write-off-${lang}.png`), fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await expectNoSidewaysScroll(page);
        await page.setViewportSize({ width: 1280, height: 800 });
        await question.getByLabel(t('stock.note'), { exact: true }).fill(typed.past);
        await question.getByRole('button', { name: t('expiry.writeOffConfirm'), exact: true }).click();
        await expect(page.locator('.ws-banner--success')).toContainText('T-OLD');
        await expect(rows).toHaveCount(1);
        await expect(rows.nth(0)).toContainText('T-NEW');
        await expect(expiredCard.locator('.stat__value')).toHaveText('0');

        // Back on the stock page: six fewer, nothing past its date, and the history names the batch.
        await page.getByRole('link', { name: t('nav.stock'), exact: true }).click();
        await expect(tea.locator('.on-hand')).toHaveText('16');
        await expect(tea).not.toContainText(t('stock.expiredQty', { qty: '6' }));
        await tea.getByRole('button', { name: t('stock.history'), exact: true }).click();
        const written = page.locator('table.history tbody tr').first();
        await expect(written).toContainText(t('stock.reason.wastage'));
        await expect(written).toContainText('T-OLD');
        await expect(written).toContainText('−6');
        await page.setViewportSize({ width: 390, height: 844 });
        await expectNoSidewaysScroll(page);
        await page.setViewportSize({ width: 1280, height: 800 });
      });

      test('the owner counts a shelf: what is found is written down without seeing the records, the differences are looked at and posted once, and a count can be given up', async ({ page }) => {
        const teaName = typed.tea;
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
        const dayFrom = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
        const counted = (part: string) => page.getByLabel(`${t('counts.counted')}: ${teaName} · ${part}`, { exact: true });
        const row = (text: string) => page.getByRole('row').filter({ hasText: text });

        // Starting a count of one category.
        await page.goto('/app');
        await page.getByRole('link', { name: t('nav.counts'), exact: true }).click();
        await expectPath(page, '/app/counts');
        await expect(page).toHaveTitle(`${t('nav.counts')} · Webshopify One`);
        await expect(page.getByText(t('counts.empty'), { exact: true })).toBeVisible();
        await page.getByLabel(t('counts.name'), { exact: true }).fill(typed.rack);
        await page.getByLabel(t('counts.what'), { exact: true }).selectOption({ label: 'Beverages' });
        await page.getByRole('button', { name: t('counts.start'), exact: true }).click();
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${t('counts.no', { no: 1 })} · ${typed.rack}`);
        await expect(page.getByTestId('progress')).toHaveText(t('counts.progress', { counted: 0, items: 1 }));

        // The sheet asks for each batch of the tea, first-expiring first, and does not say what the records hold.
        await expect(page.getByText(t('counts.blind'), { exact: true })).toBeVisible();
        await expect(page.getByRole('columnheader', { name: t('counts.book'), exact: true })).toHaveCount(0);
        const fields = page.locator('input.qty[aria-label^="' + t('counts.counted') + ': ' + teaName + ' · T-"]');
        await expect(fields).toHaveCount(2);
        await expect(fields.first()).toHaveAttribute('aria-label', `${t('counts.counted')}: ${teaName} · T-NEW`);

        // What cannot be a count is said at the field, in the reader's language.
        await counted('T-NEW').fill('many');
        await counted('T-NEW').press('Enter');
        await expect(row('T-NEW')).toContainText(t('counts.error.quantity'));
        await counted('T-NEW').fill('11.5');
        await counted('T-NEW').press('Enter');
        await expect(row('T-NEW')).toContainText(t('stock.error.whole'));
        // Enter saves; so does moving on to the next field.
        await counted('T-NEW').fill('11');
        await counted('T-NEW').press('Enter');
        await expect(row('T-NEW')).toContainText(t('counts.saved'));
        await expect(page.getByTestId('progress')).toHaveText(t('counts.progress', { counted: 1, items: 1 }));
        await counted('T-OPEN').fill('4');
        await counted('T-OPEN').press('Tab');
        await expect(row('T-OPEN')).toContainText(t('counts.saved'));
        // A batch on the shelf that the sheet does not list is written down with its number and date.
        await page.getByLabel(`${t('stock.batchNo')}: ${teaName}`, { exact: true }).fill('T-FOUND');
        await page.getByLabel(`${t('stock.expiry')}: ${teaName}`, { exact: true }).fill(dayFrom(30));
        await page.getByLabel(`${t('counts.counted')}: ${teaName} · ${t('stock.newBatch')}`, { exact: true }).fill('2');
        await page.getByRole('button', { name: t('counts.writeDown'), exact: true }).click();
        await expect(counted('T-FOUND')).toHaveValue('2');

        // Whoever answers for the books asks to see the records and the differences.
        await page.getByLabel(t('counts.showBooks'), { exact: true }).check();
        await expect(page.getByRole('columnheader', { name: t('counts.book'), exact: true })).toBeVisible();
        await expect(row('T-NEW').locator('td').nth(2)).toHaveText('12');
        await expect(row('T-NEW').locator('td').nth(3)).toContainText('−1');
        await expect(row('T-FOUND').locator('td').nth(3)).toContainText('+2');
        await expect(row('T-OPEN').locator('td').nth(3)).toHaveText('0');
        await expect(page.getByTestId('differences')).toHaveText('2');
        await expect(page.getByText(`${t('counts.summary.less', { count: 1 })} · ${t('counts.summary.more', { count: 1 })}`, { exact: true })).toBeVisible();
        // The sheet fits the page with every column shown, in both languages.
        expect(await page.locator('.ws-page > .ws-table-wrap').evaluate((el) => el.scrollWidth - el.clientWidth), 'the count sheet scrolls sideways').toBeLessThanOrEqual(1);
        await page.screenshot({ path: test.info().outputPath(`24-count-sheet-${lang}.png`), fullPage: true });

        // Posting says what it will do, and is done once.
        await page.getByRole('button', { name: t('counts.post'), exact: true }).click();
        await expect(page.getByTestId('post-ask')).toHaveText(t('counts.postAsk', { no: 1, differences: 2 }));
        await page.getByRole('button', { name: t('counts.postConfirm'), exact: true }).click();
        await expect(page.getByTestId('closed')).toContainText(owner[lang]);
        await expect(page.locator('.ws-pill').first()).toHaveText(t('counts.status.posted'));
        // The mark beside the field last saved does not linger on a count that is closed.
        await expect(page.getByText(t('counts.saved'), { exact: false })).toHaveCount(0);
        // A posted count is read, not written: no fields, no buttons to post or cancel.
        await expect(page.locator('input.qty')).toHaveCount(0);
        await expect(page.getByRole('button', { name: t('counts.post'), exact: true })).toHaveCount(0);
        await expect(row('T-NEW')).toContainText('−1');
        await page.screenshot({ path: test.info().outputPath(`25-count-posted-${lang}.png`), fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await expectNoSidewaysScroll(page);
        await page.setViewportSize({ width: 1280, height: 800 });

        // The stock is what was counted, and its history names the count and the batch.
        await page.getByRole('link', { name: t('nav.stock'), exact: true }).click();
        const tea = page.getByRole('row').filter({ hasText: 'Tea 250 g' }).first();
        await expect(tea.locator('.on-hand')).toHaveText('17'); // sixteen, one short in a batch, two found in another
        await tea.getByRole('button', { name: t('stock.history'), exact: true }).click();
        const history = page.locator('table.history tbody tr');
        await expect(history.nth(0)).toContainText(t('stock.reason.count'));
        await expect(history.nth(0)).toContainText(t('counts.no', { no: 1 }));
        await expect(history.nth(0)).toContainText('T-FOUND');
        await expect(history.nth(0)).toContainText('+2');
        await expect(history.nth(1)).toContainText('T-NEW');
        await expect(history.nth(1)).toContainText('−1');

        // A count that cannot be finished is given up with a reason: nothing is posted, and it stays on the list.
        await page.getByRole('link', { name: t('nav.counts'), exact: true }).click();
        await expect(row(typed.rack)).toContainText(t('counts.status.posted'));
        await page.getByRole('button', { name: t('counts.start'), exact: true }).click();
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${t('counts.no', { no: 2 })} · ${t('counts.everyItem')}`);
        await expect(page.getByTestId('progress')).toHaveText(t('counts.progress', { counted: 0, items: 9 }));
        // An item not kept by batch is counted as a whole; the search finds it in either language.
        await page.getByLabel(t('stock.search'), { exact: true }).fill('பருப்பு');
        const dal = page.getByLabel(`${t('counts.counted')}: ${typed.dal}`, { exact: true });
        await dal.fill('3');
        await dal.press('Enter');
        await expect(page.getByTestId('progress')).toHaveText(t('counts.progress', { counted: 1, items: 9 }));
        await page.getByRole('button', { name: t('counts.cancel'), exact: true }).click();
        await page.getByLabel(t('counts.cancelReason'), { exact: true }).fill(typed.busy);
        await page.getByRole('button', { name: t('counts.cancelConfirm'), exact: true }).click();
        await expect(page.getByTestId('closed')).toContainText(typed.busy);
        await expect(page.locator('.ws-pill').first()).toHaveText(t('counts.status.cancelled'));
        await page.getByRole('link', { name: `← ${t('counts.title')}`, exact: true }).click();
        await expectPath(page, '/app/counts');
        await expect(page.getByRole('row')).toHaveCount(3); // header, the cancelled count, the posted one
        await expect(page.getByRole('row').nth(1)).toContainText(t('counts.status.cancelled'));
        await expect(page.getByRole('row').nth(2)).toContainText(t('counts.status.posted'));
        expect(await page.locator('.ws-page > .ws-table-wrap').evaluate((el) => el.scrollWidth - el.clientWidth), 'the list of counts scrolls sideways').toBeLessThanOrEqual(1);
        await page.screenshot({ path: test.info().outputPath(`26-counts-${lang}.png`), fullPage: true });
        // The dal is as it was: a cancelled count posts nothing.
        await page.getByRole('link', { name: t('nav.stock'), exact: true }).click();
        await expect(page.getByRole('row').filter({ hasText: 'Toor Dal' }).first().locator('.on-hand')).toHaveText('−90');
      });

      test('the owner opens a second branch: it gets a bill prefix of its own, the top bar offers the choice, stock entered there stays there, and it closes only when nothing is left', async ({ page }) => {
        const branchName = lang === 'ta' ? 'அண்ணா நகர்' : 'Anna Nagar';
        const said = lang === 'ta' ? { street: '12, இரண்டாவது அவென்யூ', city: 'சென்னை', why: 'கடை இடம் மாறியது' } : { street: '12 Second Avenue', city: 'Chennai', why: 'The shop moved' };
        await page.goto('/app');
        // One branch: nothing to choose, and no screen speaks of branches.
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('dashboard.title'));
        await expect(page.getByTestId('branch-choice')).toHaveCount(0);
        await page.getByRole('link', { name: t('nav.branches'), exact: true }).click();
        await expectPath(page, '/app/branches');
        await expect(page.getByTestId('branch-limit')).toHaveText(t('branches.limit', { open: 1, allowed: 3 }));
        await expect(page.getByRole('row')).toHaveCount(2); // header and the branch made at sign-up
        await expect(page.getByRole('row').nth(1)).toContainText(t('branches.first'));
        // The only open branch cannot be closed.
        await expect(page.getByRole('button', { name: t('branches.close'), exact: true })).toBeDisabled();

        // ---- a second branch ----
        const form = page.locator('form.ws-card');
        await page.getByRole('button', { name: t('branches.add'), exact: true }).first().click();
        await page.getByLabel(t('branches.name'), { exact: true }).fill('Anna Nagar');
        await page.getByLabel(t('branches.nameTa'), { exact: true }).fill('அண்ணா நகர்');
        await page.getByLabel(t('branches.address1'), { exact: true }).fill(said.street);
        await page.getByLabel(t('branches.city'), { exact: true }).fill(said.city);
        await page.getByLabel(t('branches.pincode'), { exact: true }).fill('600040');
        // An FSSAI number has fourteen digits: thirteen are refused at the field, in the reader's language.
        const fssai = page.getByLabel(t('branches.fssai'), { exact: true });
        await fssai.fill('1234567890123');
        await form.getByRole('button', { name: t('branches.add'), exact: true }).click();
        await expect(page.getByText(t('branches.error.fssai'), { exact: true })).toBeVisible();
        await expect(fssai).toHaveAttribute('aria-invalid', 'true');
        await page.screenshot({ path: test.info().outputPath(`27-branch-new-${lang}.png`), fullPage: true });
        await fssai.fill('12345678901234');
        await form.getByRole('button', { name: t('branches.add'), exact: true }).click();
        // Its bill prefix was taken from its name.
        await expect(page.getByText(t('branches.added', { name: branchName, prefix: 'ANN' }), { exact: true })).toBeVisible();
        const row = page.locator('tr[data-branch="ANN"]');
        await expect(row).toContainText(branchName);
        await expect(row).toContainText(said.street);
        await expect(row).toContainText(t('branches.fssaiShort', { number: '12345678901234' }));
        await expect(row).toContainText(t('branches.open'));
        await expect(page.getByTestId('branch-limit')).toHaveText(t('branches.limit', { open: 2, allowed: 3 }));
        // Now there is a choice in the top bar, and it starts at the branch the shop has always worked in.
        const choice = page.getByTestId('branch-choice');
        await expect(choice.locator('option')).toHaveCount(2);
        await expect(page.getByRole('row').nth(1)).toContainText(t('branches.working'));
        expect(await page.locator('.ws-page > .ws-table-wrap').evaluate((el) => el.scrollWidth - el.clientWidth), 'the list of branches scrolls sideways').toBeLessThanOrEqual(1);
        await expectNothingCutOff(page);
        await page.screenshot({ path: test.info().outputPath(`28-branches-${lang}.png`), fullPage: true });

        // A prefix that begins like another branch's would make two bill series read alike: refused at the field.
        await page.getByRole('button', { name: t('branches.add'), exact: true }).first().click();
        await page.getByLabel(t('branches.name'), { exact: true }).fill('Annur');
        await page.getByLabel(t('branches.prefix'), { exact: true }).fill('an');
        // The form is sent from the keyboard, as every form of the application can be.
        await page.getByLabel(t('branches.prefix'), { exact: true }).press('Enter');
        await expect(page.getByText(t('branches.error.prefixTaken'), { exact: true })).toBeVisible();
        await expect(page.getByLabel(t('branches.prefix'), { exact: true })).toHaveAttribute('aria-invalid', 'true');
        await page.getByRole('button', { name: t('common.cancel'), exact: true }).click();
        await expect(page.getByRole('row')).toHaveCount(3);

        // ---- working in the new branch: its stock is its own ----
        // The choice has a label a screen reader says, and is the same control the test has been reading.
        await page.getByLabel(t('branch.label'), { exact: true }).selectOption({ label: branchName });
        await expect(choice).toHaveValue(/.+/);
        await page.getByRole('link', { name: t('nav.stock'), exact: true }).click();
        await expect(page.getByTestId('branch-line')).toContainText(branchName);
        const dal = page.getByRole('row').filter({ hasText: 'Toor Dal' }).first();
        await expect(dal.locator('.on-hand')).toHaveText('0');
        await dal.getByRole('button', { name: t('stock.adjust'), exact: true }).click();
        await page.getByLabel(t('stock.reason'), { exact: true }).selectOption('opening');
        await page.getByLabel(t('stock.quantity'), { exact: true }).fill('3.25');
        await page.getByRole('button', { name: t('stock.save'), exact: true }).click();
        await expect(dal.locator('.on-hand')).toHaveText('3.25');
        await page.screenshot({ path: test.info().outputPath(`29-stock-second-branch-${lang}.png`), fullPage: true });
        // The first branch has what it had.
        await choice.selectOption({ index: 0 });
        await expect(page.getByTestId('branch-line')).not.toContainText(branchName);
        await expect(dal.locator('.on-hand')).toHaveText('−90');

        // ---- a branch that still shows stock is not closed ----
        await page.getByRole('link', { name: t('nav.branches'), exact: true }).click();
        await row.getByRole('button', { name: t('branches.close'), exact: true }).click();
        await expect(page.getByTestId('close-ask')).toContainText(t('branches.closeAsk', { name: branchName }));
        await page.getByLabel(t('branches.closeReason'), { exact: true }).fill(said.why);
        await page.screenshot({ path: test.info().outputPath(`30-branch-close-${lang}.png`), fullPage: true });
        await page.getByRole('button', { name: t('branches.closeConfirm'), exact: true }).click();
        await expect(page.getByText(t('branches.error.stock'), { exact: true })).toBeVisible();
        await expect(row).toContainText(t('branches.open'));
        // The stock leaves by an entry; then the branch closes.
        await choice.selectOption({ label: branchName });
        await page.getByRole('link', { name: t('nav.stock'), exact: true }).click();
        await expect(page.getByTestId('branch-line')).toContainText(branchName);
        await dal.getByRole('button', { name: t('stock.adjust'), exact: true }).click();
        await page.getByLabel(t('stock.reason'), { exact: true }).selectOption('adjustment');
        await page.getByLabel(t('stock.quantity'), { exact: true }).fill('-3.25');
        await page.getByRole('button', { name: t('stock.save'), exact: true }).click();
        await expect(dal.locator('.on-hand')).toHaveText('0');
        await page.getByRole('link', { name: t('nav.branches'), exact: true }).click();
        await row.getByRole('button', { name: t('branches.close'), exact: true }).click();
        await page.getByLabel(t('branches.closeReason'), { exact: true }).fill(said.why);
        await page.getByRole('button', { name: t('branches.closeConfirm'), exact: true }).click();
        await expect(page.getByText(t('branches.closedDone', { name: branchName }), { exact: true })).toBeVisible();
        await expect(row).toContainText(t('branches.closed'));
        await expect(row.getByRole('button', { name: t('branches.reopen'), exact: true })).toBeVisible();
        // One open branch again: the choice is gone, and work goes on where it always did.
        await expect(page.getByTestId('branch-choice')).toHaveCount(0);
        await expect(page.getByTestId('branch-limit')).toHaveText(t('branches.limit', { open: 1, allowed: 3 }));
        await page.getByRole('link', { name: t('nav.stock'), exact: true }).click();
        await expect(page.getByRole('row').filter({ hasText: 'Toor Dal' }).first().locator('.on-hand')).toHaveText('−90');
        await expect(page.getByTestId('branch-line')).toHaveCount(0);
      });

      test('the owner moves stock to the second branch: it leaves the first at once, shows as on the way, arrives when the other branch says so with what was short written off, prints as a challan, and comes back', async ({ page }) => {
        const branchName = lang === 'ta' ? 'அண்ணா நகர்' : 'Anna Nagar';
        const sugarName = lang === 'ta' ? 'சர்க்கரை' : 'Sugar';
        const said = lang === 'ta' ? { note: 'வார இறுதி ஸ்டாக்', short: 'ஒரு பை கிழிந்துவிட்டது' } : { note: 'Stock for the weekend', short: 'One bag was torn' };
        const figure = async (row: ReturnType<Page['locator']>) => Number(((await row.locator('.on-hand').textContent()) ?? '').trim().replace('−', '-'));
        await page.goto('/app');
        // A shop with one open branch has nothing to move stock between: no such entry in the menu.
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('dashboard.title'));
        await expect(page.getByRole('link', { name: t('nav.transfers'), exact: true })).toHaveCount(0);
        await page.getByRole('link', { name: t('nav.branches'), exact: true }).click();
        await page.locator('tr[data-branch="ANN"]').getByRole('button', { name: t('branches.reopen'), exact: true }).click();
        await expect(page.getByText(t('branches.reopened', { name: branchName }), { exact: true })).toBeVisible();
        const choice = page.getByTestId('branch-choice');
        await expect(choice.locator('option')).toHaveCount(2);
        const firstBranch = ((await choice.locator('option').first().textContent()) ?? '').trim();

        // Something to send: five more of the sugar at the first branch.
        await page.getByRole('link', { name: t('nav.stock'), exact: true }).click();
        const sugar = page.getByRole('row').filter({ hasText: 'Sugar' }).first();
        const before = (await figure(sugar)) + 5;
        await sugar.getByRole('button', { name: t('stock.adjust'), exact: true }).click();
        await page.getByLabel(t('stock.reason'), { exact: true }).selectOption('adjustment');
        await page.getByLabel(t('stock.quantity'), { exact: true }).fill('5');
        await page.getByRole('button', { name: t('stock.save'), exact: true }).click();
        await expect(page.getByText(t('stock.saved'), { exact: true })).toBeVisible();
        // "Saved" is said a moment before the list is read again: the figure is waited for, not the word.
        await expect(sugar.locator('.on-hand')).toHaveText(String(before));

        // ---- sending ----
        await page.getByRole('link', { name: t('nav.transfers'), exact: true }).click();
        await expectPath(page, '/app/transfers');
        await expect(page.getByText(t('transfers.empty'), { exact: true })).toBeVisible();
        await page.getByRole('link', { name: t('transfers.send'), exact: true }).click();
        await expectPath(page, '/app/transfers/new');
        // One other branch: it is chosen already.
        await expect(page.getByLabel(t('transfers.to'), { exact: true })).toHaveValue(/.+/);
        await page.getByLabel(t('transfers.note'), { exact: true }).fill(said.note);
        await page.getByLabel(t('purchases.addItem'), { exact: true }).fill(sugarName);
        await page.getByRole('button', { name: `${t('purchases.add')}: ${sugarName}`, exact: true }).click();
        const qty = page.getByLabel(`${t('purchases.qty')}: ${sugarName}`, { exact: true });
        // A quantity is needed: the refusal is said at the line, in the reader's language. The form is sent from the keyboard.
        await qty.press('Enter');
        await expect(page.getByText(t('transfers.error.qty'), { exact: true })).toBeVisible();
        await qty.fill('2');
        // What was marked is put right: the mark and the line that pointed at it are gone.
        await expect(page.getByText(t('transfers.error.qty'), { exact: true })).toHaveCount(0);
        await expect(page.getByText(t('transfers.error.check'), { exact: true })).toHaveCount(0);
        expect(await page.locator('.ws-table-wrap').evaluate((el) => el.scrollWidth - el.clientWidth), 'the lines of the transfer scroll sideways').toBeLessThanOrEqual(1);
        await page.screenshot({ path: test.info().outputPath(`31-transfer-send-${lang}.png`), fullPage: true });
        await qty.press('Enter');

        // ---- on its way ----
        await expect(page.getByTestId('status')).toHaveText(t('transfers.status.in_transit'));
        const heading = ((await page.getByRole('heading', { level: 1 }).textContent()) ?? '').trim();
        const docNo = /T[A-Z0-9]{2,3}\/\d{2}\/000001/.exec(heading)?.[0] ?? '';
        expect(docNo, `a transfer number in "${heading}"`).not.toBe('');
        expect(docNo.length).toBeLessThanOrEqual(16);
        await expect(page.getByText(`${t('transfers.note')}: ${said.note}`, { exact: true })).toBeVisible();
        // The sample sugar has no cost price: the transfer says so and shows no total as if it were whole.
        await expect(page.getByTestId('value')).toHaveText(t('transfers.noValue'));
        await expectNothingCutOff(page);
        await page.screenshot({ path: test.info().outputPath(`32-transfer-on-its-way-${lang}.png`), fullPage: true });
        // It left the first branch at once.
        await page.getByRole('link', { name: t('nav.stock'), exact: true }).click();
        await expect(sugar.locator('.on-hand')).toHaveText(String(before - 2));
        await expect(sugar.getByTestId('incoming')).toHaveCount(0);
        // The other branch does not have it yet, and is told that it is coming: on the stock list and on the dashboard.
        await choice.selectOption({ label: branchName });
        await expect(page.getByTestId('branch-line')).toContainText(branchName);
        await expect(sugar.locator('.on-hand')).toHaveText('0');
        await expect(sugar.getByTestId('incoming')).toHaveText(t('stock.incoming', { qty: '2' }));
        await page.getByRole('link', { name: t('nav.dashboard'), exact: true }).click();
        await expect(page.getByTestId('incoming')).toContainText(t('dashboard.incoming.one'));
        await page.getByRole('link', { name: t('dashboard.viewTransfers'), exact: true }).click();
        await expectPath(page, '/app/transfers');
        const listed = page.getByRole('row').filter({ hasText: docNo });
        await expect(listed).toContainText(t('transfers.fromBranch', { name: firstBranch }));
        await expect(listed).toContainText(t('transfers.status.in_transit'));
        expect(await page.locator('.ws-page > .ws-table-wrap').evaluate((el) => el.scrollWidth - el.clientWidth), 'the list of transfers scrolls sideways').toBeLessThanOrEqual(1);

        // ---- received, one short ----
        await listed.getByRole('link', { name: docNo, exact: true }).click();
        await page.getByRole('button', { name: t('transfers.receive'), exact: true }).click();
        const arrived = page.getByLabel(`${t('transfers.col.arrived')}: ${sugarName}`, { exact: true });
        await expect(arrived).toHaveValue('2');
        await arrived.fill('3');
        await page.getByRole('button', { name: t('transfers.receiveConfirm'), exact: true }).click();
        await expect(page.getByText(t('transfers.error.more'), { exact: true })).toBeVisible();
        await arrived.fill('1');
        // Less than was sent: the reason is asked for, and is needed.
        await page.getByRole('button', { name: t('transfers.receiveConfirm'), exact: true }).click();
        await expect(page.getByText(t('transfers.error.shortReason'), { exact: true }).first()).toBeVisible();
        await page.getByLabel(t('transfers.shortReason'), { exact: true }).fill(said.short);
        await page.getByRole('button', { name: t('transfers.receiveConfirm'), exact: true }).click();
        await expect(page.getByTestId('status')).toHaveText(t('transfers.status.received'));
        await expect(page.getByTestId('closed')).toContainText(said.short);
        await expect(page.getByRole('row').filter({ hasText: 'Sugar' })).toContainText(t('transfers.shortQty', { qty: '1' }));
        await expect(page.getByRole('button', { name: t('transfers.receive'), exact: true })).toHaveCount(0);
        await page.screenshot({ path: test.info().outputPath(`33-transfer-received-${lang}.png`), fullPage: true });

        // On paper it is the challan: no menu, no buttons, every column.
        await page.emulateMedia({ media: 'print' });
        await expect(page.getByText(t('transfers.challan'), { exact: true })).toBeVisible();
        await expect(page.getByText(t('transfers.signature'), { exact: true })).toBeVisible();
        await expect(page.locator('.shell__nav')).toBeHidden();
        await expect(page.getByRole('button', { name: t('transfers.print'), exact: true })).toBeHidden();
        await expect(page.getByRole('columnheader', { name: t('transfers.col.value'), exact: true })).toBeVisible();
        await expect(page.getByRole('columnheader', { name: t('transfers.col.hsn'), exact: true })).toBeVisible();
        await page.screenshot({ path: test.info().outputPath(`34-transfer-challan-${lang}.png`), fullPage: true });
        await page.emulateMedia({ media: 'screen' });

        // What arrived is in the second branch's stock; the history names the transfer and what was short.
        await page.getByRole('link', { name: t('nav.stock'), exact: true }).click();
        await expect(sugar.locator('.on-hand')).toHaveText('1');
        await expect(sugar.getByTestId('incoming')).toHaveCount(0);
        await sugar.getByRole('button', { name: t('stock.history'), exact: true }).click();
        const history = page.locator('table.history');
        await expect(history.getByRole('row')).toHaveCount(3); // header, the shortage written off, the arrival
        await expect(history).toContainText(t('stock.reason.transfer_in'));
        await expect(history).toContainText(t('stock.reason.transfer_short'));
        await expect(history).toContainText(docNo);
        await expect(history).toContainText(said.short);

        // ---- and back: the second branch sends what it has, the first receives it ----
        await page.getByRole('link', { name: t('nav.transfers'), exact: true }).click();
        await page.getByRole('link', { name: t('transfers.send'), exact: true }).click();
        await page.getByLabel(t('purchases.addItem'), { exact: true }).fill(sugarName);
        await page.getByRole('button', { name: `${t('purchases.add')}: ${sugarName}`, exact: true }).click();
        await page.getByLabel(`${t('purchases.qty')}: ${sugarName}`, { exact: true }).fill('1');
        await page.getByRole('button', { name: t('transfers.sendNow'), exact: true }).click();
        await expect(page.getByTestId('status')).toHaveText(t('transfers.status.in_transit'));
        await expect(page.getByRole('heading', { level: 1 })).toContainText('TANN/');
        await choice.selectOption({ index: 0 });
        await page.getByRole('button', { name: t('transfers.receive'), exact: true }).click();
        await page.getByRole('button', { name: t('transfers.receiveConfirm'), exact: true }).click();
        await expect(page.getByTestId('status')).toHaveText(t('transfers.status.received'));
        await page.getByRole('link', { name: `← ${t('transfers.title')}`, exact: true }).click();
        // The first branch lists both: the one it sent and the one that came to it.
        await expect(page.getByRole('row')).toHaveCount(3);
        await expect(page.getByRole('row').nth(1)).toContainText(t('transfers.fromBranch', { name: branchName }));
        await expect(page.getByRole('row').nth(2)).toContainText(t('transfers.toBranch', { name: branchName }));
        await page.getByRole('link', { name: t('nav.stock'), exact: true }).click();
        await expect(sugar.locator('.on-hand')).toHaveText(String(before - 1)); // two went, one came back, one was lost on the way

        // The second branch holds nothing and nothing is on its way: it can be closed again, and the menu forgets transfers.
        await page.getByRole('link', { name: t('nav.branches'), exact: true }).click();
        await page.locator('tr[data-branch="ANN"]').getByRole('button', { name: t('branches.close'), exact: true }).click();
        await page.getByRole('button', { name: t('branches.closeConfirm'), exact: true }).click();
        await expect(page.getByText(t('branches.closedDone', { name: branchName }), { exact: true })).toBeVisible();
        await expect(page.getByTestId('branch-choice')).toHaveCount(0);
        await expect(page.getByRole('link', { name: t('nav.transfers'), exact: true })).toHaveCount(0);
      });

      test.describe('at the resolution of a label printer', () => {
        // Eight dots to the millimetre, as a label printer of 203 dots to the inch has: one barcode module is three dots.
        test.use({ deviceScaleFactor: 203.2 / 96 });

        test('the owner prints labels: an item gets the shop’s own barcode, a weighed label carries its weight, every barcode reads back as what it stands for, and only the labels reach the paper', async ({ page }) => {
          const soap = lang === 'ta' ? 'குளியல் சோப்பு 100 கி' : 'Bath Soap 100 g';
          const flour = lang === 'ta' ? 'கோதுமை மாவு' : 'Wheat Flour';
          const dal = lang === 'ta' ? 'துவரம் பருப்பு' : 'Toor Dal';
          const labels = page.getByTestId('label');
          const read = async (index: number) => barcodesIn(await labels.nth(index).screenshot());
          /** Each label on its own: nothing on it reaches past its edge, no part lies over another, and nothing is cut short. */
          const fits = () =>
            page.evaluate(() =>
              Array.from(document.querySelectorAll<HTMLElement>('.ws-sticker')).flatMap((label, n) => {
                const box = label.getBoundingClientRect();
                const out: string[] = [];
                const boxes = (of: Element) => Array.from(of.children).map((el) => ({ name: String(el.getAttribute('class')), box: el.getBoundingClientRect() }));
                // A barcode label is a pile of parts; a QR label is the code beside a pile of words.
                const words = label.querySelector('.ws-sticker__words');
                const pile = boxes(words ?? label);
                for (let i = 1; i < pile.length; i++) {
                  if (pile[i].box.top < pile[i - 1].box.bottom - 0.5) out.push(`label ${n}: ${pile[i].name} lies over ${pile[i - 1].name}`);
                }
                if (words) {
                  const [code, beside] = boxes(label);
                  if (beside.box.left < code.box.right - 0.5) out.push(`label ${n}: the words lie over the QR code`);
                }
                const bars = label.querySelector('svg');
                const holder = label.querySelector('.ws-sticker__code, .ws-sticker__qr');
                if (bars && holder && (bars.getBoundingClientRect().top < holder.getBoundingClientRect().top - 0.5 || bars.getBoundingClientRect().bottom > holder.getBoundingClientRect().bottom + 0.5)) out.push(`label ${n}: the bars reach out of their place`);
                for (const el of Array.from(label.querySelectorAll<HTMLElement>('*'))) {
                  const r = el.getBoundingClientRect();
                  if (r.width === 0 && r.height === 0) continue;
                  if (r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5) out.push(`label ${n}: ${el.tagName.toLowerCase()}.${String(el.getAttribute('class') ?? '').split(' ')[0]} reaches past the label`);
                  if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible') out.push(`label ${n}: ${el.className} is cut short`);
                  if (el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY === 'hidden' && el !== label) out.push(`label ${n}: ${el.className} is cut short below`);
                }
                return out;
              }),
            );

          await page.goto('/app');
          await page.getByRole('link', { name: t('nav.labels'), exact: true }).click();
          await expectPath(page, '/app/labels');
          await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('labels.title'));
          await expect(page.getByText(t('labels.noItems'), { exact: true })).toBeVisible();
          await expect(page.getByRole('button', { name: t('labels.print'), exact: true })).toBeDisabled();
          // The label of a form field is another thing than a printed label, and looks as it does on every other page.
          expect(await page.locator('label.ws-label').first().evaluate((el) => [getComputedStyle(el).outlineStyle, getComputedStyle(el).backgroundColor])).toEqual(['none', 'rgba(0, 0, 0, 0)']);

          // ---- an item that came with a barcode ----
          await page.getByLabel(t('labels.addItem'), { exact: true }).fill('Bath Soap');
          await page.getByRole('button', { name: `${t('purchases.add')}: ${soap}`, exact: true }).click();
          await expect(labels).toHaveCount(1);
          await expect(labels.first()).toContainText('Bath Soap 100 g');
          await expect(labels.first()).toContainText('குளியல் சோப்பு 100 கி');
          await expect(labels.first()).toContainText('₹40.00');
          await expect(labels.first()).toContainText(t('labels.mrp', { price: '₹42.00' }));
          expect(await read(0)).toEqual(['EAN13 8901030895500']);

          // The label is the size it says, and the barcode as wide as 113 modules of 0.375 mm with its quiet zones.
          const box = (await labels.first().boundingBox()) as { width: number; height: number };
          expect(mm(box.width)).toBeCloseTo(50, 1);
          expect(mm(box.height)).toBeCloseTo(25, 1);
          const bars = (await labels.first().locator('svg').boundingBox()) as { width: number; height: number };
          expect(mm(bars.width)).toBeCloseTo(42.375, 1);
          expect(mm(bars.height)).toBeCloseTo(8, 1);
          expect(await fits()).toEqual([]);

          // ---- an item that has none: the shop gives it its next number ----
          await page.getByLabel(t('labels.addItem'), { exact: true }).fill('Wheat');
          await page.getByRole('button', { name: `${t('purchases.add')}: ${flour}`, exact: true }).click();
          const flourRow = page.getByRole('row').filter({ hasText: flour });
          await expect(flourRow).toContainText(t('labels.noBarcode'));
          await expect(labels).toHaveCount(1);
          await flourRow.getByRole('button', { name: `${t('labels.giveBarcode')}: ${flour}`, exact: true }).click();
          // 04, the first of the shop's run of ten digits, and the check digit worked by hand.
          await expect(page.getByText(t('labels.gave', { name: flour, code: '0400000000015' }), { exact: true })).toBeVisible();
          await expect(flourRow).toContainText('0400000000015');
          await expect(labels).toHaveCount(2);
          expect(await read(1)).toEqual(['EAN13 0400000000015']);
          // Sold by weight: the label says what the price is for.
          await expect(labels.nth(1)).toContainText(lang === 'ta' ? '1 கிலோ' : '1 kg');
          await expect(labels.nth(1)).toContainText('₹52.00');

          // Copies: three of the soap, and a number that is none.
          const soapCopies = page.getByLabel(`${t('labels.copies')}: ${soap}`, { exact: true });
          await soapCopies.fill('3');
          await expect(labels).toHaveCount(4);
          await expect(page.getByText(t('labels.count', { count: 4 }), { exact: false })).toBeVisible();
          await soapCopies.fill('0');
          await expect(page.getByRole('row').filter({ hasText: soap })).toContainText(t('labels.problem.copies'));
          await expect(labels).toHaveCount(1);
          await soapCopies.fill('3');
          await expect(labels).toHaveCount(4);
          expect(await fits()).toEqual([]);
          await expectNothingCutOff(page);
          await page.screenshot({ path: test.info().outputPath(`35-labels-${lang}.png`), fullPage: true, scale: 'css' });
          await labels.first().screenshot({ path: test.info().outputPath(`39-label-item-${lang}.png`) });

          // ---- on paper: the labels and nothing else, each at the corner of a page of its own size ----
          await page.emulateMedia({ media: 'print' });
          await expect(page.getByRole('heading', { level: 1 })).toBeHidden();
          await expect(page.getByRole('link', { name: t('nav.labels'), exact: true })).toBeHidden();
          await expect(page.getByRole('button', { name: t('labels.print'), exact: true })).toBeHidden();
          const corner = (await labels.first().boundingBox()) as { x: number; y: number; width: number; height: number };
          expect([Math.round(corner.x), Math.round(corner.y)]).toEqual([0, 0]);
          expect(mm(corner.width)).toBeCloseTo(50, 1);
          for (let i = 0; i < 4; i++) expect(await read(i), `label ${i} as printed`).toEqual([i < 3 ? 'EAN13 8901030895500' : 'EAN13 0400000000015']);
          await page.screenshot({ path: test.info().outputPath(`36-labels-print-${lang}.png`), fullPage: true, scale: 'css' });
          const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1');
          // Four labels, four pages of 50 by 25 mm (141.73 by 70.87 points).
          const pages = [...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map((m) => [Math.round(Number(m[1])), Math.round(Number(m[2]))]);
          expect(pages).toEqual([[142, 71], [142, 71], [142, 71], [142, 71]]);
          await page.emulateMedia({ media: 'screen' });

          // ---- the bigger label ----
          await page.getByLabel(t('labels.size'), { exact: true }).selectOption('50x38');
          const big = (await labels.first().boundingBox()) as { width: number; height: number };
          expect(mm(big.height)).toBeCloseTo(38, 1);
          expect(await read(0)).toEqual(['EAN13 8901030895500']);
          expect(await fits()).toEqual([]);
          await page.getByLabel(t('labels.size'), { exact: true }).selectOption('50x25');

          // ---- a weighed label: first the shop says what its weighed barcodes look like ----
          await page.getByLabel(t('labels.kind.weighed'), { exact: true }).check();
          await expect(page.getByTestId('weighed-off')).toHaveText(t('labels.weighedOffManage'));
          await expect(labels).toHaveCount(0);
          await page.getByText(t('labels.scheme.title'), { exact: true }).click();
          // One pair of digits for both kinds would leave a scanner unable to tell them apart.
          await page.getByLabel(t('labels.scheme.itemPrefix'), { exact: true }).selectOption('21');
          await page.getByLabel(t('labels.scheme.weighedPrefix'), { exact: true }).selectOption('21');
          await page.getByRole('button', { name: t('labels.scheme.save'), exact: true }).click();
          await expect(page.getByText(t('labels.scheme.error.clash'), { exact: true })).toBeVisible();
          await page.getByLabel(t('labels.scheme.itemPrefix'), { exact: true }).selectOption('04');
          await page.getByLabel(t('labels.scheme.layout'), { exact: true }).selectOption('5v4');
          // The example is worked by hand from the standard: 21, scale code 00042, verifier 7, value 0250, check digit 9.
          await expect(page.getByTestId('scheme-example')).toContainText('2100042702509');
          await expect(page.getByTestId('scheme-example')).toContainText('0.250');
          await expect(page.getByTestId('scheme-example')).toContainText(t('labels.scheme.most', { most: '9.999', codes: '99999' }));
          await page.screenshot({ path: test.info().outputPath(`37-labels-scheme-${lang}.png`), fullPage: true, scale: 'css' });
          // Saved from the keyboard.
          await page.getByLabel(t('labels.scheme.layout'), { exact: true }).focus();
          await page.keyboard.press('Tab');
          await page.keyboard.press('Tab');
          await page.keyboard.press('Tab');
          await expect(page.getByRole('button', { name: t('labels.scheme.save'), exact: true })).toBeFocused();
          await page.keyboard.press('Enter');
          await expect(page.getByText(t('labels.scheme.saved'), { exact: true })).toBeVisible();
          await expect(page.getByTestId('weighed-off')).toHaveCount(0);

          // ---- then the item gets its scale code, and the label its weight ----
          await page.getByLabel(t('labels.weighed.choose'), { exact: true }).fill('Bath');
          // What is sold by the piece is not offered for a weighed label.
          await expect(page.getByText(t('labels.weighed.none'), { exact: true })).toBeVisible();
          await page.getByLabel(t('labels.weighed.choose'), { exact: true }).fill('Toor');
          await page.getByRole('button', { name: `${t('purchases.add')}: ${dal}`, exact: true }).click();
          await expect(page.getByTestId('weighed-problem')).toHaveText(t('labels.problem.noScaleCode'));
          await page.getByRole('button', { name: t('labels.scaleCode.next'), exact: true }).click();
          await expect(page.getByText(t('labels.scaleCode.saved', { code: 1 }), { exact: true })).toBeVisible();
          await expect(page.getByLabel(t('labels.scaleCode'), { exact: true })).toHaveValue('1');
          const weight = page.getByLabel(t('labels.weighed.weight', { unit: lang === 'ta' ? 'கிலோ' : 'Kilogram' }), { exact: true });
          // Finer than the item is sold, and more than one barcode carries.
          await weight.fill('0.2505');
          await expect(page.getByTestId('weighed-problem')).toHaveText(t('labels.problem.fine', { decimals: 3 }));
          await weight.fill('10');
          await expect(page.getByTestId('weighed-problem')).toHaveText(t('labels.problem.tooLarge', { most: '9.999' }));
          await expect(labels).toHaveCount(0);
          await weight.fill('0.250');
          await expect(page.getByTestId('weighed-problem')).toHaveCount(0);
          await expect(labels).toHaveCount(1);
          await expect(labels.first()).toContainText(`0.250 ${lang === 'ta' ? 'கிலோ' : 'kg'} × ₹140.00`);
          await expect(labels.first()).toContainText('₹35.00');
          // 21, scale code 00001, verifier 7, weight 0250, check digit 2: worked by hand.
          expect(await read(0)).toEqual(['EAN13 2100001702502']);
          expect(await fits()).toEqual([]);
          // What the label says is what the counter will be told when it scans it.
          const scanned = (await (await page.request.get('/api/v1/catalogue/scan?code=2100001702502')).json()) as { how: string; quantity: number; price: number; product: { name: string } };
          expect([scanned.how, scanned.product.name, scanned.quantity, scanned.price]).toEqual(['weighed', 'Toor Dal', 0.25, 35]);
          await labels.first().screenshot({ path: test.info().outputPath(`40-label-weighed-${lang}.png`) });
          await page.getByLabel(t('labels.copies'), { exact: true }).fill('2');
          await expect(labels).toHaveCount(2);
          await expectNothingCutOff(page);
          await expectNoSidewaysScroll(page);
          await page.screenshot({ path: test.info().outputPath(`38-labels-weighed-${lang}.png`), fullPage: true, scale: 'css' });

          // ---- the same label with a QR code: it says the item, the weight and the price itself ----
          const code = page.getByLabel(t('labels.code'), { exact: true });
          await expect(page.getByTestId('code-help')).toHaveText(t('labels.code.barcodeHelp'));
          await code.selectOption('qr');
          await expect(page.getByTestId('code-help')).toHaveText(t('labels.code.qrHelp'));
          await expect(labels).toHaveCount(2);
          // The dal has no barcode: its SKU stands for it. A quarter kilogram for ₹35.00, in the label's own words.
          expect(await read(0)).toEqual(['QRCode W1*T1*Q0.25*P35.00']);
          // Eighteen capitals and digits: the smallest QR code, 21 modules with four empty ones on every side, at 0.5 mm.
          const square = (await labels.first().locator('svg').boundingBox()) as { width: number; height: number };
          expect(mm(square.width)).toBeCloseTo(14.5, 1);
          expect(mm(square.height)).toBeCloseTo(14.5, 1);
          await expect(labels.first()).toContainText('₹35.00');
          expect(await fits()).toEqual([]);
          // What the QR code says is what the counter will be told, with no scale code and no layout behind it.
          const said = (await (await page.request.get(`/api/v1/catalogue/scan?code=${encodeURIComponent('W1*T1*Q0.25*P35.00')}`)).json()) as { how: string; quantity: number; price: number; priceNow: number; product: { name: string } };
          expect([said.how, said.product.name, said.quantity, said.price, said.priceNow]).toEqual(['label', 'Toor Dal', 0.25, 35, 35]);
          await labels.first().screenshot({ path: test.info().outputPath(`42-label-qr-${lang}.png`) });

          // Item labels with a QR code: the same number a barcode would carry, and the SKU for an item that has none.
          await page.getByLabel(t('labels.kind.item'), { exact: true }).check();
          await expect(labels).toHaveCount(4);
          expect(await read(0)).toEqual(['QRCode 8901030895500']);
          expect(await read(3)).toEqual(['QRCode 0400000000015']);
          await page.getByLabel(t('labels.addItem'), { exact: true }).fill('Sugar');
          await page.getByRole('button', { name: `${t('purchases.add')}: ${lang === 'ta' ? 'சர்க்கரை' : 'Sugar'}`, exact: true }).click();
          const sugarRow = page.getByRole('row').filter({ hasText: lang === 'ta' ? 'சர்க்கரை' : 'Sugar' });
          await expect(sugarRow).toContainText(t('labels.qrCarries', { code: 'T3' }));
          await expect(sugarRow).not.toContainText(t('labels.noBarcode'));
          await expect(labels).toHaveCount(5);
          expect(await read(4)).toEqual(['QRCode T3']);
          expect(await fits()).toEqual([]);
          await expectNothingCutOff(page);
          await page.screenshot({ path: test.info().outputPath(`41-labels-qr-${lang}.png`), fullPage: true, scale: 'css' });
          // On paper the same: each label at the corner of its own page, the QR code whole.
          await page.emulateMedia({ media: 'print' });
          const first = (await labels.first().boundingBox()) as { x: number; y: number };
          expect([Math.round(first.x), Math.round(first.y)]).toEqual([0, 0]);
          for (let i = 0; i < 5; i++) expect(await read(i), `QR label ${i} as printed`).toEqual([i < 3 ? 'QRCode 8901030895500' : i === 3 ? 'QRCode 0400000000015' : 'QRCode T3']);
          await page.emulateMedia({ media: 'screen' });

          // ---- an item kept by batch: the label names the batch and its expiry date, in words and in the QR code ----
          const tea = lang === 'ta' ? 'தேயிலை 250 கி' : 'Tea 250 g';
          const expiry = new Date(Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())}T00:00:00Z`) + 10 * 86_400_000).toISOString().slice(0, 10);
          const onLabel = `${expiry.slice(8, 10)}/${expiry.slice(5, 7)}/${expiry.slice(2, 4)}`;
          await page.getByLabel(t('labels.addItem'), { exact: true }).fill('Tea');
          await page.getByRole('button', { name: `${t('purchases.add')}: ${tea}`, exact: true }).click();
          const teaRow = page.getByRole('row').filter({ hasText: tea });
          const batch = page.getByLabel(`${t('labels.batch')}: ${tea}`, { exact: true });
          // The batch past its date was written off and is not offered. Of those in stock the first to expire is
          // proposed, as the stock itself is used.
          await expect(batch.locator('option', { hasText: 'T-OLD' })).toHaveCount(0);
          await expect(batch.locator('option', { hasText: 'T-NEW' })).toHaveCount(1);
          await expect(batch.locator('option').first()).toHaveText(t('labels.batch.none'));
          await expect(batch.locator('option:checked')).toHaveText(`T-NEW · ${t('labels.exp')} ${onLabel}`);
          await expect(labels).toHaveCount(6);
          const batchCode = `W1*8901030895494*BT-NEW*E${expiry.slice(2, 4)}${expiry.slice(5, 7)}${expiry.slice(8, 10)}`;
          expect(await read(5)).toEqual([`QRCode ${batchCode}`]);
          await expect(labels.nth(5)).toContainText(`${t('labels.exp')} ${onLabel} · T-NEW`);
          // The row says word for word what the QR code holds.
          await expect(teaRow).toContainText(t('labels.qrCarries', { code: batchCode }));
          expect(await fits()).toEqual([]);
          // What the QR code says of the batch is what the counter will be told.
          const named = (await (await page.request.get(`/api/v1/catalogue/scan?code=${encodeURIComponent(batchCode)}`)).json()) as { how: string; quantity: number; price: number; batchNo: string; expiryDate: string; product: { name: string } };
          expect([named.how, named.product.name, named.quantity, named.price, named.batchNo, named.expiryDate]).toEqual(['label', 'Tea 250 g', 1, 115, 'T-NEW', expiry]);
          await labels.nth(5).screenshot({ path: test.info().outputPath(`43-label-qr-batch-${lang}.png`) });
          await teaRow.screenshot({ path: test.info().outputPath(`44-labels-batch-row-${lang}.png`), scale: 'css' });
          // Without a batch the QR code is the item's number again, and the label says nothing of a batch.
          await batch.selectOption('');
          expect(await read(5)).toEqual(['QRCode 8901030895494']);
          await expect(labels.nth(5)).not.toContainText('T-NEW');
          await batch.selectOption({ label: `T-NEW · ${t('labels.exp')} ${onLabel}` });
          expect(await read(5)).toEqual([`QRCode ${batchCode}`]);

          // Back to bars: the item without a barcode has no label again, and the page says why. A barcode has no
          // room for a batch either, and the page says that too.
          await code.selectOption('barcode');
          await expect(sugarRow).toContainText(t('labels.noBarcode'));
          await expect(teaRow).toContainText(t('labels.batch.barcodeHint'));
          await expect(page.getByLabel(`${t('labels.batch')}: ${tea}`, { exact: true })).toHaveCount(0);
          await expect(labels).toHaveCount(5);
          expect(await read(0)).toEqual(['EAN13 8901030895500']);
          expect(await read(4)).toEqual(['EAN13 8901030895494']);
          await expect(labels.nth(4)).not.toContainText('T-NEW');

          // ---- from the list of products straight to the label of one item ----
          await page.getByRole('link', { name: t('nav.products'), exact: true }).click();
          await page.getByLabel(t('products.search'), { exact: true }).fill('Sunflower');
          await page.getByRole('row').filter({ hasText: 'Sunflower Oil 1 L' }).getByRole('link', { name: new RegExp(`^${t('products.label')}`) }).click();
          await expectPath(page, '/app/labels');
          await expect(labels).toHaveCount(1);
          expect(await read(0)).toEqual(['EAN13 8901030895487']);
        });
      });

      test.describe('someone who does not manage the catalogue', () => {
        test.use({ storageState: { cookies: [], origins: [] }, deviceScaleFactor: 203.2 / 96 });

        test('a cashier prints labels with what the shop has set up, and is not offered what only the owner or a manager may do', async ({ page }) => {
          const sugar = lang === 'ta' ? 'சர்க்கரை' : 'Sugar';
          const dal = lang === 'ta' ? 'துவரம் பருப்பு' : 'Toor Dal';
          const labels = page.getByTestId('label');
          await signIn(page, cashierPhone);
          await page.getByRole('link', { name: t('nav.labels'), exact: true }).click();
          await expectPath(page, '/app/labels');

          // An item without a barcode: the cashier is told who can give it one, and is given no button for it.
          await page.getByLabel(t('labels.addItem'), { exact: true }).fill('Sugar');
          await page.getByRole('button', { name: `${t('purchases.add')}: ${sugar}`, exact: true }).click();
          const row = page.getByRole('row').filter({ hasText: sugar });
          await expect(row).toContainText(t('labels.noBarcode'));
          await expect(row).toContainText(t('labels.askManager'));
          await expect(page.getByRole('button', { name: new RegExp(`^${t('labels.giveBarcode')}`) })).toHaveCount(0);
          await expect(labels).toHaveCount(0);

          // The shop's barcodes are told, not offered for change.
          await page.getByText(t('labels.scheme.title'), { exact: true }).click();
          await expect(page.getByText(t('labels.scheme.readonly.item', { prefix: '04' }), { exact: true })).toBeVisible();
          await expect(page.getByText(t('labels.scheme.readonly.weighed', { prefix: '21' }), { exact: true })).toBeVisible();
          await expect(page.getByRole('button', { name: t('labels.scheme.save'), exact: true })).toHaveCount(0);

          // A weighed label of an item that has its scale code: half a kilogram of dal.
          await page.getByLabel(t('labels.kind.weighed'), { exact: true }).check();
          await page.getByLabel(t('labels.weighed.choose'), { exact: true }).fill('Toor');
          await page.getByRole('button', { name: `${t('purchases.add')}: ${dal}`, exact: true }).click();
          await expect(page.getByRole('button', { name: t('labels.scaleCode.save'), exact: true })).toHaveCount(0);
          await expect(page.getByRole('button', { name: t('labels.scaleCode.next'), exact: true })).toHaveCount(0);
          await page.getByLabel(t('labels.weighed.weight', { unit: lang === 'ta' ? 'கிலோ' : 'Kilogram' }), { exact: true }).fill('0.5');
          await expect(labels).toHaveCount(1);
          await expect(labels.first()).toContainText('₹70.00');
          // 21, scale code 00001, verifier 7, weight 0500, check digit 8: worked by hand.
          expect(await barcodesIn(await labels.first().screenshot())).toEqual(['EAN13 2100001705008']);

          // ---- what goods cost is not for the counter: no such column on the lists a cashier reads ----
          await page.getByRole('link', { name: t('nav.expiry'), exact: true }).click();
          await expectPath(page, '/app/expiry');
          await expect(page.getByRole('columnheader', { name: t('stock.batch'), exact: true })).toBeVisible();
          await expect(page.getByText(t('expiry.summary.expired'), { exact: true })).toBeVisible();
          await expect(page.getByRole('columnheader', { name: t('expiry.value'), exact: true })).toHaveCount(0);
          await expect(page.locator('main')).not.toContainText('₹');
          // Nor are a day's takings, nor what a counter may take off.
          await page.goto('/app/terminals');
          await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('terminals.title'));
          await expect(page.getByLabel(t('terminals.discount'), { exact: true })).toHaveCount(0);
          await expect(page.getByRole('link', { name: t('nav.bills'), exact: true })).toHaveCount(0);
          await page.getByRole('link', { name: t('nav.labels'), exact: true }).click();
          await expectPath(page, '/app/labels');

          // ---- a pack label says who packs, and only the owner can say that ----
          await page.getByRole('link', { name: t('pack.title'), exact: true }).click();
          await expectPath(page, '/app/labels/pack');
          await expect(page.getByTestId('pack-ask-owner')).toHaveText(t('pack.declared.askOwner'));
          await expect(page.getByLabel(t('pack.packerName'), { exact: true })).toHaveCount(0);
          await expect(page.getByRole('button', { name: t('pack.declared.save'), exact: true })).toHaveCount(0);
          await page.getByLabel(t('pack.choose'), { exact: true }).fill('Detergent');
          await page.getByRole('button', { name: `${t('purchases.add')}: ${{ ta: 'சலவைத் தூள் 1 கி', en: 'Detergent Powder 1 kg' }[lang]}`, exact: true }).click();
          await page.getByLabel(t('pack.unit'), { exact: true }).selectOption('kg');
          await page.getByLabel(t('pack.quantity'), { exact: true }).fill('1');
          await page.getByLabel(t('pack.made'), { exact: true }).fill(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()).slice(0, 7));
          // Everything else is there; the label is still not drawn, and not printed.
          await expect(page.getByTestId('pack-problems').locator('li')).toHaveText([t('pack.problem.DECLARATIONS_NEEDED')]);
          await expect(labels).toHaveCount(0);
          await expect(page.getByRole('button', { name: t('labels.print'), exact: true })).toBeDisabled();
          await page.getByRole('button', { name: t('common.signOut'), exact: true }).click();
        });
      });

      test.describe('a pack made up in advance', () => {
        test.use({ deviceScaleFactor: 203.2 / 96 });

        test('the owner prints a pack label: the shop says once who packs, every declaration the rules ask for is on the label in English, and a label with something missing or too full is not printed', async ({ page }) => {
          const detergent = { ta: 'சலவைத் தூள் 1 கி', en: 'Detergent Powder 1 kg' }[lang];
          const soda = { ta: 'சலவை சோடா', en: 'Washing Soda' }[lang];
          const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
          const day = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
          // The first day of this month and thirty-one days: always a day of next month.
          const nextMonth = new Date(Date.parse(`${today.slice(0, 7)}-01T00:00:00Z`) + 31 * 86_400_000).toISOString().slice(0, 7);
          const made = `MFD.: ${today.slice(5, 7)}/${today.slice(0, 4)}`;
          const packedBy = 'PACKED BY: MURUGAN STORES, 12 CAR STREET, MADURAI, TAMIL NADU 625001';
          const care = 'CONSUMER CARE: MURUGAN STORES, AT THE ADDRESS ABOVE, PHONE: 9876543210, E-MAIL: CARE@EXAMPLE.COM';
          const declared = { packerName: 'Murugan Stores', packerAddress: '12 Car Street, Madurai, Tamil Nadu 625001', careName: 'Murugan Stores', careAddress: '', carePhone: '9876543210', careEmail: 'care@example.com' };
          const labels = page.getByTestId('label');
          const problems = page.getByTestId('pack-problems').locator('li');
          const print = page.getByRole('button', { name: t('labels.print'), exact: true });
          const field = (key: string) => page.getByLabel(t(key), { exact: true });
          const stored = async () => ((await (await page.request.get('/api/v1/settings')).json()) as Record<string, unknown>)['labels.pack_declarations'];
          /** The label as a buyer reads it, line by line. */
          const lines = async () => (await labels.first().innerText()).split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
          /** Looked at from outside the page's own check: what reaches past the edge of a label, and what lies over what. */
          const outside = () =>
            page.evaluate(() =>
              Array.from(document.querySelectorAll<HTMLElement>('.ws-pack')).flatMap((label, n) => {
                const box = label.getBoundingClientRect();
                const out: string[] = [];
                const parts = Array.from(label.children).map((el) => ({ name: String(el.getAttribute('class')), box: el.getBoundingClientRect() }));
                for (let i = 1; i < parts.length; i++) {
                  if (parts[i].box.top < parts[i - 1].box.bottom - 0.5) out.push(`label ${n}: ${parts[i].name} lies over ${parts[i - 1].name}`);
                }
                for (const part of parts) {
                  if (part.box.left < box.left - 0.5 || part.box.right > box.right + 0.5 || part.box.top < box.top - 0.5 || part.box.bottom > box.bottom + 0.5) out.push(`label ${n}: ${part.name} reaches past the label`);
                }
                return out;
              }),
            );

          await page.goto('/app');
          await page.getByRole('link', { name: t('nav.labels'), exact: true }).click();
          await expectPath(page, '/app/labels');
          await expect(page.getByTestId('pack-link')).toContainText(t('labels.packHelp'));
          await page.getByRole('link', { name: t('pack.title'), exact: true }).click();
          await expectPath(page, '/app/labels/pack');
          await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('pack.title'));
          // What this label is not, said before anything is asked.
          await expect(page.getByTestId('pack-notice')).toHaveText(t('pack.notice'));
          for (const key of ['pack.know.whole', 'pack.know.register', 'pack.know.small', 'pack.know.other']) await expect(page.getByText(t(key), { exact: true })).toBeVisible();

          // ---- who packs, and where a buyer can complain: said once, in English, whole ----
          expect(await stored()).toBeNull();
          await expect(field('pack.packerName')).toBeVisible();
          await field('pack.packerName').fill('முருகன் மளிகை');
          await field('pack.packerAddress').fill('12 Car Street, Madurai');
          await field('pack.careName').fill('Murugan Stores');
          await field('pack.careAddress').fill('');
          await field('pack.carePhone').fill('phone');
          await field('pack.careEmail').fill('');
          await page.getByRole('button', { name: t('pack.declared.save'), exact: true }).click();
          for (const code of ['ENGLISH_NEEDED', 'PIN_NEEDED', 'PHONE_FORMAT', 'REQUIRED']) await expect(page.getByText(t(`pack.error.${code}`), { exact: true })).toBeVisible();
          for (const key of ['pack.packerName', 'pack.packerAddress', 'pack.carePhone', 'pack.careEmail']) await expect(field(key)).toHaveAttribute('aria-invalid', 'true');
          await expect(field('pack.careName')).not.toHaveAttribute('aria-invalid', 'true');
          expect(await stored()).toBeNull();
          await page.screenshot({ path: test.info().outputPath(`47-pack-declarations-${lang}.png`), fullPage: true, scale: 'css' });
          await field('pack.packerName').fill(declared.packerName);
          await field('pack.packerAddress').fill(declared.packerAddress);
          await field('pack.carePhone').fill(declared.carePhone);
          await field('pack.careEmail').fill(declared.careEmail);
          await page.getByRole('button', { name: t('pack.declared.save'), exact: true }).click();
          await expect(page.getByText(t('pack.declared.saved'), { exact: true })).toBeVisible();
          await expect(page.getByTestId('pack-declared')).toContainText('Murugan Stores, 12 Car Street, Madurai, Tamil Nadu 625001');
          await expect(page.getByTestId('pack-declared')).toContainText('Murugan Stores · 9876543210 · care@example.com');
          await expect(field('pack.packerName')).toHaveCount(0);
          expect(await stored()).toEqual(declared);

          // ---- an item that is itself the pack: sold by the piece, holding one kilogram ----
          await field('pack.choose').fill('Detergent');
          await page.getByRole('button', { name: `${t('purchases.add')}: ${detergent}`, exact: true }).click();
          await expect(field('pack.name')).toHaveValue('Detergent Powder 1 kg');
          await expect(field('pack.unit')).toHaveValue('piece');
          // Nothing is taken for granted: the quantity, the price and the month of manufacture are asked for.
          await expect(problems).toHaveText([t('pack.problem.QUANTITY_NEEDED'), t('pack.problem.MRP_NEEDED'), t('pack.problem.MADE_NEEDED')]);
          await expect(labels).toHaveCount(0);
          await expect(print).toBeDisabled();
          await field('pack.name').fill('Detergent Powder');
          await field('pack.unit').selectOption('kg');
          await field('pack.quantity').fill('1');
          // The item is the pack, so its own MRP is proposed.
          await expect(field('pack.mrp')).toHaveValue('99.00');
          await expect(problems).toHaveText([t('pack.problem.MADE_NEEDED')]);
          await expect(field('pack.made')).toHaveValue('');
          await field('pack.made').fill(today.slice(0, 7));
          await expect(labels).toHaveCount(1);
          await expect(page.getByTestId('pack-problems')).toHaveCount(0);
          // Exactly one kilogram: the price of the pack is the unit sale price, and no line says it twice.
          await expect.poll(lines).toEqual(['DETERGENT POWDER', 'சலவைத் தூள் 1 கி', 'NET QUANTITY: 1 kg', 'MRP ₹99.00 (INCLUSIVE OF ALL TAXES)', made, packedBy, care]);
          await expect(labels.first().locator('.ws-pack__unit')).toHaveText(['kg']);
          await expect(print).toBeEnabled();
          await expect.poll(outside).toEqual([]);

          // Below one kilogram it is said in grams, with the price of one gram: 99 / 500 = 0.198.
          await field('pack.quantity').fill('0.5');
          await expect.poll(lines).toEqual(['DETERGENT POWDER', 'சலவைத் தூள் 1 கி', 'NET QUANTITY: 500 g', 'MRP ₹99.00 (INCLUSIVE OF ALL TAXES)', 'UNIT SALE PRICE: ₹0.20 PER g', made, packedBy, care]);
          // By number: six of the item at its price, and the price of one.
          await field('pack.unit').selectOption('piece');
          await field('pack.quantity').fill('6');
          await expect(field('pack.mrp')).toHaveValue('594.00');
          await expect.poll(lines).toEqual(['DETERGENT POWDER', 'சலவைத் தூள் 1 கி', 'NET QUANTITY: 6 PIECES', 'MRP ₹594.00 (INCLUSIVE OF ALL TAXES)', 'UNIT SALE PRICE: ₹99.00 PER PIECE', made, packedBy, care]);
          await expect(labels.first().locator('.ws-pack__unit')).toHaveCount(0);
          await field('pack.quantity').fill('2.5');
          await expect(problems).toHaveText([t('pack.problem.NUMBER_NOT_WHOLE')]);
          await expect(labels).toHaveCount(0);
          // A price that was typed is kept when the quantity changes: 95 / 500 = 0.19.
          await field('pack.unit').selectOption('kg');
          await field('pack.mrp').fill('95');
          await field('pack.quantity').fill('0.5');
          await expect.poll(async () => (await lines()).slice(2, 5)).toEqual(['NET QUANTITY: 500 g', 'MRP ₹95.00 (INCLUSIVE OF ALL TAXES)', 'UNIT SALE PRICE: ₹0.19 PER g']);
          await field('pack.quantity').fill('1');

          // ---- what cannot be true is not printed ----
          await field('pack.name').fill('சலவைத் தூள்');
          await expect(problems).toHaveText([t('pack.problem.NAME_NOT_ENGLISH')]);
          await expect(labels).toHaveCount(0);
          await expect(print).toBeDisabled();
          await field('pack.name').fill('Detergent Powder');
          await field('pack.made').fill(nextMonth);
          await expect(problems).toHaveText([t('pack.problem.MADE_IN_FUTURE')]);
          await field('pack.made').fill(today.slice(0, 7));
          await field('pack.bestBefore').fill(day(-1));
          await expect(problems).toHaveText([t('pack.problem.BEST_BEFORE_PAST')]);
          await field('pack.bestBefore').fill(day(180));
          await field('pack.madeBy').fill('காவேரி கெமிக்கல்ஸ்');
          await expect(problems).toHaveText([t('pack.problem.MADE_BY_NOT_ENGLISH')]);
          await expect(labels).toHaveCount(0);
          // Where someone else made the goods, the maker is named before the packer; and a date for what does not keep.
          await field('pack.madeBy').fill('Kaveri Chemicals, 4 Salt Road, Tuticorin, Tamil Nadu 628001');
          const best = `BEST BEFORE: ${day(180).slice(8, 10)}/${day(180).slice(5, 7)}/${day(180).slice(0, 4)}`;
          await expect.poll(lines).toEqual(['DETERGENT POWDER', 'சலவைத் தூள் 1 கி', 'NET QUANTITY: 1 kg', 'MRP ₹95.00 (INCLUSIVE OF ALL TAXES)', made, best, 'MANUFACTURED BY: KAVERI CHEMICALS, 4 SALT ROAD, TUTICORIN, TAMIL NADU 628001', packedBy, care]);
          await field('pack.madeBy').fill('');
          await field('pack.bestBefore').fill('');
          await expect.poll(lines).toHaveLength(7);

          // ---- the height of the letters follows the size of the pack, and a label holds what it holds ----
          const paper = async () => {
            const box = (await labels.first().boundingBox()) as { width: number; height: number };
            return [Math.round(mm(box.width)), Math.round(mm(box.height))];
          };
          const letters = () =>
            labels.first().evaluate((label) =>
              Array.from(label.querySelectorAll<HTMLElement>('.ws-pack__name, .ws-pack__line')).map((el) => ({
                name: el.className,
                sizeMm: (parseFloat(getComputedStyle(el).fontSize) * 25.4) / 96,
                adjust: getComputedStyle(el).getPropertyValue('font-size-adjust'),
                // The words of the line itself, without the symbol of a unit.
                own: Array.from(el.childNodes)
                  .filter((node) => node.nodeType === Node.TEXT_NODE)
                  .map((node) => node.textContent)
                  .join(''),
              })),
            );
          // A pack whose front is between 50 and 100 cm², as the page starts: letters of 1.5 mm at least, on 75 by 50 mm.
          await expect(labels.first()).toHaveClass(/ws-pack--h15/);
          await expect(page.getByTestId('pack-height')).toHaveText(t('pack.areaHelp', { mm: 1.5 }));
          await expect.poll(paper).toEqual([75, 50]);
          // A larger pack asks for letters of 2.5 mm, and this paper no longer holds them: said, shown, and not printed.
          await field('pack.area').selectOption('upTo500');
          await expect(labels.first()).toHaveClass(/ws-pack--h25/);
          await expect(page.getByTestId('pack-height')).toHaveText(t('pack.areaHelp', { mm: 2.5 }));
          await expect(problems).toHaveText([t('pack.problem.tooFull')]);
          await expect(labels).toHaveCount(1);
          await expect(print).toBeDisabled();
          await expect.poll(outside).not.toEqual([]);
          await field('labels.size').selectOption('100x75');
          await expect(page.getByTestId('pack-problems')).toHaveCount(0);
          await expect(print).toBeEnabled();
          await expect.poll(paper).toEqual([100, 75]);
          await expect.poll(outside).toEqual([]);
          // Every declaration is drawn in the letters measured in the scenario below, the name larger; and none has a small letter of its own.
          for (const line of await letters()) {
            expect(line.sizeMm, line.name).toBeCloseTo(2.5 * 1.572 * (line.name.includes('ws-pack__name') ? 1.2 : 1), 2);
            expect(line.adjust, line.name).toBe('cap-height 0.7');
            expect(line.own, line.name).not.toMatch(/[a-z]/);
          }
          await page.screenshot({ path: test.info().outputPath(`45-pack-labels-${lang}.png`), fullPage: true, scale: 'css' });
          await labels.first().screenshot({ path: test.info().outputPath(`46-pack-label-${lang}.png`) });
          await field('pack.area').selectOption('upTo2500');
          await expect(page.getByTestId('pack-height')).toHaveText(t('pack.areaHelp', { mm: 4 }));
          await expect(problems).toHaveText([t('pack.problem.tooFull')]);
          await field('labels.size').selectOption('100x150');
          await expect(page.getByTestId('pack-problems')).toHaveCount(0);
          await expect.poll(paper).toEqual([100, 150]);
          await expect.poll(outside).toEqual([]);
          await expectNothingCutOff(page);
          // On a phone the label is wider than the screen. It stays the size of its paper and is judged as before;
          // it scrolls in its own frame, and the page does not scroll sideways.
          const screen = page.viewportSize() as { width: number; height: number };
          await page.setViewportSize({ width: 360, height: 740 });
          await expect.poll(paper).toEqual([100, 150]);
          await expect(page.getByTestId('pack-problems')).toHaveCount(0);
          await expect(print).toBeEnabled();
          await expectNoSidewaysScroll(page);
          expect(await page.getByTestId('label-sheet').evaluate((sheet) => sheet.scrollWidth > sheet.clientWidth)).toBe(true);
          await page.setViewportSize(screen);
          // The largest packs ask for letters of 6 mm: no label of these sizes holds the declarations, and the page says so.
          await field('pack.area').selectOption('above2500');
          await expect(page.getByTestId('pack-height')).toHaveText(t('pack.areaHelp', { mm: 6 }));
          // There is no larger label to choose, and the page does not send anyone looking for one.
          await expect(problems).toHaveText([t('pack.problem.tooFullLargest')]);
          await expect(print).toBeDisabled();
          // The smallest letters on the smallest paper.
          await field('pack.area').selectOption('upTo50');
          await field('labels.size').selectOption('50x38');
          await expect(labels.first()).toHaveClass(/ws-pack--h10/);
          await expect(page.getByTestId('pack-problems')).toHaveCount(0);
          await expect.poll(paper).toEqual([50, 38]);
          await expect.poll(outside).toEqual([]);
          // As a printer of 203 dots to the inch draws them: no letter or numeral lower than the height asked for.
          for (const [heightClass, least] of [['h10', 1], ['h15', 1.5], ['h25', 2.5]] as const) {
            const dots = await measurePackLetters(page, heightClass);
            expect(dots.block.height, `${heightClass}: the measuring block`).toBeCloseTo(mm(20), 0);
            for (const letter of dots.letters) expect(letter.height, `${heightClass} in printer dots: ${letter.glyph} is ${letter.height.toFixed(3)} mm`).toBeGreaterThanOrEqual(least - 0.001);
          }

          // ---- a code beside the declarations, as the person printing chooses; it must tell the counter the truth ----
          const units = { PCS: { ta: 'எண்ணிக்கை', en: 'Piece' }[lang], KG: { ta: 'கிலோ', en: 'Kilogram' }[lang] };
          const held = (unit: keyof typeof units) => page.getByLabel(t('pack.held', { unit: units[unit] }), { exact: true });
          const code = async () => barcodesIn(await labels.first().screenshot());
          const scan = async (text: string) => (await (await page.request.get(`/api/v1/catalogue/scan?code=${encodeURIComponent(text)}`)).json()) as { how: string; quantity: number; price: number; expiryDate?: string; product: { name: string } };
          await field('pack.area').selectOption('upTo100');
          await field('labels.size').selectOption('100x75');
          await expect(labels.first().locator('svg')).toHaveCount(0);
          // Without a code there is nothing to tell the counter, and nothing is asked.
          await expect(held('PCS')).toHaveCount(0);
          await field('labels.code').selectOption('barcode');
          // The item is the pack, so one pack is one of it, and the item's own barcode says just that.
          await expect(held('PCS')).toHaveValue('1');
          await expect.poll(code).toEqual(['EAN13 8901030895524']);
          await expect(page.getByTestId('pack-scan')).toHaveText(t('pack.scan.barcode', { item: detergent, quantity: 1, unit: units.PCS }));
          await expect.poll(outside).toEqual([]);
          // A pack of six is not what a barcode says: the counter would take one for it. The label is not printed.
          await field('pack.unit').selectOption('piece');
          await field('pack.quantity').fill('6');
          await expect(held('PCS')).toHaveValue('6');
          await expect(problems).toHaveText([t('pack.problem.barcodeOne', { unit: units.PCS })]);
          await expect(print).toBeDisabled();
          await expect(page.getByTestId('pack-scan')).toHaveCount(0);
          // A QR code says six.
          await field('labels.code').selectOption('qr');
          await expect.poll(code).toEqual(['QRCode W1*8901030895524*Q6*P95.00']);
          await expect(page.getByTestId('pack-scan')).toHaveText(t('pack.scan.qr', { item: detergent, quantity: 6, unit: units.PCS, price: '₹95.00' }));
          // Unless the six are one of the item, as with a carton that is sold as one: the person says so, and the code follows.
          await held('PCS').fill('1');
          await expect.poll(code).toEqual(['QRCode W1*8901030895524*Q1*P95.00']);
          await held('PCS').fill('1.5');
          await expect(problems).toHaveText([t('pack.problem.heldWhole', { unit: units.PCS })]);
          await held('PCS').fill('');
          await expect(problems).toHaveText([t('pack.problem.held')]);
          await expect(print).toBeDisabled();
          // Another quantity: what was typed for the last one is not kept, it is asked again.
          await held('PCS').fill('1');
          await expect(page.getByTestId('pack-problems')).toHaveCount(0);
          await field('pack.quantity').fill('12');
          await expect(held('PCS')).toHaveValue('');
          await expect(problems).toHaveText([t('pack.problem.held')]);
          await held('PCS').fill('1');
          await field('pack.unit').selectOption('kg');
          await field('pack.quantity').fill('1');
          await held('PCS').fill('1');
          await expect.poll(code).toEqual(['QRCode W1*8901030895524*Q1*P95.00']);
          const one = await scan('W1*8901030895524*Q1*P95.00');
          expect([one.how, one.quantity, one.price, one.product.name]).toEqual(['label', 1, 95, 'Detergent Powder 1 kg']);
          await expect.poll(outside).toEqual([]);
          await expect(print).toBeEnabled();

          // ---- on paper: the labels and nothing else, each a page of its own size ----
          await field('labels.copies').fill('0');
          await expect(problems).toHaveText([t('pack.problem.copies')]);
          await expect(print).toBeDisabled();
          await field('labels.copies').fill('2');
          await expect(labels).toHaveCount(2);
          await page.emulateMedia({ media: 'print' });
          await expect(page.getByRole('heading', { level: 1 })).toBeHidden();
          await expect(page.getByTestId('pack-notice')).toBeHidden();
          await expect(print).toBeHidden();
          const corner = (await labels.first().boundingBox()) as { x: number; y: number; width: number; height: number };
          expect([Math.round(corner.x), Math.round(corner.y)]).toEqual([0, 0]);
          expect(mm(corner.width)).toBeCloseTo(100, 1);
          await expect.poll(async () => barcodesIn(await labels.nth(1).screenshot())).toEqual(['QRCode W1*8901030895524*Q1*P95.00']);
          const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1');
          // Two labels, two pages of 100 by 75 mm (283.46 by 212.60 points).
          const pages = [...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map((m) => [Math.round(Number(m[1])), Math.round(Number(m[2]))]);
          expect(pages).toEqual([[283, 213], [283, 213]]);
          await page.emulateMedia({ media: 'screen' });
          await field('labels.copies').fill('1');

          // ---- an item sold loose by weight, packed in advance: a quarter of a kilogram ----
          const added = await page.request.post('/api/v1/catalogue/products', { data: { sku: 'WS1', name: 'Washing Soda', name_ta: 'சலவை சோடா', unit: 'KG', tax_class: 'GST18', hsn: '2836', selling_price: 60, is_loose: true } });
          expect(added.status()).toBe(201);
          const product = (await added.json()) as { id: string; variant: { sku: string } };
          const sku = product.variant.sku;
          await page.getByRole('button', { name: t('labels.weighed.change'), exact: true }).click();
          await field('pack.choose').fill('Washing');
          await page.getByRole('button', { name: `${t('purchases.add')}: ${soda}`, exact: true }).click();
          await expect(field('pack.name')).toHaveValue('Washing Soda');
          await expect(field('pack.unit')).toHaveValue('kg');
          // Another item, another month of manufacture: it is asked for again.
          await expect(field('pack.made')).toHaveValue('');
          await field('pack.quantity').fill('0.25');
          // A quarter of a kilogram at 60 a kilogram.
          await expect(field('pack.mrp')).toHaveValue('15.00');
          await field('pack.made').fill(today.slice(0, 7));
          await field('labels.code').selectOption('none');
          // 15 / 250 = 0.06 a gram.
          await expect.poll(lines).toEqual(['WASHING SODA', 'சலவை சோடா', 'NET QUANTITY: 250 g', 'MRP ₹15.00 (INCLUSIVE OF ALL TAXES)', 'UNIT SALE PRICE: ₹0.06 PER g', made, packedBy, care]);
          // The code says how much of the item the pack holds, in the unit the item is sold in, and the last day it is sold.
          await field('labels.code').selectOption('qr');
          await expect(held('KG')).toHaveValue('0.25');
          await field('pack.bestBefore').fill(day(180));
          const packCode = `W1*${sku}*Q0.25*P15.00*E${day(180).slice(2, 4)}${day(180).slice(5, 7)}${day(180).slice(8, 10)}`;
          await expect.poll(code).toEqual([`QRCode ${packCode}`]);
          await expect(page.getByTestId('pack-scan')).toHaveText(t('pack.scan.qr', { item: soda, quantity: 0.25, unit: units.KG, price: '₹15.00' }));
          const pack = await scan(packCode);
          expect([pack.how, pack.quantity, pack.price, pack.expiryDate, pack.product.name]).toEqual(['label', 0.25, 15, day(180), 'Washing Soda']);
          // Given a barcode of its own, the item still cannot be told from it by the quarter: 1 kg would be billed.
          expect((await page.request.post(`/api/v1/catalogue/products/${product.id}/barcode`)).status()).toBe(200);
          await page.getByRole('button', { name: t('labels.weighed.change'), exact: true }).click();
          await field('pack.choose').fill('Washing');
          await page.getByRole('button', { name: `${t('purchases.add')}: ${soda}`, exact: true }).click();
          await field('labels.code').selectOption('barcode');
          await field('pack.made').fill(today.slice(0, 7));
          await field('pack.quantity').fill('0.25');
          await expect(problems).toHaveText([t('pack.problem.barcodeOne', { unit: units.KG })]);
          await expect(print).toBeDisabled();
          await field('pack.quantity').fill('1');
          await expect(page.getByTestId('pack-problems')).toHaveCount(0);
          await expect(print).toBeEnabled();
          // Millilitres of an item sold by the kilogram: how much of it that is does not follow, so neither price nor quantity is made up.
          await field('labels.code').selectOption('qr');
          await field('pack.unit').selectOption('ml');
          await field('pack.quantity').fill('250');
          await expect(held('KG')).toHaveValue('');
          await expect(field('pack.mrp')).toHaveValue('');
          await expect(problems).toHaveText([t('pack.problem.MRP_NEEDED')]);
          await field('pack.mrp').fill('18');
          await expect(problems).toHaveText([t('pack.problem.held')]);
          await held('KG').fill('0.3125');
          await expect(problems).toHaveText([t('pack.problem.heldFine', { unit: units.KG, decimals: 3 })]);
          await held('KG').fill('0.31');
          await expect(page.getByTestId('pack-problems')).toHaveCount(0);
          await expect(page.getByTestId('pack-scan')).toHaveText(t('pack.scan.qr', { item: soda, quantity: 0.31, unit: units.KG, price: '₹18.00' }));
          await page.screenshot({ path: test.info().outputPath(`48-pack-label-code-${lang}.png`), fullPage: true, scale: 'css' });
          await expect.poll(outside).toEqual([]);
          await expectNoSidewaysScroll(page);
        });
      });

      test.describe('the letters of a pack label', () => {
        // Thirty dots to the millimetre: a letter one millimetre high is measured to a thirtieth of it.
        test.use({ deviceScaleFactor: 8 });

        test('every letter and numeral of a declaration is at least as high as the rules ask for a pack of that size, and no narrower than a third of its height', async ({ page }) => {
          await page.goto('/app/labels/pack');
          await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('pack.title'));
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          for (const [heightClass, least] of [['h10', 1], ['h15', 1.5], ['h25', 2.5], ['h40', 4], ['h60', 6]] as const) {
            const measured = await measurePackLetters(page, heightClass);
            // The measuring is right: the block of twenty by forty pixels is found as that, to a hundredth of a millimetre.
            expect(measured.photographed, `${heightClass}: the photograph is of the drawing`).toBeCloseTo(1, 2);
            expect(measured.block.height, `${heightClass}: the height of the block`).toBeCloseTo(mm(20), 2);
            expect(measured.block.width, `${heightClass}: the width of the block`).toBeCloseTo(mm(40), 2);
            expect(measured.letters).toHaveLength(PACK_CAPITALS.length + PACK_UNIT_LETTERS.length);
            const lowest = (unit: boolean) => measured.letters.filter((l) => l.unit === unit).reduce((a, b) => (b.height < a.height ? b : a));
            const highest = (unit: boolean) => measured.letters.filter((l) => l.unit === unit).reduce((a, b) => (b.height > a.height ? b : a));
            console.log(
              `pack letters ${lang} ${heightClass}: least ${least} mm; capitals and numerals ${lowest(false).height.toFixed(3)} (${lowest(false).glyph}) to ${highest(false).height.toFixed(3)} (${highest(false).glyph}) mm; unit letters ${lowest(true).height.toFixed(3)} (${lowest(true).glyph}) to ${highest(true).height.toFixed(3)} (${highest(true).glyph}) mm`,
            );
            const name = (letter: PackLetters['letters'][number]) => `${heightClass}: ${['the letter', 'the unit letter'][Number(letter.unit)]} ${letter.glyph}, ${letter.height.toFixed(3)} mm high and ${letter.width.toFixed(3)} mm wide`;
            for (const letter of measured.letters) {
              expect(letter.height, name(letter)).toBeGreaterThanOrEqual(least);
              // And not out of all proportion: letters far larger than asked would fit on no paper.
              expect(letter.height, name(letter)).toBeLessThan(least * [1.35, 1.9][Number(letter.unit)]);
            }
            // Rule 7(3): no narrower than a third of its height, but for 1, I and l.
            for (const letter of measured.letters.filter((l) => !'1Il'.includes(l.glyph))) expect(letter.width, name(letter)).toBeGreaterThanOrEqual(letter.height / 3);
            // How it is done, after what was measured: a capital is 0.7 of the font size in any font, and the font size 1.572 times the height asked for.
            expect(measured.adjust, heightClass).toBe('cap-height 0.7');
            expect(measured.fontSizeMm, heightClass).toBeCloseTo(least * 1.572, 2);
          }
        });

        test('around the net quantity nothing is printed: above and below for the height of its numerals, to the left and right for twice that', async ({ page }) => {
          await page.goto('/app/labels/pack');
          // The shop's declarations are there since the scenario before.
          await expect(page.getByTestId('pack-declared')).toBeVisible();
          await page.getByLabel(t('pack.choose'), { exact: true }).fill('Detergent');
          await page.getByRole('button', { name: `${t('purchases.add')}: ${{ ta: 'சலவைத் தூள் 1 கி', en: 'Detergent Powder 1 kg' }[lang]}`, exact: true }).click();
          await page.getByLabel(t('pack.unit'), { exact: true }).selectOption('kg');
          // Eight, nine and five are the numerals with most ink; and grams have a letter that hangs below the line.
          await page.getByLabel(t('pack.quantity'), { exact: true }).fill('0.895');
          await page.getByLabel(t('pack.made'), { exact: true }).fill(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()).slice(0, 7));
          const label = page.getByTestId('label').first();
          await expect(label).toContainText('NET QUANTITY: 895 g');
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          for (const [area, size, least] of [['upTo50', '50x38', 1], ['upTo100', '75x50', 1.5], ['upTo500', '100x75', 2.5], ['upTo2500', '100x150', 4]] as const) {
            await page.getByLabel(t('pack.area'), { exact: true }).selectOption(area);
            await page.getByLabel(t('labels.size'), { exact: true }).selectOption(size);
            await expect(label).toHaveClass(new RegExp(`ws-sticker--${size}`));
            await expect(page.getByTestId('pack-problems')).toHaveCount(0);
            const space = await spaceAroundQuantity(label);
            const said = `${size}: numerals ${space.numeralMm.toFixed(3)} mm; free above ${space.above.toFixed(2)}, below ${space.below.toFixed(2)}, left ${space.left.toFixed(2)}, right ${space.right.toFixed(2)} times that`;
            console.log(`pack space ${lang} ${said}`);
            expect(space.numeralMm, said).toBeGreaterThanOrEqual(least);
            expect(space.above, said).toBeGreaterThanOrEqual(1);
            expect(space.below, said).toBeGreaterThanOrEqual(1);
            expect(space.left, said).toBeGreaterThanOrEqual(2);
            expect(space.right, said).toBeGreaterThanOrEqual(2);
          }
        });
      });

      test('the owner reads what a counter sold: the day with its sums, a bill as it was printed, one that was not taken, and a counter that is silent', async ({ page }) => {
        const json = async <T>(answer: { json(): Promise<unknown>; ok(): boolean; text(): Promise<string> }) => {
          expect(answer.ok(), await answer.text()).toBe(true);
          return (await answer.json()) as T;
        };
        const get = async <T>(url: string) => json<T>(await page.request.get(`/api/v1${url}`));
        const { branches } = await get<{ branches: Array<{ id: string; name: string; invoicePrefix: string; first: boolean }> }>('/branches');
        const branch = branches.find((b) => b.first) as (typeof branches)[number];
        // A counter of its own: the plan allows one, so the one that waits for its code makes room.
        for (const c of await get<Array<{ id: string; branchId: string; status: string }>>('/terminals')) if (c.branchId === branch.id && c.status !== 'deactivated') await json(await page.request.post(`/api/v1/terminals/${c.id}/deactivate`, { data: {} }));
        const counterKey = sealLikeACounter();
        const counter = await json<{ registrationCode: string }>(await page.request.post('/api/v1/terminals', { data: { branchId: branch.id, code: 'B1', name: 'Front' } }));
        const { deviceToken } = await json<{ deviceToken: string }>(await page.request.post('/api/v1/terminals/register', { data: { code: counter.registrationCode, devicePublicKey: `ed25519:${counterKey.spki}` } }));
        const device = { headers: { authorization: `Device ${deviceToken}` } };
        const hello = await json<{ shop: object; terminalId: string; rescueKey: string }>(await page.request.post('/api/v1/counter/hello', { ...device, data: {} }));
        const { items } = await json<{ items: Array<{ variantId: string; name: string; nameTa: string | null; unit: string; hsnCode: string | null }> }>(await page.request.get('/api/v1/counter/items', device));
        const tea = items.find((i) => i.name === 'Tea 250 g') as (typeof items)[number];
        const billDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
        const [year, month] = billDate.split('-').map(Number);
        const fy = String((month >= 4 ? year + 1 : year) % 100).padStart(2, '0');
        /** One line at 5 %, 105.00 a piece: 100.00 and twice 2.50. */
        const bill = (n: number, pieces: number, over: Record<string, unknown> = {}) => {
          const id = `01${Array.from({ length: 24 }, () => '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[Math.floor(Math.random() * 32)]).join('')}`;
          const sum = { taxablePaise: 10_000 * pieces, cgstPaise: 250 * pieces, sgstPaise: 250 * pieces, cessPaise: 0 };
          const body = {
            id, number: `I${branch.invoicePrefix}B1/${fy}/${String(n).padStart(6, '0')}`, type: 'I', billDate, createdAt: new Date(Date.now() - (10 - n) * 60_000).toISOString(), recipient: null, roundOffPaise: 0, grandPaise: 10_500 * pieces, ...sum,
            shop: { ...hello.shop, address: '1, Old Street, Karur 639001', phone: null, hsnDigits: 4, test: true }, payments: [{ mode: 'cash', amountPaise: 10_500 * pieces, tenderedPaise: 10_500 * pieces + 5_000 }],
            lines: [{ variantId: tea.variantId, name: 'Tea as printed', nameTa: 'அச்சிட்ட தேயிலை', unit: tea.unit, hsnCode: '0902', qtyMilli: 1000 * pieces, pricePaise: 10_500, mrpPaise: null, discountPaise: 0, ratePercent: 5, cessPercent: 0, totalPaise: 10_500 * pieces, ...sum }], ...over,
          };
          return { key: `${id}:BillCreated:1`, type: 'BillCreated', body };
        };
        const buyer = { ta: { name: 'செல்வி', address: '12, காந்தி தெரு, மதுரை' }, en: { name: 'Selvi', address: '12, Gandhi Street, Madurai' } }[lang];
        const messages = [bill(1, 1), bill(2, 2, { recipient: { ...buyer, state: 'Tamil Nadu', stateCode: '33' }, payments: [{ mode: 'cash', amountPaise: 6_000 }, { mode: 'upi', amountPaise: 15_000, unverified: true }] }), bill(3, 3, { grandPaise: 1 })];
        const { answers } = await json<{ answers: Array<{ status: string }> }>(await page.request.post('/api/v1/counter/messages', { ...device, data: { messages } }));
        expect(answers.map((a) => a.status)).toEqual(['applied', 'applied', 'refused']);

        await page.goto('/app');
        await page.getByRole('link', { name: t('nav.bills'), exact: true }).click();
        await expectPath(page, '/app/bills');
        await expect(page).toHaveTitle(`${t('nav.bills')} · Webshopify One`);
        const rows = page.getByTestId('bill');
        await expect(rows).toHaveCount(2);
        // The latest first; its buyer and both ways it was paid.
        await expect(rows.nth(0)).toContainText(messages[1].body.number);
        await expect(rows.nth(0)).toContainText(buyer.name);
        await expect(rows.nth(0)).toContainText(`${t('bills.mode.cash')} + ${t('bills.mode.upi')}`);
        await expect(rows.nth(0)).toContainText('₹210.00');
        const totals = page.getByTestId('totals');
        await expect(totals).toContainText('₹315.00');
        await expect(totals).toContainText(t('bills.count', { count: 2 }));
        await expect(totals).toContainText('₹15.00');
        await expect(totals).toContainText(t('bills.onValue', { amount: '₹300.00' }));
        await expect(totals.locator('.modes')).toHaveText(new RegExp(`${t('bills.mode.cash')}\\s*₹165\\.00.*UPI\\s*₹150\\.00.*${t('bills.unverified')}\\s*₹150\\.00`));
        await expect(page.getByTestId('refused')).toContainText(`${messages[2].body.number} · ₹0.01`);
        await expect(page.getByTestId('refused')).toContainText(t('bills.reason.SUM'));
        await expect(page.getByTestId('silent')).toHaveCount(0);
        await page.screenshot({ path: test.info().outputPath(`49-bills-${lang}.png`), fullPage: true });

        // A shift was closed ten rupees short; the bills above were made outside it.
        const person = { id: '0190a0a0-0000-7000-8000-000000000001', name: 'Anbu' };
        const moment = new Date().toISOString();
        const shift = { id: `01${Array.from({ length: 24 }, () => '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[Math.floor(Math.random() * 32)]).join('')}`, openedAt: moment, openedBy: person, openingPaise: 50_000, moves: [{ at: moment, by: person, amountPaise: -20_000, reason: 'Milk' }], closedAt: moment, closedBy: person, bills: 2, salesPaise: 31_500, byMode: [{ mode: 'cash', amountPaise: 16_500, unverifiedPaise: 0 }, { mode: 'upi', amountPaise: 15_000, unverifiedPaise: 15_000 }], expectedPaise: 46_500, countedPaise: 45_500, firstCountPaise: 45_000, reason: 'A note was torn' };
        expect(await json(await page.request.post('/api/v1/counter/messages', { ...device, data: { messages: [{ key: `${shift.id}:ShiftClosed:1`, type: 'ShiftClosed', body: shift }] } }))).toMatchObject({ answers: [{ status: 'applied' }] });
        await page.reload();
        const closed = page.getByTestId('shift');
        await expect(closed).toHaveCount(1);
        await expect(closed.locator('summary')).toContainText(t('shifts.short', { amount: '₹10.00' }));
        await closed.locator('summary').click();
        for (const text of ['A note was torn', t('shifts.firstCount', { amount: '₹450.00' }), t('shifts.arrived', { arrived: 0, bills: 2 }), 'Milk', '−₹200.00', '₹465.00', '₹455.00']) await expect(closed).toContainText(text);
        await expect(page.getByTestId('outside')).toHaveText(t('shifts.outside', { count: 2, amount: '₹165.00' }));
        await page.screenshot({ path: test.info().outputPath(`49a-shifts-${lang}.png`), fullPage: true });
        // The owner sees it on the first page, with the day's takings.
        await page.getByRole('link', { name: t('nav.dashboard'), exact: true }).first().click();
        await expect(page.getByTestId('today')).toHaveText('₹315.00');
        await expect(page.getByTestId('shift')).toContainText(t('shifts.short', { amount: '₹10.00' }));
        await expect(page.getByText(t('dashboard.nextSteps'), { exact: true })).toHaveCount(0);
        // How it was paid and what sold; the figures follow by themselves, and stay when the line is gone.
        await expect(page.getByTestId('mix')).toContainText(t('bills.mode.upi'));
        await expect(page.getByTestId('top').getByRole('listitem').first()).toContainText('₹');
        await expect(page.getByTestId('as-of')).toHaveText(new RegExp(t('dashboard.asOf', { time: '\\d\\d:\\d\\d' })));
        await page.screenshot({ path: test.info().outputPath(`49b-dashboard-${lang}.png`), fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await expectNoSidewaysScroll(page);
        await page.screenshot({ path: test.info().outputPath(`49c-dashboard-phone-${lang}.png`), fullPage: true });
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.route('**/api/v1/dashboard**', (route) => route.abort());
        const look = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await look();
        await expect(page.getByTestId('as-of')).toContainText(t('dashboard.stale', { time: '' }).split('.')[0]);
        await expect(page.getByTestId('today')).toHaveText('₹315.00');
        await page.unroute('**/api/v1/dashboard**');
        await page.route('**/api/v1/dashboard**', async (route) => {
          const response = await route.fetch(), figures = (await response.json()) as { sales: { amount: number } };
          await route.fulfill({ response, json: { ...figures, sales: { ...figures.sales, amount: 400 } } });
        });
        await look();
        await expect(page.getByTestId('today')).toHaveText('₹400.00');
        await page.unroute('**/api/v1/dashboard**');
        await page.getByTestId('shift').getByRole('link').click();
        await expect(rows).toHaveCount(2);

        // One of them, as printed: its own words and the shop's address of that day.
        await rows.nth(0).getByRole('link').click();
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(messages[1].body.number);
        await expect(page.locator('main')).toContainText('1, Old Street, Karur 639001');
        await expect(page.getByTestId('buyer')).toContainText(buyer.address);
        await expect(page.locator('tbody')).toContainText(lang === 'ta' ? 'அச்சிட்ட தேயிலை' : 'Tea as printed');
        await expect(page.getByTestId('sums')).toHaveText(/₹200\.00.*₹5\.00.*₹5\.00.*₹210\.00.*₹60\.00.*₹150\.00/);
        await expect(page.locator('main')).toContainText(t('bills.final'));
        await page.screenshot({ path: test.info().outputPath(`50-bill-${lang}.png`), fullPage: true });
        await page.getByRole('link', { name: `← ${t('bills.back')}`, exact: true }).click();
        await expect(rows).toHaveCount(2);

        // One of its two pieces came back, spoilt: on the bill, among the day's returns, and beside the takings.
        const one = { taxablePaise: 10_000, cgstPaise: 250, sgstPaise: 250, cessPaise: 0 };
        const note = { ...messages[1].body, ...one, payments: undefined, id: `01${Array.from({ length: 24 }, () => '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[Math.floor(Math.random() * 32)]).join('')}`, type: 'C', number: `C${branch.invoicePrefix}B1/${fy}/000001`, createdAt: new Date().toISOString(), against: { id: messages[1].body.id, number: messages[1].body.number, billDate }, mode: 'cash', reason: 'Packet torn', restock: false, grandPaise: 10_500, by: person, lines: messages[1].body.lines.map((l) => ({ ...l, ...one, lineNo: 1, qtyMilli: 1000, totalPaise: 10_500 })) };
        expect(await json(await page.request.post('/api/v1/counter/messages', { ...device, data: { messages: [{ key: `${note.id}:CreditNoteCreated:1`, type: 'CreditNoteCreated', body: note }] } }))).toMatchObject({ answers: [{ status: 'applied' }] });
        await page.reload();
        const credit = page.getByTestId('credit');
        for (const text of [note.number, messages[1].body.number, '−₹105.00', 'Packet torn', t('credits.spoilt'), buyer.name, t('credits.by', { name: 'Anbu' })]) await expect(credit).toContainText(text);
        await expect(page.getByTestId('returned')).toHaveText(t('credits.returned', { amount: '₹105.00', left: '₹210.00' }));
        await page.screenshot({ path: test.info().outputPath(`49c-returns-${lang}.png`), fullPage: true });
        await credit.getByRole('link', { name: messages[1].body.number, exact: true }).click();
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(messages[1].body.number);
        await expect(credit).toContainText(note.number);
        await expect(page.getByTestId('sums')).toContainText('₹210.00');
        await page.getByRole('link', { name: `← ${t('bills.back')}`, exact: true }).click();
        await expect(rows).toHaveCount(2);

        // Yesterday had none; a number finds its bill whatever the day.
        await page.getByRole('button', { name: t('bills.dayBefore'), exact: true }).click();
        await expect(page.getByText(t('bills.empty'), { exact: true })).toBeVisible();
        await expect(totals).toContainText('₹0.00');
        await page.getByLabel(t('bills.find'), { exact: true }).fill('000001');
        await page.keyboard.press('Enter');
        await expect(rows).toHaveCount(1);
        await expect(rows).toContainText(messages[0].body.number);
        await expect(totals).toHaveCount(0);
        await page.getByLabel(t('bills.find'), { exact: true }).fill('a b');
        await page.keyboard.press('Enter');
        await expect(page.locator('.ws-banner--error').first()).toHaveText(t('bills.numberWrong'));

        // The counter has not called for an hour: today's sums may lack bills, and the page says so.
        await asOwner((db) => db.query(`UPDATE core.terminal SET last_sync_at = now() - interval '1 hour' WHERE branch_id = $1 AND code = 'B1'`, [branch.id]));
        await page.goto('/app/bills');
        await expect(page.getByTestId('silent')).toContainText('B1 · Front');
        await expect(rows).toHaveCount(2);

        // ---- the kadan book ----
        await page.getByRole('link', { name: t('nav.customers'), exact: true }).click();
        await expectPath(page, '/app/customers');
        await expect(page).toHaveTitle(`${t('nav.customers')} · Webshopify One`);
        await expect(page.getByText(t('customers.empty'), { exact: true })).toBeVisible();
        const addCustomer = async (values: Record<string, string>, consents = false) => {
          await page.goto('/app/customers');
          await page.getByRole('button', { name: t('customers.add'), exact: true }).click();
          for (const [key, value] of Object.entries(values)) await page.getByLabel(t(`customers.${key}`), { exact: true }).fill(value);
          if (consents) await page.getByLabel(t('customers.consent'), { exact: true }).check();
          await page.getByRole('button', { name: t('customers.save'), exact: true }).click();
        };
        const formError = page.getByTestId('customer-form').getByRole('alert');
        await addCustomer({ name: 'Selvi', phone: '12345' });
        await expect(page.getByLabel(t('customers.phone'), { exact: true })).toHaveAttribute('aria-invalid', 'true');
        await expect(page.getByText(t('customers.error.PHONE'), { exact: true })).toBeVisible();
        await page.getByLabel(t('customers.phone'), { exact: true }).fill('+91 98765 43210');
        await page.getByLabel(t('customers.nameTa'), { exact: true }).fill('செல்வி');
        await page.getByLabel(t('customers.limit'), { exact: true }).fill('1000');
        await page.getByLabel(t('customers.opening'), { exact: true }).fill('1250.50');
        await page.screenshot({ path: test.info().outputPath(`50a-customer-new-${lang}.png`), fullPage: true });
        await page.getByRole('button', { name: t('customers.save'), exact: true }).click();
        const balance = page.getByTestId('balance');
        await expect(balance).toContainText('₹1,250.50');
        await expect(balance).toContainText(t('customers.over'));
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(lang === 'ta' ? 'செல்வி' : 'Selvi');
        await expect(page.getByTestId('consent')).toHaveText(t('customers.noConsent'));
        // The reminder is WhatsApp's own link, with the balance, in the customer's language. Nothing is sent from here.
        const link = new URL((await page.getByTestId('remind').getAttribute('href')) as string);
        expect([link.origin, link.pathname]).toEqual(['https://wa.me', '/919876543210']);
        expect(link.searchParams.get('text')).toContain('₹1,250.50');
        expect(link.searchParams.get('text')).toContain(lang === 'ta' ? 'செல்வி' : 'Selvi');
        // A payment, and one that is more than what is owed.
        const receive = async (amount: string) => {
          await page.getByRole('button', { name: t('customers.receive'), exact: true }).click();
          await expect(page.getByLabel(t('payment.amount'), { exact: true })).toBeFocused();
          await page.keyboard.type(amount);
        };
        await receive('0');
        await page.keyboard.press('Enter');
        await expect(page.getByText(t('customers.error.AMOUNT'), { exact: true })).toBeVisible();
        await page.getByLabel(t('payment.amount'), { exact: true }).fill('500');
        await page.getByLabel(t('payment.mode'), { exact: true }).selectOption('upi');
        await page.keyboard.press('Tab');
        await page.getByRole('button', { name: t('customers.saveEntry'), exact: true }).dblclick();
        await expect(balance).toContainText('₹750.50');
        const entries = page.getByTestId('entry');
        await expect(entries).toHaveCount(2);
        await receive('800.50');
        await expect(page.getByTestId('too-much')).toHaveText(t('customers.becomesAdvance', { amount: '₹50.00' }));
        await page.getByRole('button', { name: t('common.cancel'), exact: true }).click();
        await page.getByRole('button', { name: t('customers.adjust'), exact: true }).click();
        await page.getByLabel(t('payment.amount'), { exact: true }).fill('0.50');
        await page.getByRole('button', { name: t('customers.saveEntry'), exact: true }).click();
        await expect(page.getByText(t('customers.error.WORDS'), { exact: true })).toBeVisible();
        await page.getByLabel(t('customers.why'), { exact: true }).fill('Rounded off');
        await page.getByRole('button', { name: t('customers.saveEntry'), exact: true }).click();
        await expect(balance).toContainText('₹750.00');
        await expect(entries).toHaveCount(3);
        await expect(entries.nth(1)).toContainText(`${t('customers.type.receipt')} (UPI)`);
        await expect(entries.nth(2)).toContainText('Rounded off');
        await expect(page.getByTestId('after')).toHaveText('₹750.00');
        await page.screenshot({ path: test.info().outputPath(`50b-customer-${lang}.png`), fullPage: true });
        // On paper: the statement, without the buttons around it.
        await page.emulateMedia({ media: 'print' });
        await expect(page.getByRole('button', { name: t('customers.receive'), exact: true })).toBeHidden();
        await expect(entries.nth(2)).toBeVisible();
        await page.emulateMedia({ media: null });
        // On a phone nothing stands past the edge.
        const wide = page.viewportSize() as { width: number; height: number };
        await page.setViewportSize({ width: 390, height: 844 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: test.info().outputPath(`50c-customer-phone-${lang}.png`), fullPage: true });
        await page.setViewportSize(wide);
        // The same number again leads to the one who has it. Another one settles, and is forgotten.
        await addCustomer({ name: 'Somebody', phone: '9876543210' });
        await expect(formError).toContainText(t('customers.error.taken'));
        await formError.getByRole('link').click();
        await expect(balance).toContainText('₹750.00');
        await addCustomer({ name: 'Mani' }, true);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mani');
        await expect(page.getByTestId('remind')).toHaveCount(0);
        page.once('dialog', (d) => void d.accept());
        await page.getByText(t('customers.erase'), { exact: true }).click();
        await page.getByRole('button', { name: t('customers.eraseNow'), exact: true }).click();
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('customers.erased'));
        await page.getByRole('link', { name: t('nav.customers'), exact: true }).click();
        const people = page.getByTestId('customer');
        await expect(people).toHaveCount(1);
        await expect(page.getByTestId('owing')).toContainText('₹750.00');
        await page.getByLabel(t('customers.find'), { exact: true }).fill(lang === 'ta' ? 'செ' : 'se');
        await expect(people).toHaveCount(1);
        await page.getByLabel(t('customers.find'), { exact: true }).fill('xy');
        await expect(page.getByText(t('customers.noMatch'), { exact: true })).toBeVisible();
        await page.getByRole('link', { name: t('nav.dashboard'), exact: true }).first().click();
        await expect(page.getByTestId('kadan')).toHaveText('₹750.00');

        // ---- a business of another State ----
        const igst = { taxablePaise: 10_000, cgstPaise: 0, sgstPaise: 0, igstPaise: 500, cessPaise: 0 };
        const away = bill(9, 1, { ...igst, place: { state: 'Kerala', stateCode: '32' }, recipient: { name: 'Kochi Traders', address: 'Kochi', state: 'Kerala', stateCode: '32', gstin: '32AAAFA1234A1ZN' } });
        away.body.lines = away.body.lines.map((l) => ({ ...l, ...igst }));
        expect(await json(await page.request.post('/api/v1/counter/messages', { ...device, data: { messages: [away] } }))).toMatchObject({ answers: [{ status: 'applied' }] });
        const { bills: [found] } = await get<{ bills: Array<{ id: string }> }>(`/sales/bills?number=${encodeURIComponent(away.body.number)}`);
        await page.goto(`/app/bills/${found.id}`);
        await expect(page.getByTestId('buyer')).toContainText('GSTIN 32AAAFA1234A1ZN');
        await expect(page.getByTestId('place')).toContainText('Kerala (32)');
        await expect(page.getByTestId('sums')).toHaveText(/₹100\.00.*IGST\s*₹5\.00.*₹105\.00/);
        await expect(page.getByTestId('sums')).not.toContainText('CGST');
        await page.screenshot({ path: test.info().outputPath(`50d-igst-${lang}.png`), fullPage: true });
        // On A4, for paper or a PDF; and as a link for someone who never signs in.
        await page.getByRole('link', { name: t('sheet.title'), exact: true }).click();
        const sheet = page.getByTestId('sheet');
        await expect(sheet).toHaveCount(1);
        for (const text of ['TAX INVOICE', 'GSTIN: 32AAAFA1234A1ZN', 'IGST', '₹105.00', 'ORIGINAL FOR RECIPIENT']) await expect(sheet).toContainText(text);
        await page.getByLabel(t('sheet.copies'), { exact: true }).selectOption('3');
        await expect(sheet).toHaveCount(3);
        const pdf = await page.pdf({ preferCSSPageSize: true });
        expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(3);
        await page.getByRole('button', { name: t('sheet.share'), exact: true }).click();
        const address = await page.getByTestId('link').locator('input').inputValue();
        expect(address).toMatch(/\/b#[\w-]{54}$/);
        const message = new URL((await page.getByTestId('whatsapp').getAttribute('href')) as string);
        expect([message.origin, message.searchParams.get('text')?.includes(address)]).toEqual(['https://wa.me', true]);
        await page.screenshot({ path: test.info().outputPath(`50e-sheet-${lang}.png`), fullPage: true });
        const visitor = await page.context().browser()?.newContext({ viewport: { width: 390, height: 844 }, locale: `${lang}-IN` });
        const phone = await visitor?.newPage();
        if (!visitor || !phone) throw new Error('no second browser');
        const asked: string[] = [];
        phone.on('request', (r) => asked.push(r.url()));
        const opened = await phone.goto(address);
        expect(opened?.headers()['x-robots-tag']).toContain('noindex');
        await expect(phone.getByTestId('sheet')).toContainText('Kochi Traders');
        await expectNoSidewaysScroll(phone);
        await phone.screenshot({ path: test.info().outputPath(`50f-shared-${lang}.png`), fullPage: true });
        // The secret is in no address that was asked for.
        expect(asked.some((u) => u.includes(address.split('#')[1]))).toBe(false);
        // Nor does the owner's page run past the edge of a phone.
        await page.setViewportSize({ width: 390, height: 844 });
        await expectNoSidewaysScroll(page);
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.getByRole('button', { name: t('sheet.end'), exact: true }).click();
        await expect(page.getByText(t('sheet.ended'), { exact: true })).toBeVisible();
        await phone.reload();
        await expect(phone.getByText(t('shared.gone'), { exact: true })).toBeVisible();
        await visitor.close();

        // ---- everything to take away ----
        await page.getByRole('link', { name: t('nav.subscription'), exact: true }).click();
        const [zip] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: t('export.take'), exact: true }).click()]);
        expect(zip.suggestedFilename()).toMatch(/^Webshopify-One-\d{4}-\d\d-\d\d\.zip$/);
        await zip.saveAs(test.info().outputPath(`all-${lang}.zip`));
        expect(await zip.failure()).toBeNull();
        await expect(page.getByTestId('export-told')).toHaveText(t('export.started'));
        await expect(page.getByTestId('export')).toContainText(t('export.last'), { timeout: 10_000 });
        await expect(page.getByTestId('export')).not.toContainText(t('export.broken'));
        await page.screenshot({ path: test.info().outputPath(`50k-export-${lang}.png`), fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await expectNoSidewaysScroll(page);
        await page.setViewportSize({ width: 1280, height: 800 });

        // ---- the day book: money of the drawer counts once it is said what it was for ----
        await page.getByRole('link', { name: t('dayBook.title'), exact: true }).click();
        const drawer = page.getByTestId('unsorted');
        await expect(drawer).toContainText('Milk');
        const cashOut = async () => Number((await page.getByTestId('modes').getByRole('row').filter({ hasText: t('customers.mode.cash') }).getByRole('cell').nth(2).innerText()).replace(/[₹,]/g, ''));
        const cashBefore = await cashOut();
        await page.getByTestId('move').filter({ hasText: 'Milk' }).getByRole('button', { name: t('dayBook.isExpense'), exact: true }).click();
        const form = page.getByTestId('expense-form');
        await expect(form.getByLabel(t('dayBook.for'), { exact: true })).toBeFocused();
        await form.getByRole('button', { name: t('payment.save'), exact: true }).click();
        await expect(form).toContainText(lang === 'ta' ? 'பட்டியலில்' : 'from the list');
        await form.getByLabel(t('dayBook.for'), { exact: true }).selectOption('tea');
        await form.getByRole('button', { name: t('payment.save'), exact: true }).click();
        await expect(page.getByTestId('told')).toHaveText(t('dayBook.saved'));
        await expect(drawer).toHaveCount(0);
        expect(await cashOut()).toBe(cashBefore + 200);
        // Rent, by the keyboard alone; then it was the wrong amount.
        await page.getByRole('button', { name: t('dayBook.add'), exact: true }).click();
        await form.getByLabel(t('dayBook.for'), { exact: true }).selectOption('rent');
        await form.getByLabel(t('payment.amount'), { exact: true }).fill('5000.50');
        await form.getByLabel(t('payment.mode'), { exact: true }).selectOption('bank');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Enter');
        await expect(page.getByTestId('month')).toContainText('₹5,200.50');
        expect(await page.locator('.ws-table-wrap').evaluateAll((frames) => frames.map((el) => el.scrollWidth - el.clientWidth).filter((px) => px > 1))).toEqual([]);
        await page.screenshot({ path: test.info().outputPath(`50h-day-book-${lang}.png`), fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await expectNoSidewaysScroll(page);
        await page.setViewportSize({ width: 1280, height: 800 });
        page.once('dialog', (d) => void d.accept('Wrong amount'));
        await page.getByTestId('entry').filter({ hasText: t('dayBook.category.rent') }).getByRole('button', { name: t('dayBook.cancel'), exact: true }).click();
        await expect(page.getByTestId('month')).toContainText('₹200.00');
        await expect(page.getByTestId('entry').filter({ hasText: t('dayBook.category.rent') })).toContainText(t('dayBook.cancelled', { reason: 'Wrong amount' }));
        const [days] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: t('dayBook.excel'), exact: true }).click()]);
        expect(days.suggestedFilename()).toBe(`Day-book-${billDate.slice(0, 7)}.xlsx`);
        await days.saveAs(test.info().outputPath(`day-${lang}.xlsx`));

        // ---- what was earned ----
        await page.getByRole('link', { name: t('profit.title'), exact: true }).click();
        const figures = page.getByTestId('figures');
        await expect(figures.getByTestId('expenses')).toContainText('−₹200.00');
        const amounts = await Promise.all(['sales', 'cost', 'gross', 'writtenOff', 'expenses', 'profit'].map(async (f) => Math.round(Number((await figures.getByTestId(f).getByRole('cell').nth(1).innerText()).replace('−', '-').replace(/[₹,]/g, '')) * 100)));
        expect(amounts[0] + amounts[1]).toBe(amounts[2]);
        expect(amounts[2] + amounts[3] + amounts[4]).toBe(amounts[5]);
        expect(amounts[0]).toBe(30_000);
        expect(amounts[1]).toBeLessThan(0);
        expect(await page.locator('.ws-table-wrap').evaluateAll((frames) => frames.map((el) => el.scrollWidth - el.clientWidth).filter((px) => px > 1))).toEqual([]);
        await page.screenshot({ path: test.info().outputPath(`50i-profit-${lang}.png`), fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await expectNoSidewaysScroll(page);
        await page.setViewportSize({ width: 1280, height: 800 });

        // ---- the month for the accountant ----
        const own = { ...hello.shop, address: 'x', phone: null, hsnDigits: 4, taxMode: 'regular', gstin: '33AAAAA0000A1Z0', test: true };
        const sold = bill(11, 2, { shop: own }), firm = bill(12, 1, { shop: own, recipient: { name: 'Karur Traders', address: 'Karur', state: 'Tamil Nadu', stateCode: '33', gstin: '33AAAFA1234A1ZL' } });
        expect(await json(await page.request.post('/api/v1/counter/messages', { ...device, data: { messages: [sold, firm] } }))).toMatchObject({ answers: [{ status: 'applied' }, { status: 'applied' }] });
        await page.getByRole('link', { name: t('nav.reports'), exact: true }).click();
        await expect(page.getByRole('heading', { level: 1, name: t('gst.title'), exact: true })).toBeVisible();
        // The bills of a test counter are no bills: nothing is shown until they are asked for.
        await expect(page.getByTestId('sold')).toContainText(t('gst.sold', { count: 0 }));
        await expect(page.getByTestId('b2b')).toHaveCount(0);
        await page.getByRole('button', { name: t('gst.testShow'), exact: true }).click();
        await expect(page.getByTestId('b2b')).toHaveText(/₹100\.00.*₹2\.50.*₹2\.50/);
        await expect(page.getByTestId('b2cs')).toHaveText(/₹200\.00.*₹5\.00.*₹5\.00/);
        await expect(page.getByTestId('hsn')).toContainText('0902');
        await expect(page.getByTestId('outward')).toHaveText(/₹300\.00.*₹7\.50.*₹7\.50/);
        await expect(page.getByTestId('missing')).toBeVisible();
        // What the shop sold before it had a GSTIN is said, and not mixed in.
        await expect(page.getByTestId('outside')).toBeVisible();
        // Every column is in sight on a laptop.
        expect(await page.locator('.ws-table-wrap').evaluateAll((frames) => frames.map((el) => el.scrollWidth - el.clientWidth).filter((px) => px > 1))).toEqual([]);
        await page.screenshot({ path: test.info().outputPath(`50g-gst-${lang}.png`), fullPage: true });
        const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: t('gst.excel'), exact: true }).click()]);
        expect(file.suggestedFilename()).toBe(`TEST-GST-33AAAAA0000A1Z0-${billDate.slice(0, 7)}.xlsx`);
        await file.saveAs(test.info().outputPath(`gst-${lang}.xlsx`));
        await page.getByLabel(t('gst.span'), { exact: true }).selectOption('3');
        await expect(page.getByTestId('b2b')).toBeVisible();
        await page.setViewportSize({ width: 390, height: 844 });
        await expectNoSidewaysScroll(page);
        await page.setViewportSize({ width: 1280, height: 800 });

        // ---- how big the turnover was: asked of a shop under regular GST, which this one is not ----
        await page.getByRole('link', { name: t('nav.terminals'), exact: true }).click();
        await expect(page.getByLabel(t('terminals.discount'), { exact: true })).toBeVisible();
        await expect(page.getByTestId('turnover')).toHaveCount(0);
        const said = { asked: true, band: null as string | null, answeredFor: null as string | null, lastYear: '2025-26', due: true, shortHsn: 3 };
        await page.route('**/api/v1/organisations/turnover', async (route) => {
          if (route.request().method() === 'PUT') Object.assign(said, { band: (route.request().postDataJSON() as { band: string }).band, answeredFor: '2025-26', due: false });
          await route.fulfill({ json: said });
        });
        await page.getByRole('link', { name: t('nav.dashboard'), exact: true }).first().click();
        await expect(page.getByTestId('turnover-due')).toContainText(t('turnover.due'));
        await page.getByRole('link', { name: t('turnover.go'), exact: true }).click();
        const turnover = page.getByTestId('turnover');
        await turnover.getByRole('button', { name: t('turnover.save'), exact: true }).click();
        await expect(page.getByTestId('turnover-told')).toHaveText(t('turnover.choose'));
        await turnover.getByLabel(t('turnover.never'), { exact: true }).check();
        await expect(page.getByTestId('e-invoice')).toHaveCount(0);
        await turnover.getByLabel(t('turnover.last', { year: '2025-26' }), { exact: true }).check();
        await expect(page.getByTestId('e-invoice')).toBeVisible();
        await turnover.getByRole('button', { name: t('turnover.save'), exact: true }).click();
        await expect(page.getByTestId('turnover-told')).toHaveText(t('turnover.saved'));
        await expect(page.getByTestId('short-hsn')).toContainText(t('turnover.short', { count: 3, digits: 6 }));
        await page.screenshot({ path: test.info().outputPath(`50j-turnover-${lang}.png`), fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await expectNoSidewaysScroll(page);
        await page.setViewportSize({ width: 1280, height: 800 });
        // A year later the answer is an old one, and is not chosen for the owner.
        Object.assign(said, { lastYear: '2026-27', due: true });
        await page.getByRole('link', { name: t('nav.dashboard'), exact: true }).first().click();
        await expect(page.getByTestId('turnover-due')).toContainText(t('turnover.dueAgain', { year: '2026-27' }));
        await page.getByRole('link', { name: t('turnover.go'), exact: true }).click();
        await expect(turnover).toContainText(t('turnover.old', { year: '2025-26' }));
        await expect(turnover.getByRole('radio', { checked: true })).toHaveCount(0);
        await page.unroute('**/api/v1/organisations/turnover');

        // ---- its PC breaks down: a new one takes its place ----
        await page.getByRole('link', { name: t('nav.dashboard'), exact: true }).first().click();
        await page.getByRole('link', { name: t('nav.terminals'), exact: true }).click();
        // How much a counter may take off is the owner's to say.
        const most = page.getByLabel(t('terminals.discount'), { exact: true });
        await expect(most).toHaveValue('0');
        await most.fill('95');
        await page.getByRole('button', { name: t('terminals.discountSave'), exact: true }).click();
        await expect(page.locator('.ws-banner--error')).toHaveText(t('terminals.discountWrong'));
        await most.fill('15');
        await page.getByRole('button', { name: t('terminals.discountSave'), exact: true }).click();
        await expect(page.locator('.ws-banner--success')).toHaveText(t('terminals.discountSaved', { percent: 15 }));
        expect((await json<{ discountPercent: number }>(await page.request.post('/api/v1/counter/hello', { ...device, data: {} }))).discountPercent).toBe(15);
        await page.reload();
        await expect(most).toHaveValue('15');
        const lock = page.getByLabel(t('terminals.lock'), { exact: true });
        await expect(lock).toHaveValue('10');
        await lock.fill('0');
        await page.getByRole('button', { name: t('terminals.lockSave'), exact: true }).click();
        await expect(page.locator('.ws-banner--error')).toHaveText(t('terminals.lockWrong'));
        await lock.fill('5');
        await page.getByRole('button', { name: t('terminals.lockSave'), exact: true }).click();
        await expect(page.locator('.ws-banner--success')).toHaveText(t('terminals.lockSaved', { minutes: 5 }));
        const shifts = page.getByLabel(t('terminals.shift'), { exact: true });
        await expect(shifts).not.toBeChecked();
        await shifts.check();
        await expect(page.locator('.ws-banner--success')).toHaveText(t('terminals.shiftOn'));
        await page.reload();
        await expect(shifts).toBeChecked();
        const old = page.getByRole('row').filter({ hasText: 'B1' }).first();
        await old.getByRole('button', { name: t('terminals.replace'), exact: true }).click();
        const before = page.getByTestId('before');
        await expect(before).toContainText(t('terminals.replaceHow'));
        await expect(before).toContainText(t('terminals.unsent', { when: '' }).split('  ')[0].slice(0, 12));
        await page.screenshot({ path: test.info().outputPath(`51-replace-${lang}.png`), fullPage: true });
        await before.getByRole('button', { name: t('terminals.replaceDo'), exact: true }).click();
        await expect(page.locator('.ws-banner--success')).toHaveText(t('terminals.replaceReady', { old: 'B1', code: 'B2' }));
        const newCode = ((await page.locator('.code-card__code').textContent()) ?? '').trim();
        await expect(page.getByRole('row').filter({ hasText: 'B1' }).first()).toContainText(t('terminals.status.active'));
        await json(await page.request.post('/api/v1/terminals/register', { data: { code: newCode, devicePublicKey: 'ed25519:e2e' } }));
        await page.reload();
        await expect(page.getByRole('row').filter({ hasText: 'B1' }).first()).toContainText(t('terminals.status.deactivated'));
        await expect(page.getByRole('row').filter({ hasText: 'B2' }).first()).toContainText(t('terminals.status.active'));

        // ---- and the bills it had not sent come in from its USB stick, each once ----
        await page.goto('/app/bills');
        await page.getByText(t('bring.title'), { exact: true }).click();
        const stick = [messages[1], bill(4, 4)].map((m) => counterKey.seal(m, hello.terminalId, hello.rescueKey)).join('\n') + '\n{"torn';
        const choose = () => page.getByLabel(t('bring.file'), { exact: true }).setInputFiles({ name: 'Webshopify One.bills', mimeType: 'application/octet-stream', buffer: Buffer.from(stick) });
        await choose();
        const brought = page.getByTestId('brought');
        await expect(brought).toContainText(t('bring.taken', { count: 1 }));
        await expect(brought).toContainText(t('bring.known', { count: 1 }));
        await expect(brought).toContainText(t('bring.unreadable', { count: 1 }));
        await expect(rows).toHaveCount(6);
        await expect(totals).toContainText('₹1,155.00');
        await page.screenshot({ path: test.info().outputPath(`52-bring-in-${lang}.png`), fullPage: true });
        await choose();
        await expect(brought).toContainText(t('bring.taken', { count: 0 }));
        await expect(totals).toContainText('₹1,155.00');

        // On a phone nothing runs past the side.
        await page.setViewportSize({ width: 390, height: 844 });
        await expectNoSidewaysScroll(page);
        await page.setViewportSize({ width: 1280, height: 800 });
      });

      test('every list fits a laptop screen in both languages: nothing in a table is pushed out of sight', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        const wide: string[] = [];
        /** Every table on the page as it stands: how many pixels of it lie outside its frame. */
        const measure = async (what: string) => {
          // Rows of the list itself: a table that still says "loading", or has nothing in it, fits any screen and proves nothing.
          await expect(page.locator('.ws-table-wrap tbody tr:not(:has(td.empty))').first(), `${what}: a row`).toBeVisible();
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          const over = await page.locator('.ws-table-wrap').evaluateAll((frames) => frames.map((el) => el.scrollWidth - el.clientWidth));
          wide.push(...over.filter((px) => px > 1).map((px) => `${what}: ${px} px`));
          await expectNothingCutOff(page);
        };
        const opens = async (path: string, row: string | RegExp) => {
          await page.goto(path);
          await expect(page.getByRole('row').filter({ hasText: row }).first()).toBeVisible();
          await measure(path);
        };
        await opens('/app/users', cashierName);
        await opens('/app/terminals', /T1/);
        await opens('/app/suppliers', typed.supplier);
        await page.getByRole('button', { name: new RegExp(`^${t('suppliers.statement')}`) }).first().click();
        await expect(page.getByRole('columnheader', { name: t('ledger.entry'), exact: true })).toBeVisible();
        await measure('a supplier with the statement open');
        await opens('/app/purchases', typed.supplier);
        await page.locator('tbody a[href*="/app/purchases/"]').first().click();
        await expect(page.getByRole('columnheader', { name: t('purchases.lineTotal'), exact: true })).toBeVisible();
        await measure('a bill');
        const bill = page.url();
        await opens('/app/bills', /B1\//);
        await page.getByTestId('bill').first().getByRole('link').click();
        await expect(page.getByTestId('sums')).toBeVisible();
        await measure('a bill of a counter');
        const sale = page.url();
        for (const path of ['/app/branches', '/app/products', '/app/stock', '/app/expiry', '/app/counts', '/app/transfers']) {
          await page.goto(path);
          await measure(path);
        }
        // Again with what a real shop has: long names, a GST number, a bill number of sixteen characters, amounts in crores.
        const long: Record<string, unknown> = {
          name: 'Sri Venkateswara Wholesale Provisions and General Merchants', nameTa: 'ஸ்ரீ வெங்கடேஸ்வரா மொத்த மளிகை மற்றும் பொதுப் பொருட்கள் விற்பனையாளர்கள்',
          supplierName: 'Sri Venkateswara Wholesale Provisions and General Merchants', supplierNameTa: 'ஸ்ரீ வெங்கடேஸ்வரா மொத்த மளிகை மற்றும் பொதுப் பொருட்கள் விற்பனையாளர்கள்',
          gstin: '33AAPFU0939F1ZV', supplierInvoiceNo: 'SVW/2026-27/9999', dues: 12345678.9, grandTotal: 12345678.9, returnedTotal: 2345678.9, lineTotal: 12345678.9, taxableValue: 12345678.9, unitCost: 1234567.8901, amount: 12345678.9, unitPrice: 123456.5, buyer: 'Sri Venkateswara Wholesale Provisions and General Merchants', balance: 12345678.9, mrp: 123456.5, sellingPrice: 123456.5,
        };
        const swell = (node: unknown): unknown => JSON.parse(JSON.stringify(node), function (this: unknown, key: string, part: unknown) {
          // A unit and a tax class keep their names: they come from a fixed list, with a code and no status of their own.
          const fixed = typeof this === 'object' && this !== null && 'code' in this && !('status' in this);
          return [swollen(long, key, part), part][Number(fixed)];
        });
        await page.route(/\/api\/v1\/(users|terminals|purchases|branches|inventory|sales|catalogue\/products)/, async (route) => {
          const answer = await route.fetch();
          await route.fulfill({ response: answer, json: swell(await answer.json()) as object });
        });
        await page.goto(bill);
        await expect(page.getByRole('columnheader', { name: t('purchases.lineTotal'), exact: true })).toBeVisible();
        await measure('a bill with long names and large amounts');
        await page.getByRole('button', { name: t('returns.start'), exact: true }).click();
        // Seen first: measured a moment too early, the page is still the one before.
        await expect(page.getByRole('columnheader', { name: t('returns.qty'), exact: true })).toBeVisible();
        await measure('a bill with goods going back');
        await page.goto(sale);
        await expect(page.getByTestId('sums')).toBeVisible();
        await measure('a bill of a counter with long names and large amounts');
        for (const path of ['/app/users', '/app/terminals', '/app/suppliers', '/app/purchases', '/app/bills', '/app/branches', '/app/products', '/app/stock', '/app/expiry', '/app/counts', '/app/transfers']) {
          await page.goto(path);
          await measure(`${path} with long names and large amounts`);
          await page.screenshot({ path: test.info().outputPath(`wide${path.split('/').join('-')}-${lang}.png`), scale: 'css' });
        }
        await page.unrouteAll({ behavior: 'wait' });
        console.log(`too wide ${lang}: ${wide.length} [${wide.join('; ')}]`);
        expect(wide).toEqual([]);
      });

      test('when the demo ends the shop is read-only until a plan is chosen; a paid plan restores it', async ({ page }) => {
        const session = (await (await page.request.get('/api/v1/auth/me')).json()) as { memberships: Array<{ orgId: string }> };
        const orgId = session.memberships[0].orgId;
        const offer = (await (await page.request.get('/api/v1/plans')).json()) as { paymentsAvailable: boolean };
        expect(offer.paymentsAvailable, 'the API must run with PAYMENT_PROVIDER=test (playwright.config.mts starts it that way)').toBe(true);

        await asOwner(async (db) => {
          // The demo ended an hour ago. Nothing ran to end it: the dates say so.
          await db.query(
            `UPDATE core.subscription SET period_start = now() - interval '6 days', period_end = now() - interval '1 hour', access_until = now() - interval '1 hour' WHERE org_id = $1 AND status = 'active'`,
            [orgId],
          );
          // A paid plan with a price in force: a fixture, retired at the end. Real plans and prices wait for OD-007.
          await db.query(`INSERT INTO core.plan (code, kind, name, name_ta, status, grace_days, sort) VALUES ($1, 'paid', $2, $3, 'published', 3, 900)`, [testPlanCode, testPlanName.en, testPlanName.ta]);
          await db.query(`INSERT INTO core.plan_entitlement (plan_code, module, feature, limit_value) VALUES ($1, 'ADMIN', 'branches', 5), ($1, 'POS', 'terminals_per_branch', 2), ($1, 'ADMIN', 'users', 25)`, [testPlanCode]);
          await db.query(`INSERT INTO core.plan_price (plan_code, period, amount, effective_from, source) VALUES ($1, 'monthly', 499.00, current_date, $2)`, [testPlanCode, FIXTURE_SOURCE]);
        });

        try {
          // The shop says the demo has ended; everything can still be read.
          await page.goto('/app');
          const notice = page.locator('.shell__notice');
          await expect(notice).toHaveClass(/shell__notice--stop/);
          await expect(notice).toContainText(t('account.demoEnded'));
          await page.getByRole('link', { name: t('nav.products'), exact: true }).click();
          await expect(page.getByRole('row').filter({ hasText: 'Ponni Rice' })).toHaveCount(1);

          // A change is refused in plain words.
          await page.getByRole('link', { name: t('nav.terminals'), exact: true }).click();
          await page.getByRole('button', { name: t('terminals.add'), exact: true }).click();
          await page.getByLabel(t('terminals.name'), { exact: true }).fill(`${t('nav.terminals')} 9`);
          await page.getByLabel(t('terminals.code'), { exact: true }).fill('T9');
          await page.getByRole('button', { name: t('common.create'), exact: true }).click();
          await expect(page.locator('.ws-banner--error')).toHaveText(t('account.readOnlyAction'));
          await page.screenshot({ path: test.info().outputPath(`11-read-only-${lang}.png`), fullPage: true });
          await page.getByRole('button', { name: t('common.cancel'), exact: true }).click();

          // From the notice to the plan page: the demo is over, the paid plan is on offer with its price.
          await notice.getByRole('link', { name: t('account.seePlans'), exact: true }).click();
          await expectPath(page, '/app/subscription');
          await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('subscription.title'));
          const current = page.locator('.current');
          await expect(current).toContainText(demoPlanName[lang]);
          await expect(current).toContainText(t('subscription.state.read_only'));
          const planCard = page.getByRole('article').filter({ hasText: testPlanName[lang] });
          await expect(planCard).toContainText('₹499');
          await expect(planCard).toContainText(t('subscription.monthly'));
          const choose = page.getByRole('button', { name: `${t('subscription.choose')}: ${testPlanName[lang]}, ${t('subscription.monthly')}`, exact: true });

          // A payment that fails changes nothing.
          await choose.click();
          await expect(page.getByRole('heading', { name: t('subscription.test.title'), exact: true })).toBeVisible();
          await page.getByRole('button', { name: t('subscription.test.fail'), exact: true }).click();
          await expect(page.getByText(t('subscription.failed'), { exact: true })).toBeVisible();
          await expect(current).toContainText(t('subscription.state.read_only'));

          // A confirmed payment activates the plan: the notice goes, the plan is current.
          await choose.click();
          await expect(page.getByRole('heading', { name: t('subscription.test.title'), exact: true })).toBeVisible();
          await page.screenshot({ path: test.info().outputPath(`12-test-payment-${lang}.png`), fullPage: true });
          await page.getByRole('button', { name: t('subscription.test.succeed'), exact: true }).click();
          await expect(page.getByText(t('subscription.activated'), { exact: true })).toBeVisible();
          await expect(current).toContainText(testPlanName[lang]);
          await expect(current).toContainText(t('subscription.state.full'));
          await expect(notice).toHaveCount(0);
          await page.screenshot({ path: test.info().outputPath(`13-plan-${lang}.png`), fullPage: true });

          // Changes work again, within the paid plan's limits (two counters a branch).
          await page.getByRole('link', { name: t('nav.terminals'), exact: true }).click();
          await page.getByRole('button', { name: t('terminals.add'), exact: true }).click();
          await page.getByLabel(t('terminals.name'), { exact: true }).fill(`${t('nav.terminals')} 9`);
          await page.getByLabel(t('terminals.code'), { exact: true }).fill('T9');
          await page.getByRole('button', { name: t('common.create'), exact: true }).click();
          await expect(page.locator('.code-card__label')).toContainText(`${t('nav.terminals')} 9`);

          // While the plan is on offer the public pages show it with its price; choosing it leads a signed-in owner to the plan page.
          await page.goto(pricing);
          await hydrated(page);
          const tile = page.locator('.tiles .tile').filter({ hasText: testPlanName[lang] });
          await expect(tile).toContainText('₹499');
          await expect(tile).toContainText(e('entry.pricing.perMonth'));
          await page.screenshot({ path: test.info().outputPath(`14-plans-with-price-${lang}.png`), fullPage: true });
          await tile.getByRole('link', { name: e('entry.pricing.choose'), exact: true }).click();
          await expectPath(page, '/start');
          await page.getByRole('button', { name: e('start.paid.cta'), exact: true }).click();
          await expectPath(page, '/app/subscription');
        } finally {
          await asOwner((db) => db.query(`UPDATE core.plan SET status = 'retired' WHERE code = $1`, [testPlanCode]));
        }
      });
    });

    test('setup explains a demo that was already used, and closed sign-up', async ({ page }) => {
      await signIn(page, setupPhone);
      await expectPath(page, '/setup');
      await page.getByLabel(t('setup.tradeName'), { exact: true }).fill(shop.en);
      await page.getByLabel(t('setup.legalName'), { exact: true }).fill(shop.en);

      // The API's own refusals (covered in the API tests) are answered here to show the words the owner reads.
      await page.route('**/api/v1/organisations', (route) => route.fulfill({ status: 409, json: { message: 'This mobile number has already used its demo', code: 'DEMO_ALREADY_USED' } }));
      await page.getByRole('button', { name: t('setup.create'), exact: true }).click();
      await expect(page.locator('.ws-banner--error')).toHaveText(t('setup.error.demoUsed'));

      await page.unroute('**/api/v1/organisations');
      await page.route('**/api/v1/organisations', (route) => route.fulfill({ status: 403, json: { message: 'New sign-ups are not open', code: 'SIGNUP_CLOSED' } }));
      await page.getByRole('button', { name: t('setup.create'), exact: true }).click();
      await expect(page.locator('.ws-banner--error')).toHaveText(t('setup.error.closed'));
    });

    test('sign-in works with the keyboard alone and shows a visible focus ring', async ({ page }) => {
      await page.goto('/sign-in');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('signIn.title')); // rendered before the first key
      await page.keyboard.press('Tab'); // the wordmark: a link back to the introduction
      await expect(page.getByRole('link', { name: t('app.name'), exact: true })).toBeFocused();
      await page.keyboard.press('Tab'); // language toggle
      await expect(page.getByRole('button', { name: t('common.language'), exact: true })).toBeFocused();
      await page.keyboard.press('Tab'); // phone
      await expect(page.getByLabel(t('signIn.phone'), { exact: true })).toBeFocused();
      await expect
        .poll(() => page.evaluate(() => getComputedStyle(document.activeElement as Element).outlineStyle))
        .toBe('solid');
      await page.keyboard.type(keyboardPhone); // a fresh number: the owner's has used part of its hourly OTP budget
      await page.keyboard.press('Tab'); // send code
      await expect(page.getByRole('button', { name: t('signIn.sendCode'), exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByLabel(t('signIn.code'), { exact: true })).toBeVisible();
    });
  });
}
