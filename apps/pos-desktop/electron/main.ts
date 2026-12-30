import { app, BrowserWindow, ipcMain, protocol, session, type IpcMainInvokeEvent } from 'electron';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isLang, type Lang } from '@webshopify-one/i18n';
import { BillRefused, CounterStore, PAPER, billTypeFor, isPlain, printPicture, printText, receiptRows, taxAsked, type BillLineInput, type CounterProduct, type Paper, type Payment, type TaxMode, type Terminal } from '@webshopify-one/pos';
import { TEST_SHOP, product } from '@webshopify-one/pos/testing';
import type { CounterBridge, CounterState, Item, Line, ReceiptJob, SaveResult } from './contract';
import { printerAt } from './printer';

/**
 * The billing counter's process: owns the store, serves the window from its own files, answers its few questions.
 *
 * This is the M01 benchmark build. The counter is not registered with a shop yet (M07): it has a fixed name and, with
 * `--demo=<n>`, made-up goods; the window and every receipt say so. Until the settings screen, a printer is named at the
 * start: `--printer=tcp:192.168.1.50` or `--printer=file:/dev/usb/lp0`, `--paper=58` for the narrow paper.
 */
const given = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const demo = Number(given('demo') ?? 0);
const dataDir = given('data');
if (dataDir) app.setPath('userData', path.resolve(dataDir));

const taxMode = (['composition', 'unregistered'] as TaxMode[]).find((m) => m === given('tax')) ?? 'regular';
const TERMINAL: Terminal = { branch: 'TST', counter: '1', roundToRupee: true, shop: { ...TEST_SHOP, taxMode, gstin: taxMode === 'unregistered' ? null : TEST_SHOP.gstin } };
const paper: Paper = given('paper') === '58' ? 58 : 80;
const printerAddress = given('printer');
const WINDOW_FILES = path.join(__dirname, '../window');
const ORIGIN = 'app://counter';
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon' };

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

