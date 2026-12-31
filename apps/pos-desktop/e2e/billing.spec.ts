import { posDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createServer, type AddressInfo } from 'node:net';
import path from 'node:path';
import type {} from '../counter/contract';
import { product } from '@webshopify-one/pos/testing';
import { readPrinter } from '@webshopify-one/pos/testing/printer';

const root = path.resolve(__dirname, '../../..');
let dir: string;
let app: ElectronApplication;

async function start(lang: Lang, ...more: string[]): Promise<Page> {
  // Chromium's own sandbox needs rights a test machine may not give; the window stays shut in all the same (contextIsolation, no Node).
  app = await _electron.launch({ args: [path.join(root, 'dist/apps/pos-desktop/electron/main.cjs'), `--data=${dir}`, '--demo=1000', '--no-sandbox', ...more, `--lang=${lang === 'ta' ? 'ta-IN' : 'en-IN'}`], cwd: root });
  const page = await app.firstWindow();
  await expect(page.getByTestId('test-build')).toBeVisible();
  if ((await page.evaluate(() => document.documentElement.lang)) !== lang) await page.getByRole('button', { name: lang === 'ta' ? 'தமிழ்' : 'English', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  return page;
}

/** What reaches past the right edge, as the window is and at the least width it can be given. */
async function pastTheEdge(page: Page): Promise<string[]> {
  const out = () => page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('body *')).filter((el) => el.getBoundingClientRect().right > innerWidth + 1).map((el) => `${innerWidth}: ${el.tagName}.${el.className}`));
  const size = (width: number) => app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 700), width);
  const [before, now] = [await page.evaluate(() => innerWidth), await out()];
  await size(1024);
  await page.waitForFunction(() => innerWidth <= 1024);
  const narrow = await out();
  await size(before);
  await page.waitForFunction((w) => innerWidth === w, before);
  return [...now, ...narrow];
}

/** Pictures for Docs/Design/screens/pos. They check nothing, and CI's machine cannot always draw one. */
const capture = async (page: Page, name: string) => {
  if (!process.env['CI']) await page.screenshot({ path: path.join(root, `dist/.playwright/pos-${name}.png`) });
};

test.beforeEach(() => {
  mkdirSync(path.join(root, 'tmp'), { recursive: true });
  dir = mkdtempSync(path.join(root, 'tmp/pos-app-'));
});
test.afterEach(async () => {
  await app?.close().catch(() => undefined);
  rmSync(dir, { recursive: true, force: true });
});

const code = (i: number) => product(i).barcodes[0];
const rupees = (paise: number) => `₹${new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2 }).format(paise / 100)}`;

for (const lang of ['ta', 'en'] as const) {
  const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);

  test(`a bill from the first scan to the change, without the mouse (${lang})`, async () => {
    const page = await start(lang);
    const keys = page.keyboard;
    const lines = page.getByTestId('line');
    const notice = page.getByTestId('notice');
    const field = page.locator('#field');
    const send = async (text: string) => {
      await keys.type(text);
      await keys.press('Enter');
    };
    await expect(field).toBeFocused();
    // The list reaches down to the keys, with a message above it or without.
    const [gapToKeys, gapBelow] = await page.evaluate(() => {
      const [list, keys] = ['.lines', '.keys'].map((s) => (document.querySelector(s) as HTMLElement).getBoundingClientRect());
      return [keys.top - list.bottom, innerHeight - keys.bottom];
    });
    expect(gapToKeys).toBeLessThan(20);
    expect(gapBelow).toBeLessThan(24);

    // Soap by barcode, twice: one line of two. Item 13 costs 500 + 13 × 7919 mod 90,000 = 13,447 paise.
    await send(code(13));
    await expect(lines).toHaveCount(1);
    await send(code(13));
    await expect(lines.first()).toContainText(rupees(2 * 13_447));
    // Rice by the beginning of its name in the shop's language; it is sold by weight, so the weight is asked.
    await keys.type(lang === 'ta' ? 'அரி' : 'ric');
    await expect(page.getByRole('option').first()).toBeVisible();
    await keys.press('ArrowDown');
    await expect(page.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true');
    const chosen = (await page.getByRole('option', { selected: true }).locator('strong').textContent()) ?? '';
    await capture(page, `search-${lang}`);
    await keys.press('Enter');
    await expect(page.locator('label[for=field]')).toContainText(chosen);
    await send('abc');
    await expect(notice).toHaveText(t('qty.wrong', { unit: t('unit.KG') }));
    await field.fill('');
    await send('1.25');
    await expect(lines).toHaveCount(2);
    await expect(lines.nth(1)).toContainText(chosen);
    await expect(lines.nth(1)).toContainText('1.25');
    // Something that is not there is said, and the bill stays.
    await send('999');
    await expect(page.getByTestId('missed')).toContainText(t('notFound', { text: '999' }));
    await expect(lines).toHaveCount(2);
    // Up to the soap: three of it; then the rice is taken away again.
    await keys.press('ArrowUp');
    await keys.press('F2');
    await send('2.5');
    await expect(notice).toHaveText(t('qty.wrong', { unit: t('unit.PCS') }));
    await field.fill('');
    await send('3');
    await expect(lines.first()).toContainText(rupees(3 * 13_447));
    await capture(page, `bill-${lang}`);
    expect(await pastTheEdge(page)).toEqual([]);
    await keys.press('ArrowDown');
    await keys.press('Delete');
    await expect(lines).toHaveCount(1);
    // 403.41 is rounded to 403.
    await expect(page.getByTestId('total')).toHaveText('₹403.00');

    // Part by UPI, the rest in cash with a five-hundred note.
    await keys.press('F7');
    await field.fill('');
    await send('500');
    await expect(notice).toHaveText(t('amount.much'));
    await field.fill('');
    await send('103');
    await expect(page.getByTestId('due')).toHaveText('₹300.00');
    await keys.type('500');
    await expect(page.getByTestId('change')).toHaveText('₹200.00');
    await capture(page, `pay-${lang}`);
    expect(await pastTheEdge(page)).toEqual([]);
    await keys.press('F10');
    await expect(notice).toContainText(t('saved', { number: 'ITST1/27/000001' }));
    await expect(notice).toContainText(`${t('change')}: ₹200.00`);
    await expect(lines).toHaveCount(0);
    await expect(page.getByTestId('waiting')).toHaveText(t('waiting', { count: 1 }));
    await expect(field).toBeFocused();
    // The next buyer's scan needs no key before it, and the exact amount needs only F10 twice.
    await send(code(14));
    await expect(notice).toHaveCount(0);
    await keys.press('F10');
    await expect(page.getByTestId('due')).toBeVisible();
    await keys.press('F10');
    await expect(notice).toHaveText(t('saved', { number: 'ITST1/27/000002' }));
  });
}

