import { posDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type {} from '../counter/contract';
import { standIn } from './stand-in';

/**
 * Items found by voice (ADR-047). The recogniser's files are not in the repository (`node tools/voice/fetch.mjs`), and
 * neither is a voice: `WSO_VOICE_WAV` names a recording of the word அரிசி, 16-bit WAV. Without them only its absence is tried.
 */
const root = path.resolve(__dirname, '../../..');
const files = path.join(root, 'tmp/voice');
const spoken = process.env['WSO_VOICE_WAV'] ?? '';
let dir: string;
let app: ElectronApplication;

test.beforeEach(() => {
  mkdirSync(path.join(root, 'tmp'), { recursive: true });
  dir = mkdtempSync(path.join(root, 'tmp/pos-voice-'));
});
test.afterEach(async () => {
  await app?.close().catch(() => undefined);
  rmSync(dir, { recursive: true, force: true });
});

async function start(lang: Lang, cloud: string, wav: string, ...more: string[]): Promise<Page> {
  app = await _electron.launch({ args: [path.join(root, 'dist/apps/pos-desktop/electron/main.cjs'), `--data=${path.join(dir, 'data')}`, '--demo=20', '--no-sandbox', `--cloud=${cloud}`, '--every=300', '--use-fake-device-for-media-stream', ...(wav ? [`--use-file-for-fake-audio-capture=${wav}`] : []), ...more, `--lang=${lang}-IN`], cwd: root });
  const page = await app.firstWindow();
  await expect(page.locator('#field')).toBeFocused();
  if ((await page.evaluate(() => document.documentElement.lang)) !== lang) await page.getByRole('button', { name: lang === 'ta' ? 'தமிழ்' : 'English', exact: true }).click();
  return page;
}
const microphone = (page: Page, video = false) => page.evaluate((v) => navigator.mediaDevices.getUserMedia({ audio: true, video: v }).then(() => 'open', (e: Error) => e.name), video);

test('without the files there is no voice: no button, no microphone, and other files are not run', async () => {
  const cloud = await standIn();
  try {
    let page = await start('en', cloud.address, '');
    expect((await page.evaluate(() => window.counter.state())).voice).toBe(false);
    await expect(page.getByTestId('voice')).toHaveCount(0);
    expect(await microphone(page)).toBe('NotAllowedError');
    expect(await page.evaluate(() => window.counter.hear(new Float32Array(16_000)))).toBeNull();
    await page.keyboard.press('Insert');
    await expect(page.locator('#field')).toBeFocused();
    await app.close();
    // Files by the right names and with something else in them.
    const other = path.join(dir, 'voice');
    mkdirSync(other);
    for (const f of ['tinyasr.wasm', 'ta.tzf.gz', 'vad.onnx.gz']) writeFileSync(path.join(other, f), 'something else');
    page = await start('en', cloud.address, '', `--voice=${other}`);
    await page.waitForTimeout(1_500);
    expect((await page.evaluate(() => window.counter.state())).voice).toBe(false);
    expect(await microphone(page)).toBe('NotAllowedError');
  } finally {
    await cloud.stop();
  }
});

test('a model that is not the one that was tried is not run, though it would work', async () => {
  test.skip(!existsSync(path.join(files, 'ta.tzf.gz')), 'needs tools/voice/fetch.mjs');
  // The right one runs, and hears nothing in silence.
  let page = await start('en', 'http://127.0.0.1:9', '', `--voice=${files}`);
  await expect(page.getByTestId('voice')).toBeVisible({ timeout: 15_000 });
  expect(await page.evaluate(() => window.counter.hear(new Float32Array(16_000)))).toEqual({ said: '', items: [] });
  await app.close();
  const other = path.join(dir, 'voice');
  cpSync(files, other, { recursive: true });
  const model = readFileSync(path.join(other, 'ta.tzf.gz'));
  // The hour in the head of the packed file: another file, with the same model in it.
  model[4] ^= 1;
  writeFileSync(path.join(other, 'ta.tzf.gz'), model);
  page = await start('en', 'http://127.0.0.1:9', '', `--voice=${other}`);
  await page.waitForTimeout(4_000);
  expect((await page.evaluate(() => window.counter.state())).voice).toBe(false);
});

for (const lang of ['ta', 'en'] as const) {
  test(`a spoken name lists items and puts none on the bill (${lang})`, async () => {
    test.skip(!existsSync(path.join(files, 'ta.tzf.gz')) || !existsSync(spoken), 'needs tools/voice/fetch.mjs and WSO_VOICE_WAV');
    test.slow();
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    const cloud = await standIn();
    try {
      cloud.put(1, { name: 'Ponni Rice 5 kg', nameTa: 'பொன்னி அரிசி 5 கிலோ' });
      cloud.put(2, { name: 'Rice', nameTa: 'அரிசி' });
      cloud.put(3, { name: 'Salt', nameTa: 'உப்பு' });
      const page = await start(lang, cloud.address, spoken, `--voice=${files}`);
      const button = page.getByTestId('voice');
      await expect(button).toContainText(t('voice.say'), { timeout: 15_000 });
      await page.evaluate(() => window.counter.join('ABCD2345'));
      await expect.poll(() => page.evaluate(async () => (await window.counter.state()).account?.items)).toBe(3);
      expect(await microphone(page, true)).toBe('NotAllowedError');

      const told = page.getByRole('status').or(page.locator('.ws-banner')).filter({ hasText: /\S/ });
      const found = page.locator('#found li');
      const say = async (ms: number) => {
        await page.keyboard.down('Insert');
        await expect(button).toContainText(t('voice.listens'));
        await page.waitForTimeout(ms);
        await page.keyboard.up('Insert');
      };
      await say(2_600);
      await expect(found).toHaveCount(2);
      await expect(told.filter({ hasText: t('voice.said', { said: 'அரிசி' }) })).toBeVisible();
      await expect(found.first()).toContainText('அரிசி');
      await expect(page.getByTestId('line')).toHaveCount(0);
      if (!process.env['CI']) await page.screenshot({ path: path.join(root, `dist/.playwright/pos-voice-${lang}.png`) });
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('line')).toHaveCount(1);
      await expect(page.getByTestId('line')).toContainText(lang === 'ta' ? 'பொன்னி அரிசி' : 'Ponni Rice');
      await expect(found).toHaveCount(0);
      // An Enter with nothing there adds nothing.
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('line')).toHaveCount(1);

      // The key only touched.
      await page.keyboard.press('Insert');
      await expect(page.locator('.ws-banner').filter({ hasText: t('voice.hold') })).toBeVisible();
      // A scan while it is looking goes first, and no list comes over it.
      await say(2_600);
      await page.keyboard.type('773\n');
      await expect(page.getByTestId('line')).toHaveCount(2);
      await expect(button).toContainText(t('voice.say'));
      await expect(found).toHaveCount(0);
      // Not on other pages, nor while money is being taken.
      await page.keyboard.press('F10');
      await expect(page.getByTestId('due')).toBeVisible();
      await expect(button).toHaveCount(0);
      await page.keyboard.press('Insert');
      await expect(page.getByTestId('due')).toBeVisible();
      await page.keyboard.press('Escape');

      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 700));
      await page.waitForFunction(() => innerWidth <= 1024);
      expect(await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('body *')).filter((el) => el.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);
    } finally {
      await cloud.stop();
    }
  });
}
