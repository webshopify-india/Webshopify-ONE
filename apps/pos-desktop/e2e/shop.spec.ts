import { posDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import type {} from '../counter/contract';
import { standIn } from './stand-in';
import { readPrinter } from '@webshopify-one/pos/testing/printer';
import { publicKeyFrom, readLine, unseal, type Sealed } from '@webshopify-one/pos/rescue';

/** A counter that joins a shop and follows its items (ADR-026): against a stand-in for the cloud, and against the real API where there is one. */
const root = path.resolve(__dirname, '../../..');
let dir: string;
let app: ElectronApplication;

test.beforeEach(() => {
  mkdirSync(path.join(root, 'tmp'), { recursive: true });
  dir = mkdtempSync(path.join(root, 'tmp/pos-shop-'));
});
test.afterEach(async () => {
  await app?.close().catch(() => undefined);
  rmSync(dir, { recursive: true, force: true });
});

const paper = () => path.join(dir, 'paper.bin');
async function start(lang: Lang, cloud: string, ...more: string[]): Promise<Page> {
  app = await _electron.launch({ args: [path.join(root, 'dist/apps/pos-desktop/electron/main.cjs'), `--data=${path.join(dir, 'data')}`, '--demo=100', '--no-sandbox', `--cloud=${cloud}`, '--every=300', `--printer=file:${paper()}`, ...more, `--lang=${lang}-IN`], cwd: root });
  const page = await app.firstWindow();
  await expect(page.getByTestId('test-build')).toBeVisible();
  if ((await page.evaluate(() => document.documentElement.lang)) !== lang) await page.getByRole('button', { name: lang === 'ta' ? 'தமிழ்' : 'English', exact: true }).click();
  await expect(page.locator('#field, #pin')).toBeFocused();
  return page;
}
const pastTheEdge = async (page: Page) => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 700));
  await page.waitForFunction(() => innerWidth <= 1024);
  return page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('body *')).filter((el) => el.getBoundingClientRect().right > innerWidth + 1).map((el) => `${el.tagName}.${el.className}`));
};
const pay = async (page: Page) => {
  await page.keyboard.press('F10');
  await expect(page.getByTestId('due')).toBeVisible();
  await page.keyboard.press('F10');
};

for (const lang of ['ta', 'en'] as const) {
  test(`a counter joins its shop with a code and bills the shop's own items (${lang})`, async () => {
    test.slow();
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    const cloud = await standIn();
    try {
      cloud.put(1);
      cloud.put(2, { taxClass: 'GST12' });
      cloud.gaps = ['ADDRESS'];
      let page = await start(lang, cloud.address);
      const keys = page.keyboard;
      const told = page.getByTestId('told');
      await keys.press('F11');
      await expect(page.locator('#code')).toBeFocused();
      if (!process.env['CI']) await page.screenshot({ path: path.join(root, `dist/.playwright/pos-join-${lang}.png`) });
      // A wrong code, then no line, then as a person types it.
      await keys.type('WRONG234\n');
      await expect(told).toHaveText(t('shop.join.code'));
      cloud.up = false;
      await page.locator('#code').fill('abcd-2345');
      await keys.press('Enter');
      await expect(told).toHaveText(t('shop.join.offline'));
      cloud.up = true;
      await keys.press('Enter');
      await expect(page.getByTestId('account')).toContainText('Kannan Stores');
      await expect(page.getByTestId('account')).toContainText('KANK1');
      await expect(page.getByTestId('items')).toHaveText('2');
      await expect(page.getByTestId('line-state')).toHaveText(t('shop.line.ok'));
      await expect(page.getByTestId('shop-gaps')).toContainText(t('shop.gap.ADDRESS'));
      await expect(page.getByTestId('without-rate')).toHaveText(t('shop.withoutRate', { count: 1 }));
      if (!process.env['CI']) await page.screenshot({ path: path.join(root, `dist/.playwright/pos-shop-${lang}.png`) });
      expect(await pastTheEdge(page)).toEqual([]);
      // What the counter proves itself with is not lying about.
      for (const file of readdirSync(path.join(dir, 'data')).filter((f) => f.startsWith('account'))) expect(readFileSync(path.join(dir, 'data', file), 'utf8')).not.toContain(cloud.secret);

      // Without an address there is no bill; the made-up goods are gone, and so is what has no rate.
      await keys.press('Escape');
      await expect(page.getByTestId('gaps')).toContainText(t('problem.SHOP_GAPS'));
      expect(await pastTheEdge(page)).toEqual([]);
      await keys.type('8900000000013\n772\n');
      await expect(page.getByTestId('missed')).toContainText('8900000000013');
      await expect(page.getByTestId('missed')).toContainText('772');
      await keys.press('Escape');
      await keys.type('771\n');
      await expect(page.getByTestId('line')).toHaveCount(1);
      // Said before the money is taken.
      await keys.press('F10');
      await expect(page.getByTestId('notice')).toHaveText(t('problem.SHOP_GAPS'));
      await expect(page.getByTestId('due')).toHaveCount(0);
      await expect(page.getByTestId('line')).toHaveCount(1);
      await keys.press('Delete');
      cloud.gaps = [];
      await expect(page.getByTestId('gaps')).toHaveCount(0, { timeout: 20_000 });
      await keys.type('771\n');
      await expect(page.getByTestId('line')).toContainText(lang === 'ta' ? 'தேயிலை 1' : 'Tea 1');

      // The owner has allowed no discount, and then allows one.
      await keys.press('F3');
      await expect(page.getByTestId('notice')).toHaveText(t('off.none'));
      cloud.discountPercent = 20;

      // The price goes up while the bill is open: this buyer pays what was scanned, the next one the new price.
      cloud.put(1, { pricePaise: 12_000 });
      cloud.lose = 1;
      await page.waitForTimeout(1_500);
      await pay(page);
      await expect(page.getByTestId('notice')).toContainText('IKANK1/');
      // Up it goes by itself, with the shop as printed; the answer is lost once, and the cloud has it once.
      await expect(page.getByTestId('waiting')).toHaveText(t('waiting', { count: 0 }), { timeout: 20_000 });
      expect([...cloud.bills.values()]).toMatchObject([{ times: 2, shop: 'Kannan Stores' }]);
      await expect.poll(() => (existsSync(paper()) ? readFileSync(paper()).length : 0)).toBeGreaterThan(0);
      if (lang === 'en') expect(readPrinter(readFileSync(paper()), 48).lines.map((l) => l.text).join(' ')).toMatch(/Kannan Stores[^]*4, Car Street, Karur 639001[^]*100\.00/);
      await page.waitForTimeout(5_000);
      await keys.type('771\n');
      await expect(page.getByTestId('line')).toContainText('₹120.00');
      await expect.poll(() => page.evaluate(() => window.counter.state().then((s) => s.discountPercent))).toBe(20);
      await keys.press('Delete');

      // Still the shop's counter the next day, and without a line.
      await app.close();
      cloud.up = false;
      page = await start(lang, cloud.address);
      await page.keyboard.type('771\n');
      await expect(page.getByTestId('line')).toContainText('₹120.00');
      await pay(page);
      await expect(page.getByTestId('notice')).toContainText('IKANK1/');
      await expect(page.getByTestId('notice')).toContainText('000002');
      await expect(page.getByTestId('waiting')).toHaveText(t('waiting', { count: 1 }), { timeout: 20_000 });
      // Back on the line, and the cloud has lost what it had, as after a restored backup: both come, the old one again.
      cloud.bills.clear();
      cloud.up = true;
      await expect.poll(() => [...cloud.bills.values()].map((b) => b.number.slice(-6)).sort(), { timeout: 30_000 }).toEqual(['000001', '000002']);
      await expect(page.getByTestId('waiting')).toHaveText(t('waiting', { count: 0 }), { timeout: 20_000 });
      // One is not taken: it is said, and the next goes all the same.
      cloud.refuse = '000003';
      for (const n of ['000003', '000004']) {
        await page.keyboard.type('771\n');
        await pay(page);
        await expect(page.getByTestId('notice')).toContainText(n);
      }
      await expect(page.getByTestId('refused')).toHaveText(t('shop.refused', { count: 1 }), { timeout: 20_000 });
      await expect.poll(() => cloud.bills.size, { timeout: 20_000 }).toBe(3);

      // The cloud does not know it and does not say why: that is said, and stops no bill.
      cloud.known = false;
      await expect(page.getByTestId('unknown')).toHaveText(t('shop.unknown'), { timeout: 30_000 });
      await page.keyboard.type('771\n');
      await pay(page);
      await expect(page.getByTestId('notice')).toContainText('000005');
      expect(cloud.wrong).toEqual([]);
    } finally {
      await cloud.stop();
    }
  });
}