test('scans faster than the screen stay in their order and none is lost', async () => {
  const page = await start('en');
  // Thirty different packets (kinds 2 to 9 of ten are sold by the piece), typed as a scanner does, without a pause.
  const wanted = Array.from({ length: 40 }, (_, i) => i).filter((i) => i % 10 >= 2).slice(0, 30);
  for (const i of wanted) await page.keyboard.type(`${code(i)}\n`);
  await expect(page.getByTestId('line')).toHaveCount(30);
  expect(await page.getByTestId('line').locator('strong').evaluateAll((all) => all.filter((_, i) => i % 2 === 0).map((el) => el.textContent))).toEqual(wanted.map((i) => product(i).name));
});

test('the answer to one scan leaves the digits of the next in the field, and an unknown code stays on the screen', async () => {
  const page = await start('en');
  const field = page.locator('#field');
  // Enter for one code and, before it can be answered, the beginning of the next.
  await page.evaluate((c) => {
    const f = document.querySelector('#field') as HTMLInputElement;
    const put = (text: string) => {
      f.value = text;
      f.dispatchEvent(new Event('input', { bubbles: true }));
    };
    put(c);
    f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    put('890');
  }, code(13));
  await expect(page.getByTestId('line')).toHaveCount(1);
  await expect(field).toHaveValue('890');
  await field.fill('');
  // An unknown code among good ones is still said after them, until Esc.
  await page.keyboard.type(`1234567890123\n${code(14)}\n${code(15)}\n`);
  await expect(page.getByTestId('line')).toHaveCount(3);
  await expect(page.getByTestId('missed')).toContainText('1234567890123');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('missed')).toHaveCount(0);
  await expect(page.getByTestId('line')).toHaveCount(3);
});

test('an amount typed right after the key for UPI replaces the suggested one and is not mixed with it', async () => {
  const page = await start('en');
  await page.keyboard.type(`${code(13)}\n`);
  await expect(page.getByTestId('line')).toHaveCount(1);
  const field = await page.evaluate(async () => {
    const f = document.querySelector('#field') as HTMLInputElement;
    f.dispatchEvent(new KeyboardEvent('keydown', { key: 'F7', bubbles: true, cancelable: true }));
    await Promise.resolve().then(() => undefined);
    // Before the next frame: the suggestion is there and selected, and a digit takes its place.
    const suggested = [f.value, f.selectionStart, f.selectionEnd];
    document.execCommand('insertText', false, '5');
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 50)));
    return { suggested, now: f.value };
  });
  expect(field).toEqual({ suggested: ['134.00', 0, 6], now: '5' });
});

test('a weight that is asked is not pushed aside by the scans behind it', async () => {
  const page = await start('en');
  // Rice, dal (both by weight) and soap, all scanned before the first weight is typed.
  await page.evaluate((codes) => {
    const field = document.querySelector('#field') as HTMLInputElement;
    for (const c of codes) {
      field.value = c;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    }
  }, [code(10), code(11), code(13)]);
  const ask = page.locator('label[for=field]');
  await expect(ask).toContainText('Rice');
  // A code that comes now is no weight.
  await page.keyboard.type(`${code(15)}\n`);
  await expect(page.getByTestId('notice')).toContainText('not a quantity');
  await page.locator('#field').fill('');
  await page.keyboard.type('2\n');
  await expect(ask).toContainText('Dal');
  await page.keyboard.type('0.5\n');
  await expect(page.getByTestId('line')).toHaveCount(3);
  expect(await page.getByTestId('line').locator('.num:nth-child(3)').allTextContents()).toEqual(['2 kg', '0.5 kg', '1 pcs']);
});

test('a bill that was being made is there again after the counter is cut off, and a saved one is not billed twice', async () => {
  let page = await start('en');
  await page.keyboard.type(`${code(13)}\n${code(15)}\n`);
  await expect(page.getByTestId('line')).toHaveCount(2);
  app.process().kill('SIGKILL');
  await app.close().catch(() => undefined);
  page = await start('en');
  await expect(page.getByTestId('notice')).toHaveText(translate(posDictionaries, 'en', 'recovered'));
  await expect(page.getByTestId('line')).toHaveCount(2);
  await page.keyboard.press('F10');
  await page.keyboard.press('F10');
  await expect(page.getByTestId('notice')).toContainText('ITST1/27/000001');
  // F10 again and again on an empty bill does nothing.
  for (let i = 0; i < 3; i++) await page.keyboard.press('F10');
  app.process().kill('SIGKILL');
  await app.close().catch(() => undefined);
  page = await start('en');
  await expect(page.getByTestId('waiting')).toContainText('1');
  await expect(page.getByTestId('line')).toHaveCount(0);
});

