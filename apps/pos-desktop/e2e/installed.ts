/**
 * The installed counter on a real Windows, from the double click to its removal (ADR-030): installs the file as the signed-in
 * person, joins a shop, bills and prints, is updated in the middle of a bill, and is removed without its bills.
 *   TSX_TSCONFIG_PATH=tsconfig.base.json node --import tsx apps/pos-desktop/e2e/installed.ts <installer> <a newer installer>
 */
import { chromium, expect, type Browser, type Page } from '@playwright/test';
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import type {} from '../counter/contract';
import { readPrinter } from '@webshopify-one/pos/testing/printer';
import { standIn } from './stand-in';

const [first, second] = process.argv.slice(2).map((f) => path.resolve(f));
const queues = JSON.parse(process.env['WSO_TEST_QUEUES'] ?? 'null') as { good: string; paper: string } | null;
const NAME = 'Webshopify One Counter';
const say = (what: string) => console.log(`ok  ${what}`);
const powershell = (script: string) => execFileSync('powershell', ['-NoProfile', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`]).toString().trim();

interface Entry {
  DisplayName: string;
  DisplayVersion: string;
  QuietUninstallString: string;
}
/** What Windows shows under "Installed apps", for this person. */
const entry = (): Entry | null => JSON.parse(powershell(`$e = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object DisplayName -like '${NAME}*' | Select-Object DisplayName, DisplayVersion, QuietUninstallString; if ($e) { $e | ConvertTo-Json -Compress } else { 'null' }`)) as Entry | null;
const program = () => path.join(path.dirname(/"([^"]+)"/.exec(entry()?.QuietUninstallString ?? '')?.[1] ?? ''), `${NAME}.exe`);
const links = () => powershell(`(@([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) | ForEach-Object { Test-Path (Join-Path $_ '${NAME}.lnk') }) -join ' '`);
const data = path.join(process.env['APPDATA'] ?? '', NAME);

async function until(what: string, there: () => boolean, seconds = 60): Promise<void> {
  for (let i = 0; i < seconds * 4; i++) {
    if (there()) return;
    await pause(250);
  }
  throw new Error(`waited in vain: ${what}`);
}

let running: { child: ChildProcess; browser: Browser } | null = null;
async function start(cloud: string): Promise<Page> {
  const child = spawn(program(), ['--remote-debugging-port=9444', `--cloud=${cloud}`, '--every=300'], { stdio: 'ignore' });
  let browser: Browser | undefined;
  for (let i = 0; !browser && i < 240; i++) {
    browser = await chromium.connectOverCDP('http://127.0.0.1:9444').catch(() => undefined);
    if (!browser) await pause(250);
  }
  if (!browser) throw new Error('the installed program did not open');
  running = { child, browser };
  for (let i = 0; !browser.contexts()[0]?.pages()[0] && i < 100; i++) await pause(100);
  const page = browser.contexts()[0].pages()[0];
  await expect(page.locator('#field')).toBeFocused({ timeout: 30_000 });
  if ((await page.evaluate(() => document.documentElement.lang)) !== 'en') await page.getByRole('button', { name: 'English', exact: true }).click();
  await expect(page.locator('#field')).toBeFocused();
  return page;
}
async function stop(): Promise<void> {
  const r = running;
  running = null;
  await r?.browser.close().catch(() => undefined);
  if (r?.child.pid) spawnSync('taskkill', ['/PID', String(r.child.pid), '/T', '/F']);
  await until('the program to end', () => powershell(`@(Get-Process '${NAME}' -ErrorAction SilentlyContinue).Count`) === '0');
}
const bill = async (page: Page, number: string) => {
  await page.keyboard.press('F10');
  await expect(page.getByTestId('due')).toBeVisible();
  await page.keyboard.press('F10');
  await expect(page.getByTestId('notice')).toContainText(number);
};

async function main() {
  const cloud = await standIn();
  try {
    cloud.put(1);
    expect(entry()).toBeNull();
    // /S asks nothing; a person double-clicks and is asked nothing either.
    execFileSync(first, ['/S']);
    await until('the entry of Windows', () => entry() !== null);
    const one = entry() as Entry;
    expect(existsSync(program())).toBe(true);
    expect(program().toLowerCase()).toContain((process.env['LOCALAPPDATA'] ?? '?').toLowerCase());
    expect(links()).toBe('True True');
    say(`installed ${one.DisplayName} ${one.DisplayVersion} for this person, without an administrator, with its two links`);
    const { contents } = (await import('../../../tools/counter-installer/contents.mjs' as string)) as { contents(folder: string): { number: string; files: string[] } };
    console.log(`contents ${contents(path.dirname(program())).number}`);

    let page = await start(cloud.address);
    await expect(page.getByTestId('test-build')).toBeVisible();
    await page.keyboard.type('ric');
    await expect(page.getByRole('option').first()).toContainText('Rice');
    await page.keyboard.press('Escape');
    say('it opens, says that it is a test build, and has goods to try');

    // It is a counter and not a Node to run scripts with, and a second one brings the first to the front.
    const asNode = spawnSync(program(), ['-e', 'console.log("ran as node")'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 20_000 });
    expect(String(asNode.stdout)).not.toContain('ran as node');
    expect(powershell(`@(Get-Process '${NAME}' | Where-Object MainWindowTitle).Count`)).toBe('1');
    say('it runs no script for anybody, and only once');

    await page.keyboard.press('F11');
    await page.locator('#code').fill('ABCD2345');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('account')).toContainText('KANK1');
    expect(cloud.versions[0]).toBe(one.DisplayVersion);
    await page.keyboard.press('Escape');
    expect(existsSync(path.join(data, 'account.json'))).toBe(true);
    expect(readFileSync(path.join(data, 'account.json'), 'utf8')).not.toContain(cloud.secret);
    say('it joins a shop, tells its version, and keeps its secret sealed by Windows');

    if (queues) {
      expect(await page.evaluate((name) => window.counter.usePrinter({ address: `queue:${name}`, paper: 80 }), queues.good)).toBe(true);
      expect((await page.evaluate(() => window.counter.setup())).installed).toContain(queues.good);
      await page.reload();
      await expect(page.locator('#field')).toBeFocused();
    }
    await page.keyboard.type('771\n');
    await expect(page.getByTestId('line')).toHaveCount(1);
    await bill(page, 'IKANK1/');
    await expect.poll(() => cloud.bills.size, { timeout: 20_000 }).toBe(1);
    if (queues) {
      await expect.poll(() => (existsSync(queues.paper) ? readFileSync(queues.paper).length : 0), { timeout: 20_000 }).toBeGreaterThan(0);
      expect(readPrinter(readFileSync(queues.paper), 48).lines.map((l) => l.text).join(' ')).toContain('Kannan Stores');
    }
    say('it bills, prints through Windows, and the bill reaches the cloud');

    // An update in the middle of a bill: the program is closed, and the bill is there again.
    await page.keyboard.type('771\n771\n');
    await expect(page.getByTestId('line')).toContainText('2');
    await page.waitForTimeout(500);
    execFileSync(second, ['/S']);
    await until('the newer version', () => entry()?.DisplayVersion !== one.DisplayVersion);
    await stop();
    expect(existsSync(program())).toBe(true);
    page = await start(cloud.address);
    await expect(page.getByTestId('line')).toContainText('₹200.00');
    await expect(page.locator('header')).toContainText('KANK1');
    await bill(page, '000002');
    await expect.poll(() => cloud.versions.at(-1)).toBe(entry()?.DisplayVersion);
    say(`updated to ${entry()?.DisplayVersion} in the middle of a bill: same shop, same bill, next number`);

    const uninstaller = /"([^"]+)"/.exec(entry()?.QuietUninstallString ?? '')?.[1] as string;
    const gone = program();
    await stop();
    execFileSync(uninstaller, ['/currentuser', '/S']);
    await until('the program to be gone', () => entry() === null && !existsSync(gone));
    expect(links()).toBe('False False');
    expect(readdirSync(data).some((f) => /^counter-.*\.db$/.test(f))).toBe(true);
    say('removed with its links; the bills are still there');

    execFileSync(second, ['/S']);
    await until('the entry of Windows', () => entry() !== null);
    page = await start(cloud.address);
    await expect(page.locator('header')).toContainText('KANK1');
    await page.keyboard.type('771\n');
    await expect(page.getByTestId('line')).toHaveCount(1);
    await bill(page, '000003');
    say('installed again, it goes on where it was');
    expect(cloud.wrong).toEqual([]);
  } finally {
    await stop().catch(() => undefined);
    await cloud.stop();
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