for (const lang of ['ta', 'en'] as const) {
  test(`no bill is made with a wrong date: against the cloud's clock, and without a line against the last bill (${lang})`, async () => {
    test.slow();
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    const DAY = 86_400_000;
    const cloud = await standIn();
    const day = (ms: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' }).format(ms).replaceAll('/', '-');
    try {
      cloud.put(1);
      let page = await start(lang, cloud.address);
      const clock = () => page.getByTestId('clock');
      const scan = async () => {
        await expect(page.locator('#field')).toBeFocused();
        await page.keyboard.type('771\n');
        await expect(page.getByTestId('line')).toHaveCount(1);
      };
      const refused = async () => {
        await page.keyboard.press('F10');
        await expect(page.getByTestId('notice')).toHaveText(t('problem.CLOCK'));
        await expect(page.getByTestId('due')).toHaveCount(0);
      };
      await page.keyboard.press('F11');
      await page.locator('#code').fill('ABCD2345');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('account')).toContainText('KANK1');
      await page.keyboard.press('Escape');
      await expect(clock()).toHaveCount(0);

      // Three days ahead of the cloud: said with both dates, and no money is taken.
      cloud.ahead = -3 * DAY;
      await expect(clock()).toContainText(day(Date.now() - 3 * DAY), { timeout: 20_000 });
      await expect(clock()).toContainText(day(Date.now()));
      if (!process.env['CI']) await page.screenshot({ path: path.join(root, `dist/.playwright/pos-clock-${lang}.png`) });
      expect(await pastTheEdge(page)).toEqual([]);
      await scan();
      await refused();
      // The counter itself says no as well, whatever the window thinks.
      expect(await page.evaluate(() => window.counter.save([{ variantId: 'v1', qtyMilli: 1000 }], [{ mode: 'cash', amountPaise: 10_000 }], null, null))).toEqual({ ok: false, problems: ['CLOCK'] });
      // Twenty minutes are worth a word and stop nothing.
      cloud.ahead = -20 * 60_000;
      await expect(clock()).toHaveClass(/ws-banner--warn/, { timeout: 20_000 });
      await page.keyboard.press('Escape');
      await pay(page);
      await expect(page.getByTestId('notice')).toContainText('000001');

      // An empty battery: the PC wakes up more than a year ago, without a line.
      await app.close();
      cloud.up = false;
      page = await start(lang, cloud.address, `--clock=${-400 * DAY}`);
      await expect(clock()).toContainText(day(Date.now() - 400 * DAY));
      await scan();
      await refused();
      await page.keyboard.press('Delete');
      // A person may know better than the counter, but not better than the cloud.
      await page.keyboard.press('F11');
      await page.getByTestId('clock-page').getByRole('button').click();
      await expect(page.getByTestId('clock-page')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await scan();
      await pay(page);
      await expect(page.getByTestId('notice')).toContainText('IKANK1/');
      cloud.ahead = 0;
      cloud.up = true;
      await expect(clock()).toContainText(day(Date.now()), { timeout: 40_000 });
      await page.keyboard.press('F11');
      await expect(page.getByTestId('clock-page')).toBeVisible();
      await expect(page.getByTestId('clock-page').getByRole('button')).toHaveCount(0);
      // Said all the same, it is not kept: without a line the PC is found out again.
      await page.evaluate(() => window.counter.dateIsRight());
      await app.close();
      cloud.up = false;
      page = await start(lang, cloud.address, `--clock=${-400 * DAY}`);
      await expect(clock()).toContainText(day(Date.now() - 400 * DAY));
    } finally {
      await cloud.stop();
    }
  });
}

test('a counter that never had a line finds its PC out by its own last bill', async () => {
  let page = await start('en', 'http://127.0.0.1:9');
  await page.keyboard.type('8900000000013\n');
  await expect(page.getByTestId('line')).toHaveCount(1);
  await expect(page.getByTestId('clock')).toHaveCount(0);
  await pay(page);
  await expect(page.getByTestId('notice')).toContainText('ITST1/');
  await app.close();
  page = await start('en', 'http://127.0.0.1:9', `--clock=${-400 * 86_400_000}`);
  await expect(page.getByTestId('clock')).toContainText('there are records up to');
});

/** The person picks this folder in the window of the system. */
const pick = (folder: string) => app.evaluate(({ dialog }, f) => void (dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never), folder);

for (const lang of ['ta', 'en'] as const) {
  test(`bills that did not get away are on the USB stick, a removed counter makes no more, and its PC can join anew (${lang})`, async () => {
    test.slow();
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    const cloud = await standIn();
    const stick = path.join(dir, 'usb');
    mkdirSync(stick);
    const file = path.join(stick, 'Webshopify One KANK1.bills');
    // In one step: the file goes the moment the cloud has every bill, also between a look and a reading.
    const onStick = () => {
      try {
        return readFileSync(file, 'utf8').split('\n').filter(Boolean);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw error;
      }
    };
    const numbers = () => onStick().map((l) => (unseal(readLine(l) as Sealed, cloud.key.privateKey, publicKeyFrom(cloud.counterKey))?.body as { number: string }).number.slice(-6));
    try {
      cloud.put(1);
      let page = await start(lang, cloud.address);
      const sell = async (number: string) => {
        await expect(page.locator('#field')).toBeFocused();
        await page.keyboard.type('771\n');
        await expect(page.getByTestId('line')).toHaveCount(1);
        await pay(page);
        await expect(page.getByTestId('notice')).toContainText(number);
      };
      await page.keyboard.press('F11');
      await expect(page.locator('#code')).toBeFocused();
      await page.keyboard.type('ABCD2345\n');
      await expect(page.getByTestId('account')).toContainText('KANK1');
      await pick(stick);
      await page.getByRole('button', { name: t('copy.choose'), exact: true }).click();
      await expect(page.getByTestId('copy')).toHaveText(t('copy.ok', { folder: stick }));
      await page.keyboard.press('Escape');

      // With a line nothing stays on it; without one each bill is there as soon as it is saved, and nobody else can read it.
      await sell('000001');
      await expect.poll(() => cloud.bills.size, { timeout: 20_000 }).toBe(1);
      await expect.poll(onStick).toEqual([]);
      cloud.up = false;
      await sell('000002');
      await sell('000003');
      await expect.poll(numbers).toEqual(['000002', '000003']);
      expect(readFileSync(file, 'latin1')).not.toMatch(/KANK1|Kannan|BillCreated/);

      // Pulled out: it is said, billing goes on, and all of it is there when the stick is back.
      renameSync(stick, `${stick}-gone`);
      await sell('000004');
      await expect(page.getByTestId('no-copy')).toContainText(t('copy.failed', { folder: stick }), { timeout: 20_000 });
      renameSync(`${stick}-gone`, stick);
      await sell('000005');
      await expect.poll(numbers).toEqual(['000002', '000003', '000004', '000005']);
      await expect(page.getByTestId('no-copy')).toHaveCount(0, { timeout: 20_000 });

      // Removed while it was away: no more bills, also after it was off; what it holds stays.
      cloud.known = false;
      cloud.removed = true;
      cloud.up = true;
      await expect(page.getByTestId('cut-off')).toContainText(t('shop.cutOff'), { timeout: 40_000 });
      await app.close();
      cloud.up = false;
      page = await start(lang, cloud.address);
      await expect(page.getByTestId('cut-off')).toBeVisible();
      await page.keyboard.type('771\n');
      await page.keyboard.press('F10');
      await expect(page.getByTestId('notice')).toHaveText(t('problem.REMOVED'));
      await page.keyboard.press('Delete');
      await expect(page.getByTestId('line')).toHaveCount(0);

      // The PC becomes a new counter with a series of its own, but not before its old bills are safe.
      cloud.up = true;
      renameSync(stick, `${stick}-gone`);
      await page.keyboard.press('F11');
      await expect(page.getByTestId('removed')).toHaveText(t('shop.removed', { count: 4 }));
      await expect(page.getByTestId('line-state')).toHaveText(t('shop.line.cutOff'));
      await expect(page.locator('#code')).toBeFocused();
      // The page is longer than the window: it moves under the header, and the way back can be reached.
      expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
      await page.getByRole('button', { name: t('setup.back') }).scrollIntoViewIfNeeded();
      await expect(page.getByRole('button', { name: t('setup.back') })).toBeInViewport();
      await expect(page.locator('header')).toBeInViewport();
      if (!process.env['CI']) await page.screenshot({ path: path.join(root, `dist/.playwright/pos-removed-${lang}.png`), fullPage: true });
      expect(await pastTheEdge(page)).toEqual([]);
      cloud.retired = cloud.secret;
      cloud.known = true;
      Object.assign(cloud, { code: 'EFGH6789', id: '00000000-0000-4000-8000-000000000002', letter: 'K2', secret: 'another secret' });
      await page.locator('#code').fill('EFGH6789');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('told')).toHaveText(t('shop.join.unsent'));
      expect(cloud.code).toBe('EFGH6789');
      renameSync(`${stick}-gone`, stick);
      await page.locator('#code').press('Enter');
      await expect(page.getByTestId('account')).toContainText('KANK2');
      await page.keyboard.press('Escape');
      await sell('KANK2/');
      await expect(page.getByTestId('notice')).toContainText('000001');
      // The old counter's file is untouched by the new one.
      expect(onStick()).toHaveLength(4);
      await expect.poll(() => [...cloud.bills.values()].map((b) => b.number).filter((n) => n.includes('KANK2')).length, { timeout: 20_000 }).toBe(1);
    } finally {
      await cloud.stop();
    }
  });
}

test('a counter with a bill on its screen joins nothing until the bill is done', async () => {
  const cloud = await standIn();
  try {
    const page = await start('en', cloud.address);
    await page.keyboard.type('8900000000013\n');
    await expect(page.getByTestId('line')).toHaveCount(1);
    await page.keyboard.press('F11');
    await expect(page.locator('#code')).toBeFocused();
    await page.keyboard.type('ABCD2345\n');
    await expect(page.getByTestId('told')).toHaveText(translate(posDictionaries, 'en', 'shop.join.bill'));
    // The code was not spent on it.
    expect(cloud.code).toBe('ABCD2345');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('line')).toHaveCount(1);
  } finally {
    await cloud.stop();
  }
});