test('the window reaches the counter by its forty questions and nothing else', async () => {
  const page = await start('en');
  const seen = await page.evaluate(async () => {
    const out: Record<string, unknown> = { bridge: Object.keys(window.counter).sort(), node: typeof (window as unknown as { require?: unknown }).require, process: typeof (window as unknown as { process?: unknown }).process };
    const refused = async (work: () => Promise<unknown>) => work().then(() => 'let through', () => 'refused');
    out['web'] = await refused(() => fetch('https://example.com/'));
    out['price'] = await window.counter.save([{ variantId: 'V0000013', qtyMilli: 1000, pricePaise: 1 } as never], [{ mode: 'cash', amountPaise: 100 }], null, null);
    out['lines'] = await refused(() => window.counter.save([{ variantId: 'V0000013', qtyMilli: -1 }], [], null, null));
    out['mode'] = await refused(() => window.counter.save([{ variantId: 'V0000013', qtyMilli: 1000 }], [{ mode: 'gift' as 'cash', amountPaise: 13_400 }], null, null));
    out['gone'] = await window.counter.save([{ variantId: 'nothing', qtyMilli: 1000 }], [], null, null);
    out['buyer'] = await refused(() => window.counter.save([{ variantId: 'V0000013', qtyMilli: 1000 }], [{ mode: 'cash', amountPaise: 13_400 }], { name: '8901030895494', address: 'x' }, null));
    out['outside'] = await refused(() => fetch('app://counter/..%2F..%2F..%2Fpackage.json'));
    // A file is no printer the window may name: it could write anywhere.
    out['file'] = await window.counter.usePrinter({ address: 'file:/tmp/x', paper: 80 });
    out['printer'] = (await window.counter.setup()).printer.address;
    out['bills'] = (await window.counter.state()).waiting;
    return out;
  });
  expect(seen).toEqual({
    bridge: ['addCustomer', 'allowKadan', 'approve', 'askElsewhere', 'business', 'closeShift', 'copyTo', 'dateIsRight', 'draft', 'findBills', 'findCustomers', 'giveBack', 'hear', 'held', 'hold', 'join', 'lock', 'moveCash', 'openShift', 'print', 'printPage', 'printTest', 'quickKeys', 'receipt', 'receive', 'refresh', 'resume', 'save', 'savePdf', 'scan', 'search', 'setQuickKeys', 'setup', 'sheet', 'shift', 'soldBill', 'state', 'testPage', 'unlock', 'usePrinter'], file: false, printer: null, node: 'undefined', process: 'undefined', web: 'refused',
    price: { ok: false, problems: ['PAYMENT_TOTAL'] }, lines: 'refused', mode: 'refused', buyer: 'refused', gone: { ok: false, problems: ['ITEM_GONE'] }, outside: 'refused', bills: 0,
  });
});

const pay = async (page: Page, ...codes: number[]) => {
  await page.keyboard.type(codes.map((i) => `${code(i)}\n`).join(''));
  await expect(page.getByTestId('line')).toHaveCount(codes.length);
  await page.keyboard.press('F10');
  await expect(page.getByTestId('due')).toBeVisible();
  await page.keyboard.press('F10');
  await expect(page.getByTestId('notice')).toContainText('TST1/27/');
};
/** The bill on the screen, paid in cash to the paisa. */
const cash = async (page: Page) => {
  await page.keyboard.press('F10');
  await expect(page.getByTestId('due')).toBeVisible();
  await page.keyboard.press('F10');
};
const receipts = (paper: string) => (existsSync(paper) ? readFileSync(paper) : Buffer.alloc(0));

for (const [width, dots] of [['80', 576], ['58', 384]] as const) {
  test(`a Tamil receipt is drawn for the ${width} mm paper and its picture reaches the printer whole`, async () => {
    const paper = path.join(dir, 'paper.bin');
    const page = await start('ta', `--printer=file:${paper}`, `--paper=${width}`);
    await pay(page, 13, 15, 12);
    await expect.poll(() => receipts(paper).length).toBeGreaterThan(10_000);
    const got = readPrinter(receipts(paper), 48);
    expect([got.dotsAcross, got.drawer, got.cuts, got.lines.length]).toEqual([dots, 1, 1, 0]);
    const across = dots / 8;
    const inked = (y: number) => got.dots.subarray(y * across, (y + 1) * across).some((b) => b !== 0);
    const height = got.dots.length / across;
    // Written from the top to the end, in rows with white between them.
    expect(inked(height - 1)).toBe(false);
    expect(Array.from({ length: 60 }, (_, i) => height - 60 + i).some(inked)).toBe(true);
    const black = got.dots.reduce((n, b) => n + b.toString(2).replaceAll('0', '').length, 0) / (dots * height);
    expect(black).toBeGreaterThan(0.03);
    expect(black).toBeLessThan(0.25);
    // For the eye: a picture that every viewer opens.
    writeFileSync(path.join(root, `dist/.playwright/receipt-ta-${width}.pbm`), Buffer.concat([Buffer.from(`P4\n${dots} ${height}\n`), Buffer.from(got.dots)]));
    // Again with F9: a copy, and the drawer stays shut.
    const first = receipts(paper).length;
    await page.keyboard.press('F9');
    // Soap, sugar and an item without tax: one document for both (rule 46A), in a series of its own.
    await expect(page.getByTestId('notice')).toHaveText(translate(posDictionaries, 'ta', 'printed', { number: 'MTST1/27/000001' }));
    const second = readPrinter(receipts(paper).subarray(first), 48);
    expect([second.drawer, second.cuts]).toEqual([0, 1]);
    expect(Buffer.from(second.dots).equals(Buffer.from(got.dots))).toBe(false);
  });
}

test('a printer that is off loses no bill, and F9 brings the receipt when it is back', async () => {
  // A port that nobody listens on: taken and given back.
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  const page = await start('en', `--printer=tcp:127.0.0.1:${port}`);
  await pay(page, 13);
  const unprinted = page.getByTestId('unprinted');
  await expect(unprinted).toHaveText(new RegExp('Bill ITST1/27/000001 is saved'));
  await expect(page.getByTestId('waiting')).toHaveText('Bills waiting for the cloud: 1');
  // The next bill can be made meanwhile, and the message stays.
  await page.keyboard.type(`${code(15)}\n`);
  await expect(page.getByTestId('line')).toHaveCount(1);
  await expect(unprinted).toBeVisible();

  const jobs: Buffer[] = [];
  const back = createServer({ allowHalfOpen: true }, (socket) => {
    const parts: Buffer[] = [];
    socket.on('data', (d) => parts.push(d)).on('end', () => {
      jobs.push(Buffer.concat(parts));
      socket.end();
    });
  });
  await new Promise<void>((done) => back.listen(port, '127.0.0.1', done));
  try {
    await page.keyboard.press('F9');
    await expect(unprinted).toHaveCount(0);
    await expect.poll(() => jobs.length).toBe(1);
    const got = readPrinter(jobs[0], 48);
    const text = got.lines.map((l) => l.text).join('\n');
    // The first that came is the original, and the drawer opens for its cash.
    expect(text).toContain('Bill no: ITST1/27/000001');
    expect(text).toContain('ORIGINAL FOR RECIPIENT');
    expect(got.drawer).toBe(1);
    await page.keyboard.press('F9');
    await expect.poll(() => jobs.length).toBe(2);
    expect(readPrinter(jobs[1], 48).lines.some((l) => l.text.trim() === 'COPY')).toBe(true);
    await expect(page.getByTestId('line')).toHaveCount(1);
  } finally {
    await new Promise((done) => back.close(done));
  }
});

