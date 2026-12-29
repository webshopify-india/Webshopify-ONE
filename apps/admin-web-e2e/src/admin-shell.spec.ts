import { expect, test, type Page } from '@playwright/test';

/**
 * The owner's first day in the admin: sign in by OTP, set up the shop in
 * Tamil, register a billing counter, see the plan limit, deactivate, sign out.
 * Runs against the real API and database (see playwright.config.mts), with a
 * fresh phone number per run so repeated runs never collide.
 */
test.describe.configure({ mode: 'serial' });

const phone = `9${String(Date.now()).slice(-9)}`;
const shopTa = 'முருகன் மளிகை';
const shopEn = 'Murugan Stores';

async function requestCode(page: Page): Promise<void> {
  await page.getByLabel(/மொபைல் எண்|Mobile number/).fill(phone);
  await page.getByRole('button', { name: /குறியீடு அனுப்பு|Send code/ }).click();
}

async function signIn(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await requestCode(page);
  // Development sender: the API returns the code and the page shows it.
  const banner = page.locator('.ws-banner--info');
  await expect(banner).toBeVisible();
  const code = /\d{6}/.exec((await banner.textContent()) ?? '')?.[0];
  expect(code).toBeTruthy();
  await page.getByLabel(/ஆறு இலக்க குறியீடு|Six-digit code/).fill(code as string);
  await page.getByRole('button', { name: /சரிபார்த்து உள்நுழை|Verify and sign in/ }).click();
}