/** As the API writes it (`apps/api/src/app/users/pin.ts`). */
const hashOf = (pin: string) => {
  const salt = randomBytes(16);
  return ['scrypt', 16384, 8, 1, salt.toString('base64'), scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1 }).toString('base64')].join('$');
};
for (const lang of ['ta', 'en'] as const) {
  test(`the counter asks who is there, writes it on each bill, and a manager allows more than it may give (${lang})`, async () => {
    test.slow();
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    const cloud = await standIn();
    const picture = (page: Page, name: string) => (process.env['CI'] ? Promise.resolve() : page.screenshot({ path: path.join(root, `dist/.playwright/pos-${name}-${lang}.png`) }).then(() => undefined));
    try {
      cloud.put(1);
      cloud.discountPercent = 5;
      let page = await start(lang, cloud.address);
      const field = page.locator('#field');
      const told = page.getByTestId('pin-told');
      const people = page.getByTestId('person');
      await page.keyboard.press('F11');
      await expect(page.locator('#code')).toBeFocused();
      await page.keyboard.type('ABCD2345\n');
      await expect(page.getByTestId('account')).toContainText('Kannan Stores');
      await page.keyboard.press('Escape');
      await expect(field).toBeFocused();
      // Nobody has a PIN: nobody is asked.
      await page.keyboard.type('771\n');
      await expect(page.getByTestId('line')).toHaveCount(1);
      await pay(page);
      await expect(page.getByTestId('notice')).toContainText('000001');
      // The owner gives three people a PIN.
      const [anbu, bala] = [{ id: 'a', name: 'Anbu', role: 'cashier', pin: hashOf('4821') }, { id: 'b', name: 'Bala Subramaniam Venkatesan', role: 'manager', pin: hashOf('730915') }] as const;
      cloud.people = [anbu, bala, { id: 'c', name: 'Chitra', role: 'cashier', pin: hashOf('9051') }];
      await expect(page.locator('#pin')).toBeFocused({ timeout: 20_000 });
      await expect(people).toHaveCount(3);
      await picture(page, 'lock');
      expect(await pastTheEdge(page)).toEqual([]);
      // No bill without a person, whatever the window says; and the window is told no hash, nor is one lying about.
      expect(await page.evaluate(() => window.counter.save([{ variantId: 'v1', qtyMilli: 1000 }], [{ mode: 'cash', amountPaise: 10_000 }], null, null))).toEqual({ ok: false, problems: ['LOCKED'] });
      expect(JSON.stringify(await page.evaluate(() => window.counter.state()))).not.toContain('scrypt');
      for (const file of readdirSync(path.join(dir, 'data')).filter((f) => f.startsWith('account'))) expect(readFileSync(path.join(dir, 'data', file), 'utf8')).not.toMatch(/scrypt|Anbu/);
      // The keys of the bill do nothing here; a scan is no try.
      await page.keyboard.press('F10');
      await page.keyboard.press('F11');
      await page.keyboard.press('Escape');
      await page.keyboard.type('8901030895494\n');
      await expect(told).toHaveText(t('pin.form'));
      await page.keyboard.type('4822\n');
      await expect(told).toHaveText(t('pin.wrong'));
      await page.keyboard.type('4821\n');
      await expect(field).toBeFocused();
      await expect(page.getByTestId('who')).toContainText('Anbu');

      // More than five percent: a manager's name and PIN, and no cashier's.
      await page.keyboard.type('771\n');
      await expect(page.getByTestId('line')).toHaveCount(1);
      await page.keyboard.press('F3');
      await expect(page.getByTestId('off-hint')).toBeVisible();
      await page.keyboard.type('12.5%\n');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('approve.title', { percent: 13 }));
      await expect(people).toHaveCount(1);
      await expect(page.locator('#pin')).toBeFocused();
      await picture(page, 'approve');
      expect(await pastTheEdge(page)).toEqual([]);
      // Left with Esc: the discount is asked again, and none was given.
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('off-hint')).toBeVisible();
      await expect(page.getByTestId('off')).toHaveCount(0);
      await expect(field).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.locator('#pin')).toBeFocused();
      await page.keyboard.type('4821\n');
      await expect(told).toHaveText(t('pin.wrong'));
      await page.keyboard.type('730915\n');
      await expect(page.getByTestId('off')).toHaveText('−12.5%');
      // It reaches as far as was allowed: twenty is asked anew.
      expect(await page.evaluate(() => window.counter.save([{ variantId: 'v1', qtyMilli: 1000, off: { percent: 2_000 } }], [{ mode: 'cash', amountPaise: 8_000 }], null, null))).toEqual({ ok: false, problems: ['DISCOUNT_LIMIT'] });
      expect(await page.evaluate(() => window.counter.approve('a', '4821', [{ variantId: 'v1', qtyMilli: 1000, off: { percent: 2_000 } }], null, null).then(() => 'allowed', () => 'refused'))).toBe('refused');
      // Aside, locked, taken back by someone else: the approval is still with the bill.
      await page.keyboard.press('F5');
      await expect(page.getByTestId('line')).toHaveCount(0);
      await page.keyboard.press('Control+l');
      await expect(page.locator('#pin')).toBeFocused();
      await expect(people.first()).toHaveAttribute('aria-selected', 'true');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.type('9051\n');
      await expect(page.getByTestId('who')).toContainText('Chitra');
      await expect(field).toBeFocused();
      await page.keyboard.press('F5');
      await expect(page.getByTestId('held')).toHaveCount(1);
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('off')).toHaveText('−12.5%');
      await pay(page);
      await expect(page.getByTestId('notice')).toContainText('000002');
      await expect.poll(() => [...cloud.bills.values()].map((b) => [b.by, b.approvedBy]), { timeout: 20_000 }).toEqual([[undefined, undefined], ['Chitra', bala.name]]);
      // The next bill has no approval left over.
      await page.keyboard.type('771\n');
      await expect(page.getByTestId('line')).toHaveCount(1);
      expect(await page.evaluate(() => window.counter.save([{ variantId: 'v1', qtyMilli: 1000, off: { percent: 1_000 } }], [{ mode: 'cash', amountPaise: 9_000 }], null, null))).toEqual({ ok: false, problems: ['DISCOUNT_LIMIT'] });

      // Left alone in the midst of the money, it locks itself; the bill and what was paid wait.
      await page.keyboard.press('F7');
      await expect(page.getByTestId('due')).toBeVisible();
      await page.locator('#field').fill('40');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('due')).toHaveText('₹60.00');
      // The bill holds up what the cloud says; the shorter time comes to the counter after it.
      await page.keyboard.press('Escape');
      await page.keyboard.press('Delete');
      cloud.lockMinutes = 0.05;
      await expect(page.locator('#pin')).toBeFocused({ timeout: 25_000 });
      await page.keyboard.type('9051\n');
      await expect(field).toBeFocused();
      await page.keyboard.type('771\n');
      await expect(page.getByTestId('line')).toHaveCount(1);
      await page.keyboard.press('F7');
      await page.locator('#field').fill('40');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('due')).toHaveText('₹60.00');
      await expect(page.locator('#pin')).toBeFocused({ timeout: 25_000 });
      await expect(page.getByText(t('lock.bill'))).toBeVisible();
      await page.keyboard.type('9051\n');
      await expect(page.getByTestId('due')).toHaveText('₹60.00');
      await page.keyboard.press('F10');
      await expect(page.getByTestId('notice')).toContainText('000003');

      // Without a line and after a start it asks again; five wrong ones shut it, also over the next start.
      await app.close();
      cloud.up = false;
      page = await start(lang, cloud.address);
      await expect(page.locator('#pin')).toBeFocused();
      for (let i = 0; i < 4; i++) {
        await page.keyboard.type('1111\n');
        // The same words as before: only time tells the new answer from the old.
        await page.waitForTimeout(500);
        await expect.poll(() => page.evaluate(() => (document.querySelector('ws-pin button[type=submit]') as HTMLButtonElement).disabled)).toBe(false);
        await expect(page.getByTestId('pin-told')).toHaveText(t('pin.wrong'));
      }
      await page.keyboard.type('1111\n');
      const shut = page.getByTestId('pin-told');
      await expect(shut).toContainText(t('pin.wait', { time: '|' }).split('|')[0]);
      await app.close();
      page = await start(lang, cloud.address);
      await expect(page.locator('#pin')).toBeFocused();
      await page.keyboard.type('9051\n');
      await expect(page.getByTestId('pin-told')).toContainText(t('pin.wait', { time: '|' }).split('|')[0]);
      expect(await page.evaluate(() => window.counter.state().then((s) => [s.locked, s.who]))).toEqual([true, null]);
    } finally {
      await cloud.stop();
    }
  });
}