test('a shop under composition asks for no tax', async () => {
  const paper = path.join(dir, 'paper.bin');
  const page = await start('en', '--tax=composition', `--printer=file:${paper}`);
  await page.keyboard.type(`${code(13)}\n`);
  await expect(page.getByTestId('line')).toHaveCount(1);
  await page.keyboard.press('F10');
  await page.keyboard.press('F10');
  // A series of its own: B, bill of supply.
  await expect(page.getByTestId('notice')).toContainText('BTST1/27/000001');
  await expect.poll(() => receipts(paper).length).toBeGreaterThan(0);
  const text = readPrinter(receipts(paper), 48).lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ');
  expect(text).toContain('composition taxable person, not eligible to collect tax on supplies');
  expect(text).not.toContain('CGST');
});

for (const lang of ['ta', 'en'] as const) {
  test(`a large bill asks who buys before it takes the money, and the receipt says it (${lang})`, async () => {
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    const paper = path.join(dir, 'paper.bin');
    let page = await start(lang, `--printer=file:${paper}`);
    const label = () => page.locator('label[for=field]');
    const notice = () => page.getByTestId('notice');
    const send = async (text: string) => {
      await page.keyboard.type(text);
      await page.keyboard.press('Enter');
    };
    await send(code(13));
    await expect(page.getByTestId('line')).toHaveCount(1);
    await page.keyboard.press('F2');
    await send('500');
    await expect(page.getByTestId('line')).toContainText('500');
    // F7, not F10: the way to pay that was asked for is the one that comes after the buyer.
    await page.keyboard.press('F7');
    await expect(label()).toHaveText(t('buyer.who'));
    await expect(notice()).toHaveText(t('problem.RECIPIENT'));
    await expect(page.getByTestId('due')).toHaveCount(0);
    // Out again: nothing is taken and nothing saved. Then a barcode, which is nobody's name.
    await page.keyboard.press('Escape');
    await expect(label()).toContainText(t('findShort'));
    await page.keyboard.press('F7');
    await expect(label()).toHaveText(t('buyer.who'));
    await send(code(15));
    await expect(notice()).toHaveText(t('buyer.wrong'));
    await page.locator('#field').fill('');
    const [name, address] = lang === 'ta' ? ['முருகன்', '12, காந்தி தெரு, மதுரை'] : ['K. Murugan', '12, Gandhi Street, Madurai'];
    await send(name);
    await expect(label()).toHaveText(t('buyer.address'));
    await send(address);
    // The State of the address is the shop's own unless another is typed.
    await expect(label()).toHaveText(t('buyer.state'));
    await expect(page.locator('#field')).toHaveValue('Tamil Nadu');
    await expect(page.getByTestId('buyer-hint')).toContainText('IGST');
    await capture(page, `buyer-${lang}`);
    expect(await pastTheEdge(page)).toEqual([]);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('due')).toBeVisible();
    await expect(page.getByRole('button', { name: 'UPI' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('buyer')).toContainText(`${name} ${address}, Tamil Nadu`);
    expect(await pastTheEdge(page)).toEqual([]);

    // The buyer is kept with the unfinished bill, and can be put right.
    app.process().kill('SIGKILL');
    await app.close().catch(() => undefined);
    page = await start(lang, `--printer=file:${paper}`);
    await expect(page.getByTestId('buyer')).toContainText(name);
    await page.keyboard.press('F4');
    await expect(page.locator('#field')).toHaveValue(name);
    await page.keyboard.press('Enter');
    await expect(page.locator('#field')).toHaveValue(address);
    await page.locator('#field').fill(`${address} 625001`);
    await page.keyboard.press('Enter');
    await expect(page.locator('#field')).toHaveValue('Tamil Nadu');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('buyer')).toContainText('625001');
    await page.keyboard.press('F10');
    await expect(page.getByTestId('due')).toBeVisible();
    await page.keyboard.press('F10');
    await expect(notice()).toContainText('ITST1/27/000001');
    await expect(page.getByTestId('buyer')).toHaveCount(0);
    await expect.poll(() => receipts(paper).length).toBeGreaterThan(0);
    if (lang === 'en') {
      const text = readPrinter(receipts(paper), 48).lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ');
      expect(text).toContain('Buyer: K. Murugan 12, Gandhi Street, Madurai 625001 State: Tamil Nadu (33)');
    }
    // The next bill is nobody's, and a small one asks nothing.
    await send(code(14));
    await page.keyboard.press('F10');
    await expect(page.getByTestId('due')).toBeVisible();
    await page.keyboard.press('F10');
    await expect(notice()).toContainText('ITST1/27/000002');
  });
}