/** The window's files, under a policy that lets it load nothing from anywhere else and run no script but its own. */
async function serve(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const name = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
  const file = path.resolve(WINDOW_FILES, name);
  if (url.host !== 'counter' || request.method !== 'GET' || !file.startsWith(WINDOW_FILES + path.sep)) return new Response(null, { status: 404 });
  try {
    const body = await readFile(file);
    const nonce = randomBytes(16).toString('base64');
    const html = name === 'index.html';
    return new Response(html ? body.toString().replaceAll('WSO_CSP_NONCE_PLACEHOLDER', nonce) : new Uint8Array(body), {
      headers: {
        'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
        ...(html ? { 'content-security-policy': `default-src 'none'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'nonce-${nonce}'; font-src 'self'; img-src 'self' data:; base-uri 'self'; form-action 'none'` } : {}),
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

const itemOf = (p: CounterProduct): Item => taxAsked(TERMINAL.shop.taxMode, {
  variantId: p.variantId, name: p.name, nameTa: p.nameTa, unit: p.unit, hsnCode: p.hsnCode, pricePaise: p.pricePaise, mrpPaise: p.mrpPaise, ratePercent: p.ratePercent, cessPercent: p.cessPercent,
});
const isLine = (l: unknown): l is Line => typeof l === 'object' && l !== null && typeof (l as Line).variantId === 'string' && Number.isSafeInteger((l as Line).qtyMilli) && (l as Line).qtyMilli > 0;
const linesOf = (value: unknown): Line[] => {
  if (!Array.isArray(value) || value.length > 1000 || !value.every(isLine)) throw new Error('not the lines of a bill');
  return value.map(({ variantId, qtyMilli }) => ({ variantId, qtyMilli }));
};
const paymentsOf = (value: unknown): Payment[] => {
  if (!Array.isArray(value) || value.length > 10) throw new Error('not the payments of a bill');
  return value.map((p: Payment) => {
    if (!['cash', 'upi', 'card'].includes(p?.mode)) throw new Error('not a way to pay here');
    const tendered = p.mode === 'cash' && p.tenderedPaise !== undefined ? { tenderedPaise: p.tenderedPaise } : {};
    // The shop's printed QR: no one has seen the money in the bank yet (Offline-Sync §9).
    return { mode: p.mode, amountPaise: p.amountPaise, ...tendered, ...(p.mode === 'upi' ? { unverified: true } : {}) };
  });
};
const textOf = (value: unknown) => (typeof value === 'string' ? value.slice(0, 200) : '');
const langOf = (value: unknown): Lang => (isLang(value as string) ? (value as Lang) : 'en');
const todayInIndia = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

function answers(store: CounterStore): Record<keyof CounterBridge, (...args: unknown[]) => unknown> {
  const printer = printerAddress ? printerAt(printerAddress) : null;
  return {
    state: (): CounterState => ({
      counter: `${TERMINAL.branch}${TERMINAL.counter}`,
      roundToRupee: TERMINAL.roundToRupee,
      printer: printer !== null,
      waiting: store.counts().waiting,
      draft: ((store.draft() as Line[] | null) ?? []).flatMap((l) => {
        const found = store.byId(l.variantId);
        return found ? [{ item: itemOf(found), qtyMilli: l.qtyMilli }] : [];
      }),
    }),
    scan: (code) => {
      const found = store.byBarcode(textOf(code).trim());
      return found && itemOf(found);
    },
    search: (text) => store.search(textOf(text), 8).map(itemOf),
    draft: (lines) => store.saveDraft(linesOf(lines)),
    save: (sentLines, sentPayments): SaveResult => {
      const lines: BillLineInput[] = [];
      const payments = paymentsOf(sentPayments);
      for (const { variantId, qtyMilli } of linesOf(sentLines)) {
        const p = store.byId(variantId);
        if (!p) return { ok: false, problems: ['ITEM_GONE'] };
        const { ratePercent, cessPercent } = taxAsked(TERMINAL.shop.taxMode, p);
        lines.push({ variantId, name: p.name, nameTa: p.nameTa, unit: p.unit, hsnCode: p.hsnCode, qtyMilli, pricePaise: p.pricePaise, mrpPaise: p.mrpPaise, discountPaise: 0, ratePercent, cessPercent });
      }
      try {
        const saved = store.commit({ type: billTypeFor(TERMINAL.shop.taxMode, lines), billDate: todayInIndia(), lines, payments });
        return { ok: true, id: saved.id, number: saved.number, grandPaise: saved.grandPaise, waiting: store.counts().waiting };
      } catch (error) {
        if (error instanceof BillRefused) return { ok: false, problems: error.problems };
        // A full disk, a damaged file: there is no bill, and the person must know it.
        console.error(error);
        return { ok: false, problems: ['NOT_SAVED'] };
      }
    },
    receipt: (id, lang): ReceiptJob | null => {
      const bill = store.bill(id === null ? undefined : textOf(id));
      if (!bill) return null;
      const rows = receiptRows(bill, langOf(lang));
      return { billId: bill.id, number: bill.number, dots: PAPER[paper].dots, rows: isPlain(rows) ? null : rows };
    },
    print: async (id, lang, picture): Promise<boolean> => {
      const bill = store.bill(textOf(id));
      if (!printer || !bill) return false;
      try {
        // The drawer opens for the bill's first receipt, and only when there is cash to put in it.
        const options = { paper, openDrawer: bill.printed === 0 && bill.payments.some((p) => p.mode === 'cash') };
        await printer.send(picture instanceof Uint8Array ? printPicture(picture, options) : printText(receiptRows(bill, langOf(lang)), options));
        store.receiptPrinted(bill.id);
        return true;
      } catch (error) {
        console.error(error);
        return false;
      }
    },
  };
}

async function start() {
  const store = new CounterStore(path.join(app.getPath('userData'), 'counter.db'), TERMINAL);
  if (demo > 0 && store.productCount() === 0) store.putProducts((function* () { for (let i = 0; i < demo; i++) yield product(i); })());
  app.on('will-quit', () => store.close());

  protocol.handle('app', serve);
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  for (const [name, answer] of Object.entries(answers(store))) {
    ipcMain.handle(`counter:${name}`, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      // The whole beginning of the address: Node gives no origin for a scheme of our own.
      if (!event.senderFrame?.url.startsWith(`${ORIGIN}/`)) throw new Error('asked from outside the counter');
      return answer(...args);
    });
  }

  const window = new BrowserWindow({
    width: 1366, height: 768, minWidth: 1024, minHeight: 640, show: false, autoHideMenuBar: true, backgroundColor: '#f8fafc',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.once('ready-to-show', () => window.show());
  await window.loadURL(`${ORIGIN}/`);
}

// One counter, one program: a second start brings the first to the front.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => BrowserWindow.getAllWindows()[0]?.focus());
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(start).catch((error) => {
    console.error(error);
    app.exit(1);
  });
}