for (const lang of ['ta', 'en'] as const) {
  test(`a shift is opened with the cash there is, money goes in and out, and the count is told what was expected only after it (${lang})`, async () => {
    test.slow();
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    const cloud = await standIn();
    const picture = (page: Page, name: string) => (process.env['CI'] ? Promise.resolve() : page.screenshot({ path: path.join(root, `dist/.playwright/pos-${name}-${lang}.png`), fullPage: true }).then(() => undefined));
    try {
      cloud.put(1);
      cloud.shiftRequired = true;
      let page = await start(lang, cloud.address);
      let keys = page.keyboard;
      await keys.press('F11');
      await expect(page.locator('#code')).toBeFocused();
      await keys.type('ABCD2345\n');
      await expect(page.getByTestId('account')).toContainText('Kannan Stores');
      await keys.press('Escape');
      await expect(page.locator('#field')).toBeFocused();
      // The owner wants a shift: the page opens by itself before money is taken, and the bill waits.
      await keys.type('771\n');
      await expect(page.getByTestId('line')).toHaveCount(1);
      await keys.press('F10');
      await expect(page.getByTestId('bill-waits')).toHaveText(t('problem.NO_SHIFT'));
      expect(await page.evaluate(() => window.counter.save([{ variantId: 'v1', qtyMilli: 1000 }], [{ mode: 'cash', amountPaise: 10_000 }], null, null))).toEqual({ ok: false, problems: ['NO_SHIFT'] });
      await expect(page.locator('#opening')).toBeFocused();
      await keys.type('abc\n');
      await expect(page.getByTestId('told')).toHaveText(t('amount.wrong'));
      await page.locator('#opening').fill('500');
      await keys.press('Enter');
      await expect(page.getByTestId('told')).toHaveText(t('shift.opened'));
      await keys.press('Escape');
      await expect(page.getByTestId('line')).toHaveCount(1);
      // Two hundred given for a hundred: a hundred stays.
      await keys.press('F6');
      await expect(page.getByTestId('due')).toBeVisible();
      await keys.type('200\n');
      await expect(page.getByTestId('notice')).toContainText('000001');
      await keys.type('771\n');
      await expect(page.getByTestId('line')).toHaveCount(1);
      await keys.press('F7');
      await expect(page.getByTestId('due')).toBeVisible();
      await keys.press('Enter');
      await expect(page.getByTestId('notice')).toContainText('000002');

      // Off and on again: the shift is still open. Milk is paid from the drawer.
      app.process().kill('SIGKILL');
      await app.close().catch(() => undefined);
      page = await start(lang, cloud.address);
      keys = page.keyboard;
      await expect(page.getByTestId('drawer')).toContainText(t('shift.isOpen', { when: '|' }).split('|')[0]);
      expect(await pastTheEdge(page)).toEqual([]);
      await keys.press('F6');
      await expect(page.locator('#amount')).toBeFocused();
      await keys.type('150');
      await keys.press('Enter');
      await expect(page.getByTestId('told')).toHaveText(t('shift.REASON'));
      await expect(page.locator('#move-reason')).toBeFocused();
      await keys.type('Milk\n');
      await expect(page.getByTestId('move')).toContainText('−₹150.00');
      // Before the count nothing on the page or behind it says what should be there.
      expect(JSON.stringify(await page.evaluate(() => window.counter.shift()))).not.toMatch(/expected|45000/);
      await expect(page.locator('ws-shift')).not.toContainText('450.00');
      await page.locator('#counted').fill('440');
      await keys.press('Enter');
      await expect(page.getByTestId('differs')).toContainText('₹450.00');
      await expect(page.getByTestId('differs')).toContainText(t('shift.short'));
      await expect(page.locator('#reason')).toBeFocused();
      await picture(page, 'shift');
      expect(await pastTheEdge(page)).toEqual([]);
      await keys.press('Enter');
      await expect(page.getByTestId('told')).toHaveText(t('shift.REASON'));
      await expect(page.locator('#reason')).toBeFocused();
      // Counted again, a little more was there.
      await page.locator('#counted').fill('445');
      await keys.press('Enter');
      await expect(page.getByTestId('differs')).toContainText('₹5.00');
      await expect(page.locator('#reason')).toBeFocused();
      await keys.type('Change given wrongly\n');
      await expect(page.getByTestId('told')).toHaveText(t('shift.closed'));
      const report = page.getByTestId('report');
      for (const text of ['₹200.00', '₹500.00', '−₹150.00', '₹450.00', '₹445.00', 'Change given wrongly', t('shift.unverified', { amount: '₹100.00' })]) await expect(report).toContainText(text);
      await picture(page, 'shift-report');
      expect(await pastTheEdge(page)).toEqual([]);
      // The owner has it, and the first count too.
      await expect.poll(() => cloud.shifts, { timeout: 20_000 }).toMatchObject([{ bills: 2, expectedPaise: 45_000, countedPaise: 44_500, firstCountPaise: 44_000, reason: 'Change given wrongly' }]);
      await page.waitForTimeout(1_000);
      expect([cloud.shifts.length, [...cloud.bills.values()].map((b) => b.times)]).toEqual([1, [1, 1]]);
      // The next one begins with what was left, and closes at once when the cash is right.
      await expect(page.locator('#opening')).toBeFocused();
      await keys.type('445\n');
      await expect(page.locator('#counted')).toBeVisible();
      await page.locator('#counted').fill('445');
      await keys.press('Enter');
      await expect(report).toContainText(t('shift.right'));
      await keys.press('Escape');
      await expect(page.getByTestId('drawer')).toContainText(t('shift.isClosed'));
    } finally {
      await cloud.stop();
    }
  });
}

for (const lang of ['ta', 'en'] as const) {
  test(`goods come back: found by the bill's number, allowed by a manager, paid from the drawer, printed, and never twice (${lang})`, async () => {
    test.slow();
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    const cloud = await standIn();
    const picture = (page: Page, name: string) => (process.env['CI'] ? Promise.resolve() : page.screenshot({ path: path.join(root, `dist/.playwright/pos-${name}-${lang}.png`) }).then(() => undefined));
    try {
      cloud.put(1, { pricePaise: 10_050 });
      cloud.put(2, { unit: 'KG', pricePaise: 6_137 });
      let page = await start(lang, cloud.address);
      const keys = page.keyboard;
      await keys.press('F11');
      await expect(page.locator('#code')).toBeFocused();
      await keys.type('ABCD2345\n');
      await expect(page.getByTestId('account')).toContainText('Kannan Stores');
      await keys.press('Escape');
      await expect(page.locator('#field')).toBeFocused();
      // Two packets and 1.255 kg: 201.00 and 77.02, together 278.
      await keys.type('771\n771\n');
      await expect(page.getByTestId('line')).toContainText('₹201.00');
      await keys.type('772\n');
      await expect(page.locator('label[for=field]')).toContainText(t('unit.KG'));
      await keys.type('1.255\n');
      await expect(page.getByTestId('total')).toHaveText('₹278.00');
      // With a bill on the screen goods do not come back.
      await keys.press('Shift+F9');
      await expect(page.getByTestId('notice')).toHaveText(t('returns.first'));
      await pay(page);
      await expect(page.getByTestId('notice')).toContainText('000001');
      await keys.press('F6');
      await expect(page.locator('#opening')).toBeFocused();
      await keys.type('500\n');
      await expect(page.getByTestId('told')).toHaveText(t('shift.opened'));
      await keys.press('Escape');
      await expect(page.locator('#field')).toBeFocused();

      await keys.press('Shift+F9');
      const find = page.locator('#find-bill');
      const told = page.getByTestId('told');
      await expect(find).toBeFocused();
      await keys.type('999\n');
      await expect(told).toHaveText(t('returns.notFound'));
      await find.fill('000001');
      await expect(page.getByTestId('found-bill')).toHaveCount(1);
      await keys.press('Enter');
      const came = page.locator('.came');
      await expect(came).toHaveCount(2);
      await expect(came.first()).toBeFocused();
      // Nothing, too much, no reason, no buyer: each is said, and the field that lacks it waits.
      await keys.press('Enter');
      await expect(told).toHaveText(t('returns.NOTHING'));
      await came.first().fill('3');
      await keys.press('Enter');
      await expect(told).toHaveText(t('returns.QTY'));
      await expect(came.first()).toBeFocused();
      await came.first().fill('1');
      await came.nth(1).fill('0.4');
      await expect(page.getByTestId('give')).toHaveText('₹125.00');
      await keys.press('Enter');
      await expect(told).toHaveText(t('returns.REASON'));
      await expect(page.locator('#why')).toBeFocused();
      await keys.type('Packet torn\n');
      await expect(told).toHaveText(t('returns.RECIPIENT'));
      await expect(page.locator('#who')).toBeFocused();
      await page.locator('#who').fill('Selvi');
      await page.locator('#who-address').fill('4, Car Street, Karur');
      await picture(page, 'returns');
      expect(await pastTheEdge(page)).toEqual([]);
      await page.locator('#who-address').press('Enter');
      await expect(page.getByTestId('notice')).toContainText('CKANK1/');
      await expect(page.getByTestId('notice')).toContainText('₹125.00');
      await expect.poll(() => cloud.credits.length, { timeout: 20_000 }).toBe(1);
      expect(cloud.credits[0]).toMatchObject({ grandPaise: 12_500, mode: 'cash', restock: true, reason: 'Packet torn' });
      if (lang === 'en') await expect.poll(() => readPrinter(readFileSync(paper()), 48).lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ')).toMatch(/CREDIT NOTE.*For bill: IKANK1\/27\/000001.*Given back: Cash 125\.00.*Reason: Packet torn/);

      // From now on a manager has to allow it.
      cloud.people = [{ id: 'a', name: 'Anbu', role: 'cashier', pin: hashOf('4821') }, { id: 'b', name: 'Bala', role: 'manager', pin: hashOf('730915') }];
      await expect(page.locator('#pin')).toBeFocused({ timeout: 20_000 });
      await keys.type('4821\n');
      await expect(page.getByTestId('who')).toContainText('Anbu');
      const rest = { billId: '', lines: [{ lineNo: 1, qtyMilli: 1_000 }, { lineNo: 2, qtyMilli: 855 }], mode: 'cash' as const, reason: 'Sour', restock: false, buyer: { name: 'Selvi', address: 'Karur' } };
      const ask = (over: object, approver: { id: string; pin: string } | null) => page.evaluate(async ([r, who]) => window.counter.giveBack({ ...(r as typeof rest), billId: (await window.counter.findBills('000001'))[0].id }, who as never), [{ ...rest, ...over }, approver] as const);
      expect([await ask({}, null), await ask({}, { id: 'a', pin: '4821' }), await ask({}, { id: 'b', pin: '1111' }), await ask({ lines: [{ lineNo: 1, qtyMilli: 1_001 }] }, { id: 'b', pin: '730915' })]).toMatchObject([{ problem: 'APPROVER' }, { problem: 'APPROVER' }, { problem: 'PIN', pin: { answer: 'wrong' } }, { problem: 'QTY' }]);
      await page.locator('#field').focus();
      await keys.press('Shift+F9');
      await expect(find).toBeFocused();
      await expect(page.getByTestId('found-bill')).toHaveCount(1);
      await keys.press('Enter');
      await expect(page.getByTestId('sold').first()).toContainText(t('returns.was', { qty: 1 }));
      await page.getByRole('button', { name: t('returns.all'), exact: true }).click();
      await expect(came.first()).toHaveValue('1');
      await expect(came.nth(1)).toHaveValue('0.855');
      await expect(page.locator('#why')).toBeFocused();
      await keys.type('Sour');
      await page.getByRole('checkbox').uncheck();
      await page.locator('#who').fill('Selvi');
      await page.locator('#who-address').fill('Karur');
      await page.locator('#who-address').press('Enter');
      await expect(page.locator('#pin')).toBeFocused();
      await expect(page.getByTestId('person')).toHaveCount(1);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('returns.allow', { amount: '₹153.00' }));
      await keys.type('4821\n');
      await expect(page.getByTestId('pin-told')).toHaveText(t('pin.wrong'));
      await keys.type('730915\n');
      await expect(page.getByTestId('notice')).toContainText('₹153.00');
      await expect.poll(() => cloud.credits.length, { timeout: 20_000 }).toBe(2);
      expect(cloud.credits[1]).toMatchObject({ grandPaise: 15_300, restock: false, by: { name: 'Anbu' }, approvedBy: { name: 'Bala' } });
      // All of it came back: 125 and 153 are the 278 of the bill, and nothing is left.
      await expect(page.locator('#field')).toBeFocused();
      await keys.press('Shift+F9');
      await expect(page.getByTestId('found-bill')).toHaveCount(1);
      await keys.press('Enter');
      await expect(page.getByTestId('sold')).toHaveCount(2);
      for (const i of [0, 1]) await expect(came.nth(i)).toBeDisabled();
      await keys.press('Escape');
      await expect(find).toBeFocused();
      await keys.press('Escape');
      // The drawer has that much less.
      await expect(page.locator('#field')).toBeFocused();
      await keys.press('F6');
      await page.locator('#counted').fill('222');
      await page.locator('#counted').press('Enter');
      await expect(page.getByTestId('report')).toContainText(t('shift.right'));
      await expect(page.getByTestId('report')).toContainText(t('shift.returns', { count: 2 }));
      expect(await pastTheEdge(page)).toEqual([]);
      await app.close();
      page = await start(lang, cloud.address);
      expect(await page.evaluate(() => window.counter.state().then((s) => s.waiting))).toBe(0);
    } finally {
      await cloud.stop();
    }
  });
}

