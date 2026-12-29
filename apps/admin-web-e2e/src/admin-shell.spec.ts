import { expect, test, type Page } from '@playwright/test';
import { LANGS, adminDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import path from 'node:path';

/** The bilingual sample catalogue served by the admin and used by the import scenario (specs compile as CommonJS, hence __dirname). */
const samplePath = path.resolve(__dirname, '../../admin-web/public/samples/catalogue-sample.csv');

/**
 * The owner's first day in the admin, once per language: the browser's locale
 * picks the language, the owner signs in by OTP, sets up the shop, registers a
 * billing counter, meets the plan limit, deactivates, signs out. Runs against
 * the real API and database (see playwright.config.mts) with a fresh phone
 * number per language and run, so repeated runs never collide.
 */
const shop = { ta: 'முருகன் மளிகை', en: 'Murugan Stores' } as const;
const owner = { ta: 'கவிதா', en: 'Kavitha' } as const;
const stamp = Date.now();

for (const lang of LANGS) {
  const other: Lang = lang === 'ta' ? 'en' : 'ta';
  const locale = lang === 'ta' ? 'ta-IN' : 'en-IN';
  const t = (key: string, params?: Record<string, string | number>) => translate(adminDictionaries, lang, key, params);
  const tOther = (key: string) => translate(adminDictionaries, other, key);
  const shopName = (l: Lang) => (l === 'ta' ? shop.ta : shop.en);
  const phone = `9${String(stamp + (lang === 'ta' ? 0 : 1)).slice(-9)}`;
  const cashierPhone = `8${String(stamp + (lang === 'ta' ? 0 : 1)).slice(-9)}`;
  const cashierName = lang === 'ta' ? 'செல்வி' : 'Selvi';

  async function signIn(page: Page, number: string = phone): Promise<void> {
    await page.goto('/sign-in');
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

  test.describe(`admin in ${lang} (browser locale ${locale})`, () => {
    test.describe.configure({ mode: 'serial' });
    test.use({ locale });

    test('a new owner signs in, sets up the shop and registers a counter', async ({ page }) => {
      await page.goto('/');
      await expect(page).toHaveURL(/\/sign-in$/);
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('signIn.title'));
      await page.screenshot({ path: test.info().outputPath(`01-sign-in-${lang}.png`) });

      // Sign in: no shop yet, so setup comes first.
      await signIn(page);
      await expect(page).toHaveURL(/\/setup$/);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('setup.title'));
      await page.getByLabel(t('setup.ownerName'), { exact: true }).fill(owner[lang]);
      await page.getByLabel(t('setup.tradeNameTa'), { exact: true }).fill(shop.ta);
      await page.getByLabel(t('setup.tradeName'), { exact: true }).fill(shop.en);
      await page.getByLabel(t('setup.legalName'), { exact: true }).fill(shop.en);
      await page.screenshot({ path: test.info().outputPath(`02-setup-${lang}.png`), fullPage: true });
      await page.getByRole('button', { name: t('setup.create'), exact: true }).click();

      // Dashboard in the same language, the shop selected automatically.
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('dashboard.title'));
      await expect(page.locator('.shell__orgname')).toHaveText(shopName(lang));
      await expect(page.getByText(t('dashboard.welcome', { name: owner[lang] }))).toBeVisible();
      await page.screenshot({ path: test.info().outputPath(`03-dashboard-${lang}.png`), fullPage: true });

      // The toggle switches every string, the document language and the shop name; and back.
      await page.getByRole('button', { name: t('common.language'), exact: true }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(tOther('dashboard.title'));
      await expect(page.locator('html')).toHaveAttribute('lang', other);
      await expect(page.locator('.shell__orgname')).toHaveText(shopName(other));
      await page.getByRole('button', { name: tOther('common.language'), exact: true }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('dashboard.title'));

      // Billing counters: create one and get a one-time registration code.
      await page.getByRole('link', { name: t('nav.terminals'), exact: true }).click();
      await expect(page).toHaveURL(/\/terminals$/);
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

      // Trial plan: a second counter on the same branch is refused with the plan message.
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

      // Phone width: nothing overflows horizontally (the failure names the widest elements).
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.locator('.shell__nav')).toBeVisible();
      const overflow = await page.evaluate(() => {
        const limit = document.documentElement.clientWidth;
        const culprits = Array.from(document.querySelectorAll<HTMLElement>('body *'))
          .filter((el) => el.getBoundingClientRect().right > limit + 1)
          .slice(0, 8)
          .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}→${Math.round(el.getBoundingClientRect().right)}px`);
        return { pixels: document.documentElement.scrollWidth - limit, culprits };
      });
      expect(overflow.pixels, `overflowing: ${overflow.culprits.join(', ')}`).toBeLessThanOrEqual(0);
      await page.screenshot({ path: test.info().outputPath(`06-terminals-mobile-${lang}.png`), fullPage: true });
      await page.setViewportSize({ width: 1280, height: 800 });

      // Sign out closes the session; protected pages go back to sign-in.
      await page.getByRole('button', { name: t('common.signOut'), exact: true }).click();
      await expect(page).toHaveURL(/\/sign-in$/);
      await page.goto('/terminals');
      await expect(page).toHaveURL(/\/sign-in$/);
    });

    test('an existing owner lands on the dashboard; the language choice is kept on the account', async ({ page }) => {
      await signIn(page);
      await expect(page).toHaveURL(/\/$/);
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
    });

    test('the owner adds a cashier with a counter PIN; the cashier sees only their part', async ({ page }) => {
      await signIn(page);
      await page.getByRole('link', { name: t('nav.users'), exact: true }).click();
      await expect(page).toHaveURL(/\/users$/);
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

      // The cashier signs in: dashboard, no People, and /users sends them home.
      await page.getByRole('button', { name: t('common.signOut'), exact: true }).click();
      await signIn(page, cashierPhone);
      await expect(page).toHaveURL(/\/$/);
      await expect(page.locator('.shell__orgname')).toHaveText(shopName(lang));
      await expect(page.getByRole('link', { name: t('nav.users'), exact: true })).toHaveCount(0);
      await page.goto('/users');
      await expect(page).toHaveURL(/\/$/);
      await page.getByRole('button', { name: t('common.signOut'), exact: true }).click();
    });

    test('the owner adds a product in both languages and imports the sample file', async ({ page }) => {
      await signIn(page);
      await page.getByRole('link', { name: t('nav.products'), exact: true }).click();
      await expect(page).toHaveURL(/\/products$/);
      await expect(page.getByText(t('products.empty'), { exact: true })).toBeVisible();

      await page.getByRole('button', { name: t('products.add'), exact: true }).click();
      await page.getByLabel(t('products.name'), { exact: true }).fill('Ponni Rice');
      await page.getByLabel(t('products.nameTa'), { exact: true }).fill('பொன்னி அரிசி');
      await page.getByLabel(t('products.unit'), { exact: true }).selectOption('KG');
      await page.getByLabel(t('products.taxClass'), { exact: true }).selectOption('GST5');
      await page.getByLabel(t('products.price'), { exact: true }).fill('62.50');
      await page.getByLabel(t('products.mrp'), { exact: true }).fill('65');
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
      await expect(page).toHaveURL(/\/products\/import$/);
      await page.getByLabel(t('import.choose'), { exact: true }).setInputFiles(samplePath);
      await expect(page.getByText(t('import.rows', { count: 8 }), { exact: true })).toBeVisible();
      await page.getByRole('button', { name: t('import.check'), exact: true }).click();
      await expect(page.getByText(t('import.ok', { count: 8 }), { exact: true })).toBeVisible();
      await page.getByRole('button', { name: t('import.run'), exact: true }).click();
      await expect(page.getByText(t('import.done', { created: 8, updated: 0 }), { exact: true })).toBeVisible();
      await page.screenshot({ path: test.info().outputPath(`09-import-${lang}.png`), fullPage: true });

      // Imported items are searchable in Tamil too (the page's own back link, not the nav entry of the same name).
      await page.getByRole('main').getByRole('link', { name: t('products.title'), exact: true }).click();
      await page.getByLabel(t('products.search'), { exact: true }).fill('பருப்பு');
      await expect(page.getByRole('row').filter({ hasText: 'Toor Dal' })).toHaveCount(1);
    });

    test('sign-in works with the keyboard alone and shows a visible focus ring', async ({ page }) => {
      await page.goto('/sign-in');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('signIn.title')); // rendered before the first key
      await page.keyboard.press('Tab'); // language toggle
      await expect(page.getByRole('button', { name: t('common.language'), exact: true })).toBeFocused();
      await page.keyboard.press('Tab'); // phone
      await expect(page.getByLabel(t('signIn.phone'), { exact: true })).toBeFocused();
      await expect
        .poll(() => page.evaluate(() => getComputedStyle(document.activeElement as Element).outlineStyle))
        .toBe('solid');
      await page.keyboard.type(phone);
      await page.keyboard.press('Tab'); // send code
      await expect(page.getByRole('button', { name: t('signIn.sendCode'), exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByLabel(t('signIn.code'), { exact: true })).toBeVisible();
    });
  });
}