for (const lang of ['ta', 'en'] as const) {
  test(`discounts on an item and on the bill lower value and tax, stay within the limit, and are on the receipt (${lang})`, async () => {
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    const paper = path.join(dir, 'paper.bin');
    const page = await start(lang, `--printer=file:${paper}`);
    const keys = page.keyboard;
    const label = page.locator('label[for=field]');
    const lines = page.getByTestId('line');
    const notice = page.getByTestId('notice');
    // Soap at 134.47 with 5%, sugar at 292.90 with 5%... each its own; the first is chosen again.
    await keys.type(`${code(13)}\n${code(17)}\n`);
    await expect(lines).toHaveCount(2);
    await keys.press('ArrowUp');
    await keys.press('F3');
    await expect(label).toContainText(t('off.ask', { name: '' }).trim());
    // Nonsense, a barcode, and more than is allowed.
    for (const wrong of ['ten', code(14)]) {
      await keys.type(`${wrong}\n`);
      await expect(notice).toHaveText(t('off.wrong'));
      await page.locator('#field').fill('');
    }
    await keys.type('10.01%\n');
    await expect(notice).toHaveText(t('problem.DISCOUNT_LIMIT', { percent: 10 }));
    await page.locator('#field').fill('');
    await keys.type('10%\n');
    await expect(lines.first().getByTestId('off')).toHaveText('−10%');
    await expect(lines.first()).toContainText(rupees(13_447 - 1_345));
    await expect(page.getByTestId('off-all')).toContainText(rupees(1_345));
    // Ten rupees off all of it: shared by what is left.
    await keys.press('Shift+F3');
    await expect(label).toHaveText(t('off.askWhole'));
    await keys.type('10\n');
    await expect(page.getByTestId('off-all')).toContainText(rupees(2_345));
    await capture(page, `discount-${lang}`);
    expect(await pastTheEdge(page)).toEqual([]);
    // Again: it stands there to be changed. Emptied, it goes; another one comes.
    await keys.press('Shift+F3');
    await expect(page.locator('#field')).toHaveValue('10.00');
    await page.locator('#field').fill('');
    await keys.press('Enter');
    await expect(page.getByTestId('off-all')).toContainText(rupees(1_345));
    await keys.press('Shift+F3');
    await keys.type('5%\n');
    const [soap, other] = [13_447 - 1_345, 500 + ((17 * 7919) % 90_000)];
    const cut = 1_345 + Math.round((soap + other) * 0.05);
    await expect(page.getByTestId('off-all')).toContainText(rupees(cut));
    // More of the soap: a part of more is more.
    await keys.press('ArrowUp');
    await keys.press('F2');
    await keys.type('2\n');
    const all = 2_689 + Math.round((26_894 - 2_689 + other) * 0.05);
    await expect(page.getByTestId('off-all')).toContainText(rupees(all));
    await cash(page);
    const total = Math.round((26_894 + other - all) / 100) * 100;
    await expect(notice).toContainText('/000001');
    await expect.poll(() => receipts(paper).length).toBeGreaterThan(0);
    if (lang === 'en') {
      const text = readPrinter(receipts(paper), 48).lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ');
      expect(text).toContain(`Discount given in all ${(all / 100).toFixed(2)}`);
      expect(text).toContain(`Rs ${(total / 100).toFixed(2)}`);
    }
    // Neither discount stays for the next buyer.
    await keys.type(`${code(13)}\n`);
    await expect(lines).toContainText(rupees(13_447));
    await expect(page.getByTestId('off-all')).toHaveCount(0);
    // The counter itself lets no more through, whatever the window says.
    const bill = (off: object | null, whole: object | null) => page.evaluate(([o, w]) => window.counter.save([{ variantId: 'V0000013', qtyMilli: 1000, off: o as never }], [{ mode: 'cash', amountPaise: 100 }], null, w as never).catch(() => 'refused'), [off, whole] as const);
    expect(await bill({ percent: 1_100 }, null)).toEqual({ ok: false, problems: ['DISCOUNT_LIMIT'] });
    expect(await bill(null, { paise: 5_000 })).toEqual({ ok: false, problems: ['DISCOUNT_LIMIT'] });
    for (const wrong of [{ percent: -5 }, { paise: 1.5 }, { percent: 5, paise: 5 }, {}]) expect(await bill(wrong, null)).toBe('refused');
  });

  test(`a bill is put aside for the next buyer and taken back whole, also after the counter was off (${lang})`, async () => {
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    let page = await start(lang);
    const lines = () => page.getByTestId('line');
    const notice = () => page.getByTestId('notice');
    await page.keyboard.press('F5');
    await expect(notice()).toHaveText(t('held.none'));
    // A buyer's name, a discount: all of it goes aside.
    await page.keyboard.type(`${code(13)}\n${code(15)}\n`);
    await expect(lines()).toHaveCount(2);
    await page.keyboard.press('F4');
    await page.keyboard.type('Selvi\n');
    await expect(page.locator('label[for=field]')).toHaveText(t('buyer.address'));
    await page.keyboard.type('Karur\n');
    await expect(page.locator('label[for=field]')).toHaveText(t('buyer.state'));
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('buyer')).toContainText('Selvi');
    await page.keyboard.press('Shift+F3');
    await page.keyboard.type('5%\n');
    await expect(page.getByTestId('off-all')).toBeVisible();
    const total = (await page.getByTestId('total').textContent()) as string;
    // The next buyer's scan comes right behind the key: it is on the new bill, and the old one is whole.
    await page.evaluate((c) => {
      const f = document.querySelector('#field') as HTMLInputElement;
      f.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', bubbles: true, cancelable: true }));
      f.value = c;
      f.dispatchEvent(new Event('input', { bubbles: true }));
      f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    }, code(14));
    await expect(lines()).toHaveCount(1);
    await expect(lines()).toContainText(rupees(500 + ((14 * 7919) % 90_000)));
    await expect(page.getByTestId('buyer')).toHaveCount(0);
    await expect(page.getByTestId('off-all')).toHaveCount(0);
    await page.keyboard.press('F5');
    await expect(lines()).toHaveCount(0);
    await expect(notice()).toHaveText(t('held.done'));

    app.process().kill('SIGKILL');
    await app.close().catch(() => undefined);
    page = await start(lang);
    await expect(page.getByRole('button', { name: t('key.held', { count: 2 }) })).toBeEnabled();
    await page.keyboard.press('F5');
    const held = page.getByTestId('held');
    await expect(held).toHaveCount(2);
    await expect(held.first()).toContainText('Selvi');
    await expect(held.first()).toContainText(total);
    await capture(page, `held-${lang}`);
    expect(await pastTheEdge(page)).toEqual([]);
    await page.keyboard.press('ArrowDown');
    await expect(held.nth(1)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await expect(lines()).toHaveCount(2);
    await expect(page.getByTestId('buyer')).toContainText('Selvi Karur');
    await expect(page.getByTestId('total')).toHaveText(total);
    await cash(page);
    await expect(notice()).toContainText('/000001');
    // A scan while the list is open is the first item of a new bill.
    await page.keyboard.press('F5');
    await expect(held).toHaveCount(1);
    await page.keyboard.type(`${code(15)}\n`);
    await expect(lines()).toHaveCount(1);
    await expect(held).toHaveCount(0);
    expect(await page.evaluate(() => window.counter.state().then((s) => [s.held, s.waiting]))).toEqual([1, 1]);
  });
}