for (const lang of ['ta', 'en'] as const) {
  test(`goods sold at another counter come back here: asked for with a line only, asked again when the money goes out, and what came back elsewhere is known here (${lang})`, async () => {
    test.slow();
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    const cloud = await standIn();
    try {
      cloud.put(1, { pricePaise: 10_000 });
      const page = await start(lang, cloud.address);
      const keys = page.keyboard;
      await keys.press('F11');
      await expect(page.locator('#code')).toBeFocused();
      await keys.type('ABCD2345\n');
      await expect(page.getByTestId('account')).toContainText('Kannan Stores');
      await keys.press('Escape');
      await expect(page.locator('#field')).toBeFocused();
      const tax = { taxablePaise: 28_572, cgstPaise: 714, sgstPaise: 714, igstPaise: 0, cessPaise: 0 };
      const other = {
        id: '01KXYZ00000000000000000001', number: 'IKANK2/27/000041', type: 'I' as const, billDate: '2026-12-30', createdAt: '2026-12-30T06:00:00.000Z', counter: 'K2', silentSince: '2026-12-30T08:00:00.000Z', returns: [],
        shop: { name: 'Kannan Stores', nameTa: null, address: '4, Car Street, Karur 639001', state: 'Tamil Nadu', stateCode: '33', phone: null, taxMode: 'regular' as const, gstin: '33AAAAA0000A1Z0', fssai: null, hsnDigits: 4 as const, test: true },
        recipient: { name: 'Mani', address: 'Karur', state: 'Tamil Nadu', stateCode: '33' }, place: null, customer: null, ...tax, roundOffPaise: 0, grandPaise: 30_000,
        lines: [{ variantId: 'v1', name: 'Tea 1', nameTa: 'தேயிலை 1', unit: 'PCS', hsnCode: '0902', qtyMilli: 3_000, pricePaise: 10_000, mrpPaise: null, discountPaise: 0, ratePercent: 5, cessPercent: 0, ...tax, totalPaise: 30_000 }],
      };
      // A real shop's bill is no business of a test counter, and is not shown.
      cloud.others = [other, { ...other, id: '01KXYZ00000000000000000002', number: 'IKANK3/27/000041', shop: { ...other.shop, test: false } }];

      await keys.press('Shift+F9');
      const [find, told, found] = [page.locator('#find-bill'), page.getByTestId('told'), page.getByTestId('found-bill')];
      await expect(find).toBeFocused();
      await keys.type('041');
      await keys.press('F9');
      await expect(told).toHaveText(t('returns.longer'));
      await find.fill('000099');
      await keys.press('F9');
      await expect(told).toHaveText(t('returns.nowhere'));
      cloud.up = false;
      await find.fill('000041');
      await keys.press('F9');
      await expect(told).toHaveText(t('returns.OFFLINE'));
      cloud.up = true;
      await keys.press('F9');
      await expect(found).toHaveCount(1);
      await expect(found).toContainText(`${t('shop.counter')} K2`);
      expect(await pastTheEdge(page)).toEqual([]);
      await expect(find).toBeFocused();
      await keys.press('Enter');
      await expect(page.getByTestId('elsewhere')).toContainText(t('returns.madeAt', { counter: 'K2' }));
      await expect(page.getByTestId('elsewhere')).toContainText(t('returns.silent', { when: '|' }).split('|')[1]);
      const came = page.locator('.came');
      await expect(came).toBeFocused();
      await came.fill('2');
      await page.locator('#why').fill('Stale');
      await expect(page.locator('#who')).toHaveValue('Mani');
      if (!process.env['CI']) await page.screenshot({ path: path.join(root, `dist/.playwright/pos-returns-elsewhere-${lang}.png`) });
      expect(await pastTheEdge(page)).toEqual([]);
      // The line is lost before the money goes out: nothing is given.
      cloud.up = false;
      await page.locator('#why').press('Enter');
      await expect(told).toHaveText(t('returns.OFFLINE'));
      cloud.up = true;
      // Meanwhile two of the three came back at the third counter: two more are too many, one is right.
      cloud.others = [{ ...other, returns: [{ noteId: '01KXYZ00000000000000000009', billId: other.id, lines: [{ lineNo: 1, qtyMilli: 2_000 }] }] }];
      await page.locator('#why').press('Enter');
      await expect(told).toHaveText(t('returns.QTY'));
      expect(cloud.credits).toHaveLength(0);
      await keys.press('Escape');
      await expect(find).toBeFocused();
      await keys.press('F9');
      await expect(found).toHaveCount(1);
      await keys.press('Enter');
      await expect(page.getByTestId('sold')).toContainText(t('returns.was', { qty: 2 }));
      await came.fill('1');
      await page.locator('#why').fill('Stale');
      await page.locator('#why').press('Enter');
      await expect(page.getByTestId('notice')).toContainText('CKANK1/');
      await expect(page.getByTestId('notice')).toContainText('₹100.00');
      await expect.poll(() => cloud.credits.length, { timeout: 20_000 }).toBe(1);
      expect(cloud.credits[0]).toMatchObject({ grandPaise: 10_000, against: { id: other.id, number: other.number }, recipient: { name: 'Mani' } });

      // The other way: of a bill made here two came back elsewhere. Known here without a line.
      await keys.type('771\n771\n771\n');
      await expect(page.getByTestId('total')).toHaveText('₹300.00');
      await pay(page);
      await expect.poll(() => cloud.bills.size, { timeout: 20_000 }).toBe(1);
      const [own] = [...cloud.bills.keys()];
      cloud.returnedElsewhere = [{ noteId: '01KXYZ00000000000000000010', billId: own, lines: [{ lineNo: 1, qtyMilli: 2_000 }] }];
      await expect.poll(() => page.evaluate((id) => window.counter.soldBill(id).then((b) => b?.returned), own), { timeout: 20_000 }).toEqual([{ lineNo: 1, qtyMilli: 2_000 }]);
      cloud.up = false;
      expect(await page.evaluate((billId) => window.counter.giveBack({ billId, lines: [{ lineNo: 1, qtyMilli: 2_000 }], mode: 'cash', reason: 'Again', restock: true, buyer: { name: 'Mani', address: 'Karur' } }, null), own)).toEqual({ ok: false, problem: 'QTY' });
      expect(await page.evaluate((billId) => window.counter.giveBack({ billId, lines: [{ lineNo: 1, qtyMilli: 1_000 }], mode: 'cash', reason: 'The last', restock: true, buyer: { name: 'Mani', address: 'Karur' } }, null), own)).toMatchObject({ ok: true, grandPaise: 10_000 });
    } finally {
      await cloud.stop();
    }
  });
}