test('a new owner signs in, sets up the shop in Tamil and registers a counter', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ta');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('உள்நுழைக');
  await page.screenshot({ path: test.info().outputPath('01-sign-in-ta.png') });

  // Sign in: no shop yet, so setup comes first.
  await signIn(page);
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('உங்கள் கடையை அமைக்கவும்');

  await page.getByLabel('உங்கள் பெயர்').fill('கவிதா');
  await page.getByLabel('கடைப் பெயர் (தமிழில்)').fill(shopTa);
  await page.getByLabel('கடைப் பெயர் (ஆங்கிலத்தில்)').fill(shopEn);
  await page.getByLabel(/சட்டப்படியான பெயர்/).fill(shopEn);
  await page.screenshot({ path: test.info().outputPath('02-setup-ta.png'), fullPage: true });
  await page.getByRole('button', { name: 'கடையை உருவாக்கு' }).click();

  // Dashboard in Tamil, the shop selected automatically.
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('முகப்பு');
  await expect(page.locator('.shell__orgname')).toHaveText(shopTa);
  await expect(page.getByText('வணக்கம், கவிதா')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('03-dashboard-ta.png'), fullPage: true });

  // Language toggle switches every string and the document language.
  await page.getByRole('button', { name: 'மொழி' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dashboard');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('.shell__orgname')).toHaveText(shopEn); // the shop name follows the UI language
  await page.screenshot({ path: test.info().outputPath('04-dashboard-en.png'), fullPage: true });
  await page.getByRole('button', { name: 'Language' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('முகப்பு');

  // Billing counters: create one and get a one-time registration code.
  await page.getByRole('link', { name: 'பில்லிங் கவுண்டர்கள்' }).click();
  await expect(page).toHaveURL(/\/terminals$/);
  await expect(page.getByText('இன்னும் கவுண்டர்கள் இல்லை.')).toBeVisible();

  await page.getByRole('button', { name: 'கவுண்டர் சேர்' }).click();
  await page.getByLabel('பெயர்', { exact: true }).fill('கவுண்டர் 1');
  await page.getByLabel('குறியீடு', { exact: true }).fill('t1');
  await page.getByRole('button', { name: 'உருவாக்கு', exact: true }).click();

  const codeCard = page.locator('.code-card__code');
  await expect(codeCard).toBeVisible();
  const registrationCode = ((await codeCard.textContent()) ?? '').trim();
  expect(registrationCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  const row1 = page.getByRole('row', { name: /கவுண்டர் 1/ });
  await expect(row1).toContainText('T1');
  await expect(row1).toContainText('பதிவு நிலுவை');
  await page.screenshot({ path: test.info().outputPath('05-terminal-code-ta.png'), fullPage: true });

  // The shop PC redeems the code (what the POS installer does) and the row turns active.
  const registered = await page.request.post('/api/v1/terminals/register', {
    data: { code: registrationCode, devicePublicKey: 'e2e-device-public-key', appVersion: 'e2e' },
  });
  expect(registered.status()).toBe(200);
  const { deviceToken } = (await registered.json()) as { deviceToken: string };
  expect(deviceToken).toBeTruthy();
  await page.reload();
  await expect(page.getByRole('row', { name: /கவுண்டர் 1/ })).toContainText('செயலில்');

  // Trial plan: a second counter on the same branch is refused with the plan message.
  await page.getByRole('button', { name: 'கவுண்டர் சேர்' }).click();
  await page.getByLabel('பெயர்', { exact: true }).fill('கவுண்டர் 2');
  await page.getByLabel('குறியீடு', { exact: true }).fill('T2');
  await page.getByRole('button', { name: 'உருவாக்கு', exact: true }).click();
  await expect(page.locator('.ws-banner--error')).toContainText('ஒரு கிளைக்கு ஒரு கவுண்டர்');
  await page.getByRole('button', { name: 'ரத்து' }).click();

  // Deactivate the first counter: its device token stops working at once.
  await page.getByRole('row', { name: /கவுண்டர் 1/ }).getByRole('button', { name: 'முடக்கு' }).click();
  await page.getByLabel('காரணம்').fill('PC replaced');
  await page.getByRole('row', { name: /கவுண்டர் 1/ }).getByRole('button', { name: 'முடக்கு' }).click();
  await expect(page.getByRole('row', { name: /கவுண்டர் 1/ })).toContainText('முடக்கப்பட்டது');
  const revoked = await page.request.get('/api/v1/organisations/current', { headers: { authorization: `Device ${deviceToken}` } });
  expect(revoked.status()).toBe(401);

  // The slot is free again.
  await page.getByRole('button', { name: 'கவுண்டர் சேர்' }).click();
  await page.getByLabel('பெயர்', { exact: true }).fill('கவுண்டர் 2');
  await page.getByLabel('குறியீடு', { exact: true }).fill('T2');
  await page.getByRole('button', { name: 'உருவாக்கு', exact: true }).click();
  await expect(page.locator('.code-card__label')).toContainText('கவுண்டர் 2');
  await expect(page.getByRole('row', { name: /கவுண்டர் 2/ })).toContainText('பதிவு நிலுவை');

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
  await page.screenshot({ path: test.info().outputPath('06-terminals-mobile-ta.png'), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 800 });

  // Sign out closes the session; protected pages go back to sign-in.
  await page.getByRole('button', { name: 'வெளியேறு' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto('/terminals');
  await expect(page).toHaveURL(/\/sign-in$/);
});

test('an existing owner lands on the dashboard with the shop selected', async ({ page }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('முகப்பு');
  await expect(page.locator('.shell__orgname')).toHaveText(shopTa);
  await expect(page.getByRole('combobox', { name: /கடை|Shop/ })).toHaveCount(0); // one shop: no switcher
});

test('sign-in works with the keyboard alone and shows a visible focus ring', async ({ page }) => {
  await page.goto('/sign-in');
  await page.keyboard.press('Tab'); // language toggle
  await expect(page.getByRole('button', { name: 'மொழி' })).toBeFocused();
  await page.keyboard.press('Tab'); // phone
  const phoneInput = page.getByLabel('மொபைல் எண்');
  await expect(phoneInput).toBeFocused();
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.activeElement as Element).outlineStyle))
    .toBe('solid');
  await page.keyboard.type(phone);
  await page.keyboard.press('Tab'); // send code
  await expect(page.getByRole('button', { name: 'குறியீடு அனுப்பு' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('ஆறு இலக்க குறியீடு')).toBeVisible();
});