test('a small bill may name its buyer too, who can be taken off and does not stay for the next', async () => {
  const page = await start('en');
  const buyer = page.getByTestId('buyer');
  const name = async () => {
    await page.keyboard.type(`${code(13)}\n`);
    await expect(page.getByTestId('line')).toHaveCount(1);
    await page.keyboard.press('F4');
    await expect(page.locator('label[for=field]')).toHaveText("Buyer's GSTIN or name");
    await page.keyboard.type('Selvi\n');
    await expect(page.locator('label[for=field]')).toHaveText("Buyer's address");
    await page.keyboard.type('Karur\n');
    await expect(page.locator('label[for=field]')).toHaveText('Which State is this address in?');
    await page.keyboard.press('Enter');
    await expect(buyer).toContainText('Selvi Karur, Tamil Nadu');
  };
  await name();
  // The name emptied.
  await page.keyboard.press('F4');
  await expect(page.locator('#field')).toHaveValue('Selvi');
  await page.locator('#field').fill('');
  await page.keyboard.press('Enter');
  await expect(buyer).toHaveCount(0);
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('line')).toHaveCount(0);
  // The bill emptied.
  await name();
  await page.keyboard.press('Delete');
  await expect(buyer).toHaveCount(0);
  await page.keyboard.type(`${code(15)}\n`);
  await expect(page.getByTestId('line')).toHaveCount(1);
  await expect(buyer).toHaveCount(0);
});