for (const lang of ['ta', 'en'] as const) {
  test(`quick keys: chosen at the counter without the mouse, one press adds the item or asks how much of it, at today's price, and they are there after a restart without a line (${lang})`, async () => {
    test.slow();
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    const cloud = await standIn();
    try {
      for (let n = 1; n <= 12; n++) cloud.put(n, { pricePaise: 1_000 * n, barcodes: n === 1 ? ['771'] : [] });
      cloud.put(20, { name: 'Ponni boiled rice, first quality, old', nameTa: 'பொன்னி புழுங்கல் அரிசி, முதல் தரம், பழையது', unit: 'KG', pricePaise: 6_000, barcodes: [] });
      let page = await start(lang, cloud.address);
      let keys = page.keyboard;
      await keys.press('F11');
      await expect(page.locator('#code')).toBeFocused();
      await keys.type('ABCD2345\n');
      await expect(page.getByTestId('account')).toContainText('Kannan Stores');
      await keys.press('Escape');
      await expect(page.locator('#field')).toBeFocused();
      await expect(page.getByTestId('quick')).toHaveCount(0);

      await keys.press('Control+k');
      const [find, told, all] = [page.locator('#quick-find'), page.getByTestId('told'), page.getByTestId('quick-key')];
      await expect(find).toBeFocused();
      const put = async (text: string, first: string) => {
        await find.fill(text);
        await expect(page.getByTestId('quick-found').first()).toContainText(first);
        const before = await all.count();
        await keys.press('Enter');
        await expect(all).toHaveCount(before + 1);
        await expect(find).toHaveValue('');
        await expect(find).toBeFocused();
      };
      const rice = lang === 'ta' ? 'பொன்னி' : 'Ponni';
      await put('Ponni', rice);
      await put('771', lang === 'ta' ? 'தேயிலை 1' : 'Tea 1');
      await find.fill('Ponni');
      await expect(page.getByTestId('quick-found')).toHaveCount(1);
      await keys.press('Enter');
      await expect(told).toHaveText(t('quick.already'));
      await find.fill('zzz');
      await keys.press('Enter');
      await expect(told).toHaveText(t('quick.notFound'));
      // Enter in the same moment as the text, before its list is there: nothing of the list before is taken.
      await find.fill('Tea 5');
      await expect(page.getByTestId('quick-found').first()).toBeVisible();
      await find.evaluate((el: HTMLInputElement) => {
        el.value = 'zzz';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.form?.requestSubmit();
      });
      await expect(told).toHaveText(t('quick.notFound'));
      await expect(all).toHaveCount(2);
      expect(await pastTheEdge(page)).toEqual([]);
      if (!process.env['CI']) await page.screenshot({ path: path.join(root, `dist/.playwright/pos-quick-setup-${lang}.png`) });
      await keys.press('Escape');

      // The weight is asked at once; the packet is there at once, and again one more of it.
      const tiles = page.getByTestId('tile');
      const line = page.getByTestId('line');
      await expect(tiles).toHaveCount(2);
      await expect(page.locator('#field')).toBeFocused();
      // What was typed of a name before is not taken for the weight.
      await keys.type('tea');
      await keys.press('Alt+1');
      await expect(page.locator('label[for=field]')).toContainText(t('unit.KG'));
      await expect(page.locator('#field')).toHaveValue('');
      await keys.type('1.5\n');
      await expect(line).toHaveCount(1);
      await expect(line.first()).toContainText('₹90.00');
      await keys.press('Alt+2');
      await keys.press('Alt+2');
      await expect(line).toHaveCount(2);
      await expect(line.nth(1)).toContainText('₹20.00');
      await expect(page.locator('#field')).toBeFocused();
      // Pressed one behind the other: the packet waits until the weight is said, and none of it is lost. A key without an item does nothing.
      await keys.press('Alt+1');
      await keys.press('Alt+2');
      await keys.type('0.25\n');
      await expect(line).toHaveCount(3);
      await keys.press('Alt+7');
      await tiles.nth(1).click();
      await expect(line.nth(1)).toContainText(lang === 'ta' ? 'தேயிலை 1' : 'Tea 1');
      const total = page.getByTestId('total');
      await expect(total).toHaveText('₹135.00');
      // While the money is asked no key adds anything.
      await keys.press('F10');
      await expect(page.getByTestId('due')).toBeVisible();
      await expect(tiles.first()).toBeDisabled();
      await keys.press('Alt+2');
      await expect(total).toHaveText('₹135.00');
      await keys.type('200\n');
      await expect(page.getByTestId('notice')).toContainText('000001');

      // Twelve keys: the second row with Shift, on both sizes of a screen.
      const ids = await page.evaluate(async () => { const have = (await window.counter.quickKeys()).map((k) => k.variantId); const more = Array.from({ length: 11 }, (_, i) => `v${i + 2}`); return (await window.counter.setQuickKeys([...have, ...more])).length; });
      expect(ids).toBe(13);
      await expect(tiles).toHaveCount(10, { timeout: 10_000 });
      expect(await pastTheEdge(page)).toEqual([]);
      await keys.press('Alt+Shift+1');
      await expect(line).toHaveCount(1);
      await expect(line).toContainText('₹100.00');
      await page.getByTestId('more-keys').click();
      await expect(tiles).toHaveCount(3);
      await page.getByTestId('more-keys').click();
      await expect(page.locator('#field')).toBeFocused();
      if (!process.env['CI']) await page.screenshot({ path: path.join(root, `dist/.playwright/pos-quick-${lang}.png`) });
      if (!process.env['CI']) {
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1600, 900));
        await page.waitForFunction(() => innerHeight > 800);
        await page.screenshot({ path: path.join(root, `dist/.playwright/pos-quick-large-${lang}.png`) });
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 700));
        await page.waitForFunction(() => innerHeight <= 700);
      }
      // The bill keeps its room above the keys, on the smallest screen too.
      expect(await page.locator('.lines').evaluate((el) => el.clientHeight)).toBeGreaterThan(150);
      for (const wrong of [['v1', 'v1'], Array.from({ length: 21 }, (_, i) => `x${i}`), 'v1', [7]]) expect(await page.evaluate((w) => window.counter.setQuickKeys(w as never).then(() => 'taken', () => 'refused'), wrong)).toBe('refused');
      await keys.press('F10');
      await expect(page.getByTestId('due')).toBeVisible();
      await keys.press('Enter');
      await expect(page.getByTestId('notice')).toContainText('000002');

      // Dearer now, and one of them gone; then off and on again without a line.
      cloud.put(20, { name: 'Ponni boiled rice, first quality, old', nameTa: 'பொன்னி புழுங்கல் அரிசி, முதல் தரம், பழையது', unit: 'KG', pricePaise: 6_500, barcodes: [] });
      cloud.gone.push('v1');
      await expect(tiles.nth(1)).toContainText(t('quick.none'), { timeout: 20_000 });
      await expect(tiles.first()).toContainText('₹65.00');
      await expect(tiles.nth(1)).toBeDisabled();
      await keys.press('Alt+2');
      await expect(page.getByTestId('notice')).toHaveText(t('quick.gone'));
      cloud.up = false;
      await app.close();
      page = await start(lang, cloud.address);
      keys = page.keyboard;
      await expect(page.getByTestId('tile').first()).toContainText('₹65.00');
      await expect(page.locator('#field')).toBeFocused();
      await keys.press('Alt+1');
      await keys.type('2\n');
      await expect(page.getByTestId('total')).toHaveText('₹130.00');
    } finally {
      await cloud.stop();
    }
  });
}