for (const lang of ['ta', 'en'] as const) {
  test(`a business of another State: GSTIN, IGST, the State the goods go to; and one that takes them along here (${lang})`, async () => {
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    const paper = path.join(dir, 'paper.bin');
    const page = await start(lang, `--printer=file:${paper}`);
    const keys = page.keyboard;
    const label = page.locator('label[for=field]');
    const notice = page.getByTestId('notice');
    const tax = page.getByTestId('tax');
    await keys.type(`${code(2)}\n`);
    await expect(label).toContainText(t('unit.KG')).catch(() => undefined);
    if (await page.getByTestId('line').count() === 0) await keys.type('1\n');
    await expect(page.getByTestId('line')).toHaveCount(1);
    await expect(tax).toContainText('CGST + SGST');
    const total = await page.getByTestId('total').textContent();
    await keys.press('F4');
    await expect(label).toHaveText(t('buyer.who'));
    // One sign short; then two signs that changed places, which is asked again and could be taken; then the right one, in small letters.
    await keys.type('32AAAFA1234A1Z\n');
    await expect(notice).toHaveText(t('buyer.gstinWrong'));
    await page.locator('#field').fill('32AAAFA1243A1ZN');
    await keys.press('Enter');
    await expect(notice).toHaveText(t('buyer.gstinDoubt'));
    await page.locator('#field').fill(KERALA_FIRM.toLowerCase());
    await keys.press('Enter');
    await expect(label).toHaveText(t('buyer.name'));
    await keys.type('Kochi Traders\n');
    await expect(label).toHaveText(t('buyer.address'));
    await keys.type('1, Market Road, Kochi\n');
    await expect(label).toHaveText(t('buyer.goes'));
    await expect(page.locator('#field')).toHaveValue('Kerala');
    await page.locator('#field').fill('ma');
    await keys.press('Enter');
    await expect(notice).toHaveText(t('buyer.stateWrong'));
    await page.locator('#field').fill('ker');
    await expect(page.getByTestId('buyer-hint')).toContainText('Kerala (32)');
    await keys.press('Enter');
    await expect(page.getByTestId('buyer')).toContainText(`GSTIN ${KERALA_FIRM}`);
    await expect(tax).toContainText('IGST');
    await expect(tax).not.toContainText('CGST');
    await expect(page.getByTestId('total')).toHaveText(total as string);
    await capture(page, `igst-${lang}`);
    expect(await pastTheEdge(page)).toEqual([]);
    await keys.press('F10');
    await expect(page.getByTestId('due')).toBeVisible();
    await keys.press('F10');
    await expect(notice).toContainText('/000001');
    if (lang === 'en') await expect.poll(() => readPrinter(receipts(paper), 48).lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ')).toMatch(/Buyer: Kochi Traders.*GSTIN: 32AAAFA1234A1ZN.*Place of supply: Kerala \(32\).*IGST 18%/);
    // The same on A4: total and tax as on the bill, on one sheet or three; into a file, and to a printer.
    await expect(page.locator('#field')).toBeFocused();
    await keys.press('Control+p');
    const sheet = page.getByTestId('sheet');
    await expect(sheet).toHaveCount(1);
    for (const text of ['TAX INVOICE', 'Kochi Traders', `GSTIN: ${KERALA_FIRM}`, 'Kerala (32)', 'IGST', 'ORIGINAL FOR RECIPIENT', total as string]) await expect(sheet).toContainText(text);
    await expect(sheet).not.toContainText('CGST');
    await capture(page, `sheet-${lang}`);
    expect(await pastTheEdge(page)).toEqual([]);
    await page.getByRole('checkbox').check();
    await expect(sheet).toHaveCount(3);
    const pdf = path.join(dir, 'invoice.pdf');
    await app.evaluate(({ dialog, BrowserWindow }, file) => {
      const asked = globalThis as unknown as { names: string[]; printed: number };
      Object.assign(asked, { names: [], printed: 0 });
      dialog.showSaveDialog = (async (_: unknown, o: { defaultPath: string }) => (asked.names.push(o.defaultPath), asked.names.length === 1 ? { canceled: true, filePath: '' } : { canceled: false, filePath: file })) as never;
      BrowserWindow.getAllWindows()[0].webContents.print = ((_: unknown, done: (went: boolean) => void) => (asked.printed++, done(true))) as never;
    }, pdf);
    // Called off once: nothing is said and nothing is written.
    await keys.press('Control+s');
    await page.waitForTimeout(300);
    await expect(page.getByTestId('told')).toHaveCount(0);
    expect(existsSync(pdf)).toBe(false);
    await keys.press('Control+s');
    await expect(page.getByTestId('told')).toHaveText(t('sheet.saved', { number: 'ITST1/27/000001' }));
    const file = readFileSync(pdf);
    if (!process.env['CI']) writeFileSync(path.join(root, `dist/.playwright/pos-sheet-${lang}.pdf`), file);
    expect(file.subarray(0, 5).toString()).toBe('%PDF-');
    expect(file.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(3);
    await keys.press('Control+p');
    await expect(page.getByTestId('told')).toHaveText(t('sheet.printed', { number: 'ITST1/27/000001' }));
    expect(await app.evaluate(() => { const a = globalThis as unknown as { names: string[]; printed: number }; return [a.names.map((n) => n.split(/[\\/]/).pop()), a.printed]; })).toEqual([['ITST1-27-000001.pdf', 'ITST1-27-000001.pdf'], 1]);
    await page.locator('#sheet-number').focus();
    await keys.type('999\n');
    await expect(page.getByTestId('told')).toHaveText(t('returns.notFound'));
    await keys.press('Escape');
    // Known by its GSTIN from now on.
    await expect(page.locator('#field')).toBeFocused();
    await keys.type(`${code(2)}\n`);
    if (await page.getByTestId('line').count() === 0) await keys.type('1\n');
    await expect(page.getByTestId('line')).toHaveCount(1);
    await keys.press('F4');
    await keys.type(`${KERALA_FIRM}\n`);
    await expect(page.locator('#field')).toHaveValue('Kochi Traders');
    await keys.press('Enter');
    await expect(page.locator('#field')).toHaveValue('1, Market Road, Kochi');
    await keys.press('Escape');
    await keys.press('Delete');
    await expect(page.getByTestId('line')).toHaveCount(0);
    // The next bill is within the State again; and the same business taking its goods along here pays CGST and SGST.
    await keys.type(`${code(2)}\n`);
    if (await page.getByTestId('line').count() === 0) await keys.type('1\n');
    await expect(page.getByTestId('line')).toHaveCount(1);
    await expect(tax).toContainText('CGST + SGST');
    const saved = await page.evaluate(async (gstin) => {
      const line = [{ variantId: 'V0000002', qtyMilli: 1000 }];
      const grand = (await window.counter.held().then(() => window.counter.state())).draft[0].item.pricePaise;
      const buyer = { name: 'Kochi Traders', address: 'Kochi', gstin };
      const pay = [{ mode: 'cash' as const, amountPaise: Math.round(grand / 100) * 100 }];
      return [await window.counter.save(line, pay, buyer, null).then((x) => x.ok), await window.counter.save(line, pay, { ...buyer, gstin: 'x' }, null).catch(() => 'refused'), await window.counter.save(line, pay, { ...buyer, stateCode: '99' }, null).catch(() => 'refused')];
    }, KERALA_FIRM);
    expect(saved).toEqual([true, 'refused', 'refused']);
  });
}
/** The form and last sign of a GSTIN, of nobody known. */
const KERALA_FIRM = '32AAAFA1234A1ZN';

/** A stand-in for a printer on the network: each receipt it was sent. */
async function networkPrinter() {
  const jobs: Buffer[] = [];
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    const parts: Buffer[] = [];
    socket.on('data', (d) => parts.push(d)).on('end', () => {
      jobs.push(Buffer.concat(parts));
      socket.end();
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { jobs, port: (server.address() as AddressInfo).port, stop: () => new Promise((done) => server.close(done)) };
}

for (const lang of ['ta', 'en'] as const) {
  test(`the printer is chosen without the mouse, tried, kept, and the bill waits meanwhile (${lang})`, async () => {
    const t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, lang, key, params);
    const printer = await networkPrinter();
    try {
      let page = await start(lang);
      const keys = page.keyboard;
      await keys.type(`${code(13)}\n`);
      await expect(page.getByTestId('line')).toHaveCount(1);
      // F9 without a printer says where to set one.
      await keys.press('F9');
      await expect(page.getByTestId('notice')).toHaveText(t('print.none'));
      await keys.press('F12');
      const radio = (key: string) => page.getByRole('radio', { name: t(key), exact: true });
      await expect(radio('setup.none')).toBeChecked();
      await expect(radio('setup.none')).toBeFocused();
      // The keys of the bill do nothing here.
      await keys.press('F10');
      await keys.press('Delete');
      // Up from "none" to the network, then to its address; a barcode scanned here is no address.
      await keys.press('ArrowUp');
      await expect(radio('setup.network')).toBeChecked();
      // Seen first, as a person would: a Tab within the same frame would pass it by.
      await expect(page.locator('#address')).toBeVisible();
      await keys.press('Tab');
      await expect(page.locator('#address')).toBeFocused();
      const told = page.getByTestId('told');
      await keys.type(`${code(13)}\n`);
      await expect(told).toHaveText(t('setup.wrong'));
      await page.locator('#address').fill('');
      await keys.type(`127.0.0.1:${printer.port}`);
      await keys.press('Tab');
      await expect(page.getByRole('radio', { name: t('setup.mm', { mm: 80 }) })).toBeFocused();
      await keys.press('ArrowDown');
      await keys.press('Tab');
      await keys.press('Tab');
      await expect(page.getByRole('button', { name: t('setup.test') })).toBeFocused();
      await keys.press('Enter');
      await expect(told).toHaveText(t('setup.printed'));
      await capture(page, `printer-${lang}`);
      expect(await pastTheEdge(page)).toEqual([]);
      const tried = readPrinter(printer.jobs[0], 32);
      expect([tried.drawer, tried.cuts, tried.dotsAcross]).toEqual([0, 1, lang === 'ta' ? 384 : 0]);
      if (lang === 'en') expect(tried.lines.map((l) => l.text).join('\n')).toMatch(/PRINTER TEST[^]*TEST - NOT A BILL[^]*58 mm/);
      // Back to the bill, which is as it was, and whose receipt goes to that printer.
      await keys.press('Escape');
      await expect(page.locator('#field')).toBeFocused();
      await expect(page.getByTestId('line')).toHaveCount(1);
      await expect(page.getByTestId('waiting')).toHaveText(t('waiting', { count: 0 }));
      await keys.press('F10');
      await keys.press('F10');
      await expect(page.getByTestId('notice')).toContainText('ITST1/27/000001');
      await expect.poll(() => printer.jobs.length).toBe(2);
      // Kept for the next day.
      await app.close();
      page = await start(lang);
      await page.keyboard.press('F9');
      await expect.poll(() => printer.jobs.length).toBe(3);
      expect(readPrinter(printer.jobs[2], 32).dotsAcross).toBe(lang === 'ta' ? 384 : 0);
      await page.keyboard.press('F12');
      await expect(page.locator('#address')).toHaveValue(`127.0.0.1:${printer.port}`);
      await expect(page.getByRole('radio', { name: t('setup.mm', { mm: 58 }) })).toBeChecked();
    } finally {
      await printer.stop();
    }
  });
}

test('a printer that does not answer the test page is kept and said to be silent', async () => {
  const printer = await networkPrinter();
  await printer.stop();
  const page = await start('en', `--printer=tcp:127.0.0.1:${printer.port}`);
  await page.keyboard.press('F12');
  await page.getByRole('button', { name: 'Save and print a test page' }).click();
  await expect(page.getByTestId('told')).toHaveText(translate(posDictionaries, 'en', 'setup.failed'));
});

/**
 * With real print queues of Windows, which `.github/workflows/pos-windows.yml` makes: the port of each is a file, so what
 * the spooler passes on to a printer can be read, byte by byte. No printer is behind them.
 */
const queues = JSON.parse(process.env['WSO_TEST_QUEUES'] ?? 'null') as { good: string; paper: string; newer?: string; newerPaper?: string; paused: string } | null;
test.describe('printers installed in Windows', () => {
  test.skip(!queues, 'no print queues here');
  test.describe.configure({ mode: 'serial' });
  const { good, paper, newer, newerPaper, paused } = queues ?? { good: '', paper: '', paused: '' };
  const jobsIn = (name: string) => Number(execFileSync('powershell', ['-NoProfile', '-Command', '@(Get-PrintJob -PrinterName $env:WSO_Q).Count'], { env: { ...process.env, WSO_Q: name } }).toString());
  const choose = async (page: Page, name: string) => {
    await page.keyboard.press('F12');
    await page.getByRole('radio', { name: 'A printer installed in Windows' }).check();
    await page.locator('#name').selectOption(name);
    await page.getByRole('button', { name: 'Save and print a test page' }).click();
  };
  const text = (file: string) => readPrinter(receipts(file), 48).lines.map((l) => l.text).join('\n');
  test.beforeEach(() => {
    for (const file of [paper, newerPaper]) if (file) rmSync(file, { force: true });
  });

  test('a receipt goes through the queue as it is, in letters and as a picture', async () => {
    const page = await start('en');
    await choose(page, good);
    await expect(page.getByTestId('told')).toHaveText(translate(posDictionaries, 'en', 'setup.printed'), { timeout: 15_000 });
    await expect.poll(() => receipts(paper).length).toBeGreaterThan(0);
    expect(text(paper)).toContain('PRINTER TEST');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'தமிழ்', exact: true }).click();
    // The field takes keys again some 10 ms after a click: sooner than a hand, later than this program.
    await expect(page.locator('#field')).toBeFocused();
    rmSync(paper, { force: true });
    await pay(page, 13, 15);
    await expect.poll(() => receipts(paper).length, { timeout: 15_000 }).toBeGreaterThan(10_000);
    await expect.poll(() => jobsIn(good)).toBe(0);
    const got = readPrinter(receipts(paper), 48);
    expect([got.dotsAcross, got.drawer, got.cuts]).toEqual([576, 1, 1]);
    await expect(page.getByTestId('unprinted')).toHaveCount(0);
  });

  test('a driver of the newer kind passes the receipt on too', async () => {
    test.skip(!newer, 'no such driver here');
    const page = await start('en');
    await choose(page, newer as string);
    await expect(page.getByTestId('told')).toHaveText(translate(posDictionaries, 'en', 'setup.printed'), { timeout: 15_000 });
    await expect.poll(() => receipts(newerPaper as string).length).toBeGreaterThan(0);
    expect(text(newerPaper as string)).toContain('PRINTER TEST');
  });

  test('a receipt that stays in the queue is said, taken out, and comes once from the next printer', async () => {
    const page = await start('en');
    await choose(page, paused);
    await expect(page.getByTestId('told')).toHaveText(translate(posDictionaries, 'en', 'setup.failed'), { timeout: 15_000 });
    expect(jobsIn(paused)).toBe(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('#field')).toBeFocused();
    await pay(page, 13);
    await expect(page.getByTestId('unprinted')).toContainText('ITST1/27/000001', { timeout: 15_000 });
    expect(jobsIn(paused)).toBe(0);
    await choose(page, good);
    await expect(page.getByTestId('told')).toHaveText(translate(posDictionaries, 'en', 'setup.printed'), { timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(page.locator('#field')).toBeFocused();
    rmSync(paper, { force: true });
    await page.keyboard.press('F9');
    await expect.poll(() => receipts(paper).length, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(page.getByTestId('unprinted')).toHaveCount(0);
    expect(text(paper)).toContain('ORIGINAL FOR RECIPIENT');
  });
});