for (const lang of ['ta', 'en'] as const) {
  test(`what the turnover asks for: no taxed goods to a buyer with a GSTIN before the owner has answered or without an e-invoice, everybody else as usual, and six digits of the HSN code (${lang})`, async () => {
    test.slow();
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    const cloud = await standIn();
    try {
      cloud.put(1, { hsnCode: '09023020' });
      cloud.put(2, { hsnCode: '1006', taxClass: 'NIL' });
      cloud.turnover = null;
      const page = await start(lang, cloud.address);
      const keys = page.keyboard;
      await keys.press('F11');
      await expect(page.locator('#code')).toBeFocused();
      await keys.type('ABCD2345\n');
      await expect(page.getByTestId('account')).toContainText('Kannan Stores');
      await keys.press('Escape');
      const [notice, label, due, line] = [page.getByTestId('notice'), page.locator('label[for=field]'), page.getByTestId('due'), page.getByTestId('line')];
      const firm = async () => {
        await keys.press('F4');
        await expect(label).toHaveText(t('buyer.who'));
        await keys.type('33AAAFA1234A1ZL\n');
        // Known from the second time on, with name and address.
        const asks = async () => (await label.textContent())?.trim();
        await expect.poll(asks).not.toBe(t('buyer.who'));
        for (const [step, text] of [['buyer.name', 'Karur Traders'], ['buyer.address', '1, Market Road, Karur']] as const) {
          if ((await asks()) !== t(step)) continue;
          await keys.type(`${text}\n`);
          await expect.poll(asks).not.toBe(t(step));
        }
        await expect(label).toHaveText(t('buyer.goes'));
        await keys.press('Enter');
        await expect(page.getByTestId('buyer')).toContainText('GSTIN 33AAAFA1234A1ZL');
      };
      const scan = async (code: string) => {
        await expect(page.locator('#field')).toBeFocused();
        await keys.type(`${code}\n`);
        await expect(line).toHaveCount(1);
      };
      /** The counter knows it, and the screen, which looks every five seconds, as well. */
      const knows = async (what: 'E_INVOICE' | null) => {
        await expect.poll(() => page.evaluate(() => window.counter.state().then((s) => s.account?.toBusinesses)), { timeout: 20_000 }).toBe(what);
        await page.waitForTimeout(5_500);
      };

      // Not answered yet: said before any money is asked. The same goods to anybody else are no question.
      await scan('771');
      await firm();
      await keys.press('F10');
      await expect(notice).toHaveText(t('problem.TURNOVER'));
      await expect(due).toHaveCount(0);
      expect(await page.evaluate(() => window.counter.save([{ variantId: 'v1', qtyMilli: 1000 }], [{ mode: 'cash', amountPaise: 10_000 }], { name: 'Karur Traders', address: 'Karur', gstin: '33AAAFA1234A1ZL' }, null))).toEqual({ ok: false, problems: ['TURNOVER'] });
      await keys.press('Delete');
      await expect(line).toHaveCount(0);
      await scan('771');
      await pay(page);
      await expect(notice).toContainText('000001');

      // Below the line: a bill to the business, with four digits.
      cloud.turnover = { hsnDigits: 4, eInvoice: false };
      await knows(null);
      await scan('771');
      await firm();
      await pay(page);
      await expect(notice).toContainText('000002');
      const receipt = async () => JSON.stringify((await page.evaluate(() => window.counter.sheet(null, 'en')))?.rows);
      expect(await receipt()).toContain('"0902"');

      // Above it: no such bill, and no credit note for the one that was made; goods without tax need no e-invoice.
      cloud.turnover = { hsnDigits: 6, eInvoice: true };
      await knows('E_INVOICE');
      await scan('771');
      await firm();
      await keys.press('F10');
      await expect(notice).toHaveText(t('problem.E_INVOICE'));
      await expect(due).toHaveCount(0);
      expect(await pastTheEdge(page)).toEqual([]);
      // It can be read to its end on the smallest screen.
      expect(await notice.evaluate((el) => el.getBoundingClientRect().bottom - innerHeight)).toBeLessThanOrEqual(0);
      if (!process.env['CI']) await page.screenshot({ path: path.join(root, `dist/.playwright/pos-e-invoice-${lang}.png`) });
      await keys.press('Delete');
      await scan('772');
      await firm();
      await pay(page);
      await expect(notice).toContainText('000001');
      await scan('771');
      await pay(page);
      await expect(notice).toContainText('000003');
      expect(await receipt()).toContain('"090230"');
      const back = (number: string) => page.evaluate(async (n) => window.counter.giveBack({ billId: (await window.counter.findBills(n))[0].id, lines: [{ lineNo: 1, qtyMilli: 1_000 }], mode: 'cash', reason: 'Stale', restock: true, buyer: { name: 'Karur Traders', address: 'Karur' } }, null), number);
      expect(await back('IKANK1/27/000002')).toEqual({ ok: false, problem: 'E_INVOICE' });
      expect(await back('IKANK1/27/000001')).toMatchObject({ ok: true });
    } finally {
      await cloud.stop();
    }
  });
}

for (const lang of ['ta', 'en'] as const) {
  test(`kadan: a part of a bill on somebody's account, without a line too, over the limit only with a manager, paid back at the counter, and lowered by what comes back (${lang})`, async () => {
    test.slow();
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    const cloud = await standIn();
    const picture = (page: Page, name: string) => (process.env['CI'] ? Promise.resolve() : page.screenshot({ path: path.join(root, `dist/.playwright/pos-${name}-${lang}.png`) }).then(() => undefined));
    try {
      cloud.put(1);
      cloud.customers.set('s1', { id: 's1', name: 'Selvi Raman', nameTa: 'செல்வி', phone: '9876543210', address: null, gstin: null, limitPaise: 30_000, balancePaise: 20_000, changed: 1 });
      cloud.customers.set('m1', { id: 'm1', name: 'Mani', nameTa: null, phone: null, address: null, gstin: null, limitPaise: null, balancePaise: 0, changed: 1 });
      let page = await start(lang, cloud.address);
      let keys = page.keyboard;
      await keys.press('F11');
      await expect(page.locator('#code')).toBeFocused();
      await keys.type('ABCD2345\n');
      await expect(page.getByTestId('line-state')).toHaveText(t('shop.line.ok'));
      await keys.press('Escape');
      await expect(page.locator('#field')).toBeFocused();
      // Names, numbers and what is owed lie nowhere open.
      for (const file of readdirSync(path.join(dir, 'data')).filter((f) => f.startsWith('customers'))) expect(readFileSync(path.join(dir, 'data', file), 'utf8')).not.toMatch(/Selvi|98765|செல்வி/);

      // A hundred: forty in cash, the rest on the account of someone found with two letters.
      await keys.type('771\n');
      await expect(page.getByTestId('line')).toHaveCount(1);
      await keys.press('F6');
      await expect(page.getByTestId('due')).toBeVisible();
      await keys.type('40\n');
      await expect(page.getByTestId('due')).toHaveText('₹60.00');
      await keys.press('Shift+F8');
      let find = page.locator('#find-customer');
      let people = page.getByTestId('found-customer');
      await expect(find).toBeFocused();
      await expect(people).toHaveCount(2);
      await find.fill(lang === 'ta' ? 'செ' : 'se');
      await expect(people).toHaveCount(1);
      await expect(people).toContainText('₹200.00');
      await picture(page, 'accounts');
      expect(await pastTheEdge(page)).toEqual([]);
      await keys.press('Enter');
      await expect(page.getByTestId('on-account')).toContainText(lang === 'ta' ? 'செல்வி' : 'Selvi Raman');
      await expect(page.locator('#field')).toHaveValue('60.00');
      await picture(page, 'kadan');
      expect(await pastTheEdge(page)).toEqual([]);
      await keys.press('Enter');
      await expect(page.getByTestId('notice')).toContainText('000001');
      await expect(page.getByTestId('on-account')).toHaveCount(0);
      await expect.poll(() => cloud.customers.get('s1')?.balancePaise, { timeout: 20_000 }).toBe(26_000);
      if (lang === 'en') await expect.poll(() => readPrinter(readFileSync(paper()), 48).lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ')).toMatch(/Cash 40\.00 Credit \(kadan\) 60\.00 Customer: Selvi Raman Kadan owed in all 260\.00/);
      const owed = () => page.evaluate(() => window.counter.findCustomers('').then((all) => Object.fromEntries(all.map((c) => [c.name, c.balancePaise]))));

      // Without a line: over the limit, with nobody to ask, it is said once and taken when said again; and the counter still knows what is owed.
      cloud.up = false;
      await keys.type('771\n');
      await expect(page.getByTestId('line')).toHaveCount(1);
      await keys.press('Shift+F8');
      await expect(find).toBeFocused();
      await find.fill('9876');
      await expect(people).toHaveCount(1);
      await keys.press('Enter');
      await expect(page.locator('#field')).toHaveValue('100.00');
      expect(await page.evaluate(() => window.counter.save([{ variantId: 'v1', qtyMilli: 1000 }], [{ mode: 'kadan', amountPaise: 10_000 }], null, null, 's1'))).toEqual({ ok: false, problems: ['KADAN_LIMIT'] });
      expect(await page.evaluate(() => window.counter.save([{ variantId: 'v1', qtyMilli: 1000 }], [{ mode: 'kadan', amountPaise: 10_000 }], null, null))).toEqual({ ok: false, problems: ['CUSTOMER'] });
      await keys.press('Enter');
      await expect(page.getByTestId('notice')).toHaveText(t('kadan.over', { name: lang === 'ta' ? 'செல்வி' : 'Selvi Raman', owed: '₹360.00', limit: '₹300.00' }));
      await expect(page.getByTestId('due')).toHaveText('₹100.00');
      await keys.press('Enter');
      await expect(page.getByTestId('notice')).toContainText('000002');
      expect(await owed()).toMatchObject({ 'Selvi Raman': 36_000 });
      // Someone new, a payment, and a night without power: all of it is there the next day.
      await keys.press('Shift+F8');
      await expect(find).toBeFocused();
      await keys.type('Devi');
      await expect(people).toHaveCount(0);
      await keys.press('F2');
      await expect(page.locator('#new-name')).toHaveValue('Devi');
      await expect(page.locator('#new-phone')).toBeFocused();
      await keys.type('9876543210\n');
      await expect(page.getByTestId('told')).toHaveText(t('accounts.taken', { name: lang === 'ta' ? 'செல்வி' : 'Selvi Raman' }));
      await page.locator('#new-phone').fill('90000 00001');
      await keys.press('Enter');
      await expect(page.getByTestId('account-of')).toContainText('Devi');
      await keys.press('Escape');
      await expect(find).toBeFocused();
      await find.fill('Selvi');
      await expect(people).toHaveCount(1);
      await keys.press('Enter');
      await expect(page.getByTestId('owed')).toHaveText('₹360.00');
      await expect(page.locator('#paid-amount')).toBeFocused();
      await keys.press('Enter');
      await expect(page.getByTestId('told')).toHaveText(t('amount.wrong'));
      await page.locator('#paid-amount').fill('150');
      await picture(page, 'account');
      await keys.press('Enter');
      await expect(page.getByTestId('notice')).toContainText('RKANK1/');
      await expect(page.getByTestId('notice')).toContainText('₹210.00');
      app.process().kill('SIGKILL');
      await app.close().catch(() => undefined);
      page = await start(lang, cloud.address);
      keys = page.keyboard;
      [find, people] = [page.locator('#find-customer'), page.getByTestId('found-customer')];
      expect(await owed()).toEqual({ 'Selvi Raman': 21_000, Mani: 0, Devi: 0 });
      cloud.up = true;
      await expect.poll(() => [cloud.customers.get('s1')?.balancePaise, [...cloud.customers.values()].some((c) => c.name === 'Devi')], { timeout: 30_000 }).toEqual([21_000, true]);
      await page.waitForTimeout(2_000);
      expect(await owed()).toEqual({ 'Selvi Raman': 21_000, Mani: 0, Devi: 0 });
      // Someone pays at the office: the counter learns of it.
      cloud.owe('s1', -1_000);
      await expect.poll(owed, { timeout: 20_000 }).toMatchObject({ 'Selvi Raman': 20_000 });

      // With managers: a cashier alone does not go over the limit.
      cloud.people = [{ id: 'a', name: 'Anbu', role: 'cashier', pin: hashOf('4821') }, { id: 'b', name: 'Bala', role: 'manager', pin: hashOf('730915') }];
      await expect(page.locator('#pin')).toBeFocused({ timeout: 20_000 });
      await keys.type('4821\n');
      await expect(page.locator('#field')).toBeFocused();
      await keys.type('771\n771\n');
      await expect(page.getByTestId('line')).toContainText('₹200.00');
      await keys.press('Shift+F8');
      await expect(find).toBeFocused();
      await find.fill('Selvi');
      await expect(people).toHaveCount(1);
      await keys.press('Enter');
      await expect(page.locator('#field')).toHaveValue('200.00');
      await keys.press('Enter');
      await expect(page.locator('#pin')).toBeFocused();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('kadan.allow', { amount: '₹400.00' }));
      expect(await page.evaluate(() => window.counter.save([{ variantId: 'v1', qtyMilli: 2000 }], [{ mode: 'kadan', amountPaise: 20_000 }], null, null, 's1', true))).toEqual({ ok: false, problems: ['KADAN_LIMIT'] });
      await keys.type('730915\n');
      await expect(page.getByTestId('notice')).toContainText('000003');
      await expect.poll(() => cloud.customers.get('s1')?.balancePaise, { timeout: 20_000 }).toBe(40_000);
      expect([...cloud.bills.values()].at(-1)).toMatchObject({ by: 'Anbu', approvedBy: 'Bala', customer: 's1' });

      // One of the two comes back: off the account, not out of the drawer.
      await expect(page.locator('#field')).toBeFocused();
      await keys.press('Shift+F9');
      await expect(page.locator('#find-bill')).toBeFocused();
      await expect(page.getByTestId('found-bill').first()).toContainText('000003');
      await keys.press('Enter');
      await page.locator('.came').fill('1');
      await page.locator('#why').fill('Sour');
      await page.locator('#who').fill('Selvi');
      await page.locator('#who-address').fill('Karur');
      await expect(page.getByRole('radio', { name: t('kadan'), exact: true })).toBeChecked();
      await page.locator('#who-address').press('Enter');
      await expect(page.locator('#pin')).toBeFocused();
      await keys.type('730915\n');
      await expect(page.getByTestId('notice')).toContainText('₹100.00');
      await expect.poll(() => cloud.customers.get('s1')?.balancePaise, { timeout: 20_000 }).toBe(30_000);
      await expect.poll(owed, { timeout: 20_000 }).toMatchObject({ 'Selvi Raman': 30_000 });
      expect(await pastTheEdge(page)).toEqual([]);
    } finally {
      await cloud.stop();
    }
  });
}

const api = process.env['WSO_API'];
/** What writes the items and reads the stock (ADR-058, ADR-059); behind the gateway both stand under one address. */
const engine = process.env['WSO_ENGINE'];
test('the same with the real cloud: a shop is made, its counter joins, and a changed price arrives', async () => {
  test.skip(!api || !engine, 'no API and engine here');
  const call = async (method: string, url: string, body?: object, token?: string) => {
    const answer = await fetch(`${/^\/(inventory\/movements|catalogue\/products)/.test(url) ? engine : api}/api/v1${url}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const json = (await answer.json()) as Record<string, never>;
    expect(answer.ok, `${method} ${url}: ${JSON.stringify(json)}`).toBe(true);
    return json;
  };
  const asked = await call('POST', '/auth/otp/request', { phone: `7${String(Date.now()).slice(-9)}` });
  const { token } = await call('POST', '/auth/otp/verify', { challengeId: asked['challengeId'], code: asked['devCode'] });
  await call('POST', '/organisations', { legalName: 'Selvi Stores', tradeName: 'Selvi Stores', gstScheme: 'unregistered', ownerName: 'Selvi' }, token);
  const { branches: [branch] } = (await call('GET', '/branches', undefined, token)) as unknown as { branches: Array<{ id: string; invoicePrefix: string }> };
  await call('PATCH', `/branches/${branch.id}`, { address: { line1: '1, Market Road', city: 'Theni', pincode: '625531' } }, token);
  const soap = await call('POST', '/catalogue/products', { name: 'Soap', selling_price: 35.5, tax_class: 'GST5', barcode: '8901030895494' }, token);
  const { registrationCode } = await call('POST', '/terminals', { branchId: branch.id, code: 'K1', name: 'Front' }, token);

  const page = await start('en', api as string);
  await page.keyboard.press('F11');
  await expect(page.locator('#code')).toBeFocused();
  await page.keyboard.type(`${registrationCode}\n`);
  await expect(page.getByTestId('account')).toContainText('Selvi Stores');
  await expect(page.getByTestId('items')).toHaveText('1');
  await expect(page.getByTestId('line-state')).toHaveText('In order');
  await expect(page.getByTestId('shop-gaps')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#field')).toBeFocused();
  await page.keyboard.type('8901030895494\n');
  await expect(page.getByTestId('line')).toContainText('₹35.50');
  await pay(page);
  // Without registration: a cash memo in the shop's own series.
  await expect(page.getByTestId('notice')).toContainText(`S${branch.invoicePrefix}K1/`);
  // The bill is in the cloud and one soap has left the stock.
  await expect(page.getByTestId('waiting')).toContainText('0', { timeout: 20_000 });
  const { variant } = soap as unknown as { variant: { id: string } };
  const ledger = (await call('GET', `/inventory/movements?variantId=${variant.id}&branchId=${branch.id}`, undefined, token)) as unknown as Array<{ reason: string; qtyDelta: number }>;
  expect(ledger.map((m) => [m.reason, m.qtyDelta])).toEqual([['sale', -1]]);
  // With a PIN in the cloud the counter asks for it, and the owner sees who made the next bill.
  const [owner] = (await call('GET', '/users', undefined, token)) as unknown as Array<{ membershipId: string }>;
  await call('POST', `/users/${owner.membershipId}/pin`, { pin: '730915' }, token);
  await expect(page.locator('#pin')).toBeFocused({ timeout: 20_000 });
  await page.keyboard.type('730915\n');
  await expect(page.getByTestId('who')).toContainText('Selvi');
  await page.keyboard.type('8901030895494\n');
  await expect(page.getByTestId('line')).toHaveCount(1);
  await pay(page);
  await expect(page.getByTestId('waiting')).toContainText('0', { timeout: 20_000 });
  await expect.poll(async () => ((await call('GET', `/sales/bills?branchId=${branch.id}`, undefined, token)) as unknown as { bills: Array<{ by: string | null }> }).bills.map((b) => b.by), { timeout: 20_000 }).toEqual(['Selvi', null]);
  // The owner's kadan book and the counter are one: a customer from there, a bill on their account here, a payment here, all of it there.
  const customerId = crypto.randomUUID();
  await call('POST', '/customers', { id: customerId, name: 'Meena', phone: '9000000002', openingBalance: 100, limit: 120 }, token);
  await expect.poll(() => page.evaluate(() => window.counter.findCustomers('me').then((all) => all.map((c) => [c.name, c.balancePaise, c.limitPaise]))), { timeout: 20_000 }).toEqual([['Meena', 10_000, 12_000]]);
  await expect(page.locator('#field')).toBeFocused();
  await page.keyboard.type('8901030895494\n');
  await expect(page.getByTestId('line')).toHaveCount(1);
  await page.keyboard.press('Shift+F8');
  await expect(page.locator('#find-customer')).toBeFocused();
  await expect(page.getByTestId('found-customer')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page.locator('#field')).toHaveValue('36.00');
  await page.keyboard.press('Enter');
  await expect(page.locator('#pin')).toBeFocused();
  await page.keyboard.type('730915\n');
  await expect(page.getByTestId('notice')).toContainText('000003');
  expect(await page.evaluate((id) => window.counter.receive({ customerId: id, amountPaise: 5_050, mode: 'cash' }), customerId)).toMatchObject({ ok: true, owedPaise: 8_550 });
  await expect(page.getByTestId('waiting')).toContainText('0', { timeout: 20_000 });
  const book = async () => ((await call('GET', `/customers/${customerId}/statement`, undefined, token)) as unknown as { entries: Array<{ type: string; amount: number; balance: number; by: string; approvedBy: string | null }> }).entries.map((e) => [e.type, e.amount, e.balance, e.by, e.approvedBy]);
  await expect.poll(book, { timeout: 20_000 }).toEqual([['opening', 100, 100, 'Selvi', null], ['sale', 36, 136, 'Selvi', 'Selvi'], ['receipt', -50.5, 85.5, 'Selvi', null]]);
  await page.waitForTimeout(2_000);
  expect(await page.evaluate(() => window.counter.findCustomers('me').then((all) => all[0].balancePaise))).toBe(8_550);
  await call('PATCH', `/catalogue/products/${soap['id']}`, { selling_price: 37 }, token);
  await expect.poll(async () => (await page.evaluate(() => window.counter.scan('8901030895494')))?.pricePaise, { intervals: [4_000], timeout: 30_000 }).toBe(3_700);
});
