import { createPrivateKey, generateKeyPairSync, randomUUID } from 'node:crypto';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { isGstin, stateName } from '@webshopify-one/tax';
import { isLang, type Lang } from '@webshopify-one/i18n';
import type { CounterBill, CounterCustomers, CounterHello, CounterPerson } from '@webshopify-one/contracts';
import { BillRefused, CounterStore, forEInvoice, ReturnRefused, billTotals, discounted, pullItems, push, tooMuchOff, overLimit, type KadanCustomer, type KeptBill, PAPER, billTypeFor, isPlain, isWords, oneLine, seal, printPicture, printText, receiptRows, sheetOf, taxAsked, testRows, type BillLineInput, type Off, type CounterProduct, type Paper, type Payment, type Place, type Recipient, type TaxMode, type Terminal } from '@webshopify-one/pos';
import { TEST_SHOP, product } from '@webshopify-one/pos/testing';
import { readAccount, writeAccount, type Account, type Vault } from './account';
import { Clock } from './clock';
import { SecondCopy } from './copy';
import { CloudRefused, cloudAt, isServer, register } from './cloud';
import { Customers } from './customers';
import type { AccountPayment, AccountResult, AccountState, AddResult, Buyer, ElsewhereResult, FoundBill, GiveBack, GiveBackResult, Held, JoinResult, CounterBridge, CounterState, Item, Line, Person, PinAnswer, PinResult, QuickKey, ReceiptJob, PrinterChoice, SaveResult, Setup, ShiftResult, ShiftView, SoldBill } from './contract';
import { QUICK_KEYS } from './contract';
import { People, mayApprove, type Guard } from './people';
import { isAddress, printerAt, type Printer } from './printer';
import { Voice } from './voice';
import { installedPrinters } from './windows-printer';

/**
 * The billing counter without a window: owns the store and the printer and answers the window's few questions. It knows
 * nothing of what the window runs in; Electron and Tauri both use it (ADR-002).
 *
 * A test build: the window and every receipt say so. Until it joins a shop with a one-time code (ADR-026) the counter has
 * a fixed name and, with `--demo=<n>`, made-up goods; from then on it has the shop's own, in a store of their own. The printer is chosen on the settings screen and kept in the
 * store; one named at the start goes before it: `--printer=tcp:192.168.1.50`, `--printer=file:/dev/usb/lp0`, `--paper=58`.
 */
export const given = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const taxMode = (['composition', 'unregistered'] as TaxMode[]).find((m) => m === given('tax')) ?? 'regular';
const TRIAL: Terminal = { branch: 'TST', counter: '1', roundToRupee: true, shop: { ...TEST_SHOP, taxMode, gstin: taxMode === 'unregistered' ? null : TEST_SHOP.gstin } };
const paperOf = (value: unknown): Paper => (Number(value) === 58 ? 58 : 80);

const SERVER = given('cloud') ?? 'https://one.webshopify.in';
/** How often the cloud is asked (Offline-Sync-Architecture §6); less often while it does not answer. */
const EVERY_MS = Number(given('every') ?? 30_000);
/** The cloud takes a megabyte at a time; a bill of ten lines is about four thousand letters. */
const AT_ONCE = { bills: 20, letters: 300_000 };
/** No manager allows more than an owner could (`bills.discount_percent`). */
const MOST_PERCENT = 90;
/** A scan may still be on its way to the screen: that long after the last one nothing changes under it. */
const AFTER_A_SCAN_MS = 3_000;
/** How long giving money back for a bill of this counter waits to hear of returns elsewhere. */
const PATIENCE_OWN_MS = 3_000;

/** What the cloud said of the shop as a bill writes it. A test build stays one: its receipts are no bills. */
const terminalOf = (h: CounterHello): Terminal => ({ branch: h.branchCode, counter: h.counterCode, roundToRupee: true, shop: { ...h.shop, phone: null, hsnDigits: h.turnover?.hsnDigits ?? 4, test: true } });
/** Without a counter's code or a State no bill could be numbered or taxed. */
const canOpen = (h: CounterHello | null): h is CounterHello => h !== null && !h.gaps.includes('COUNTER_CODE') && !h.gaps.includes('STATE');

const itemOf = (mode: TaxMode, p: CounterProduct): Item => taxAsked(mode, {
  variantId: p.variantId, name: p.name, nameTa: p.nameTa, unit: p.unit, hsnCode: p.hsnCode, pricePaise: p.pricePaise, mrpPaise: p.mrpPaise, ratePercent: p.ratePercent, cessPercent: p.cessPercent,
});
const isOff = (o: unknown): o is Off | null | undefined => {
  if (o === null || o === undefined) return true;
  const { percent, paise } = o as { percent?: unknown; paise?: unknown };
  return paise === undefined ? Number.isSafeInteger(percent) && (percent as number) > 0 && (percent as number) <= 10_000 : percent === undefined && Number.isSafeInteger(paise) && (paise as number) > 0;
};
const wholeOf = (o: unknown): Off | null => {
  if (!isOff(o)) throw new Error('not a discount');
  return o ?? null;
};
const isLine = (l: unknown): l is Line => typeof l === 'object' && l !== null && typeof (l as Line).variantId === 'string' && Number.isSafeInteger((l as Line).qtyMilli) && (l as Line).qtyMilli > 0 && isOff((l as Line).off);
const linesOf = (value: unknown): Line[] => {
  if (!Array.isArray(value) || value.length > 1000 || !value.every(isLine)) throw new Error('not the lines of a bill');
  return value.map(({ variantId, qtyMilli, off }) => ({ variantId, qtyMilli, ...(off ? { off } : {}) }));
};
const paymentsOf = (value: unknown): Payment[] => {
  if (!Array.isArray(value) || value.length > 10) throw new Error('not the payments of a bill');
  return value.map((p: Payment) => {
    if (!['cash', 'upi', 'card', 'kadan'].includes(p?.mode)) throw new Error('not a way to pay here');
    const tendered = p.mode === 'cash' && p.tenderedPaise !== undefined ? { tenderedPaise: p.tenderedPaise } : {};
    // The shop's printed QR: no one has seen the money in the bank yet (Offline-Sync §9).
    return { mode: p.mode, amountPaise: p.amountPaise, ...tendered, ...(p.mode === 'upi' ? { unverified: true } : {}) };
  });
};
const buyerOf = (value: unknown): Buyer | null => {
  if (value === null || value === undefined) return null;
  const { name, address, gstin, stateCode } = value as Partial<Buyer>;
  if (typeof name !== 'string' || typeof address !== 'string') throw new Error('not a buyer');
  if (gstin && !isGstin(gstin)) throw new Error('not a GSTIN');
  if (stateCode && stateName(stateCode) === null) throw new Error('not a State');
  const buyer: Buyer = { name: oneLine(name), address: oneLine(address), ...(gstin ? { gstin } : {}), ...(stateCode ? { stateCode } : {}) };
  if (!isWords(buyer.name) || !isWords(buyer.address)) throw new Error('not a buyer');
  return buyer;
};
interface Draft {
  lines: Line[];
  buyer: Buyer | null;
  whole: Off | null;
  /** Up to what discount a manager has allowed this bill, and who. */
  allowed: { percent: number; by: { id: string; name: string } } | null;
  customerId: string | null;
}
/** A draft of an older build is the lines alone, or has no discounts. */
const draftOf = (kept: unknown): Draft => ({ lines: [], buyer: null, whole: null, allowed: null, customerId: null, ...(Array.isArray(kept) ? { lines: kept as Line[] } : (kept as Draft | null)) });
const textOf = (value: unknown) => (typeof value === 'string' ? value.slice(0, 200) : '');
const langOf = (value: unknown): Lang => (isLang(value as string) ? (value as Lang) : 'en');
/** The PC's clock, and by how much a test sets it wrong. */
let setWrong = 0;
const now = () => Date.now() + setWrong;
const todayInIndia = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now());

export type Answers = Record<keyof CounterBridge, (...args: unknown[]) => unknown>;

export interface Around {
  vault?: Vault | null;
  /** Lets the person choose a folder in a window of the system: the counter's own window cannot name one. */
  askFolder?: () => Promise<string | null>;
  /** Puts the window's page on paper or into a file. */
  page?: { print(): Promise<boolean>; pdf(name: string): Promise<boolean> };
  /** Told to the cloud, and shown to the owner. */
  version?: string;
  /** How many made-up goods a counter without a shop has to try things with. */
  demo?: number;
  /** The folder with the recogniser's files, and the program that runs them (ADR-047). */
  voice?: { folder: string; program: string } | null;
  /** For tests: milliseconds the PC's clock is wrong by. */
  clock?: number;
}

/** Opens the counter in a folder. Throws where another program has its store open. Without a vault it cannot join a shop. */
export function openCounter(folder: string, { vault = null, askFolder = async () => null, page = { print: async () => false, pdf: async () => false }, version = 'dev', demo = 0, voice: heardBy = null, clock: wrongBy = 0 }: Around = {}): { answers: Answers; hears: () => boolean; close: () => void } {
  setWrong = wrongBy;
  let account: Account | null = readAccount(folder);
  let terminal: Terminal = TRIAL;
  const open = (): CounterStore => {
    const hello = account?.hello ?? null;
    if (account && canOpen(hello)) {
      terminal = terminalOf(hello);
      return new CounterStore(path.join(folder, `counter-${account.terminalId}.db`), terminal, todayInIndia);
    }
    terminal = TRIAL;
    const trial = new CounterStore(path.join(folder, 'counter.db'), TRIAL, todayInIndia);
    if (demo > 0 && trial.productCount() === 0) trial.putProducts((function* () { for (let i = 0; i < demo; i++) yield product(i); })());
    return trial;
  };
  let store = open();
  const voice = heardBy && new Voice(heardBy.folder, heardBy.program);

  // ---- the clock ----

  /** The latest moment that has passed: the last bill's, the cloud's when it was last heard, or this one, if a person says that the date is right. */
  const passes = (moment: number) => store.saveSetting('passed', moment);
  const clock = new Clock(now, () => Number(store.setting('passed') ?? 0));
  const wrongDay = () => ['wrong', 'behind'].includes(clock.fault()?.kind ?? '');

  // ---- who stands here ----

  let people: CounterPerson[] = [];
  /** Nobody is named by the counter itself: after a start it asks again. */
  let who: CounterPerson | null = null;
  /** There are people, and whoever stands here is to say which one they are. */
  let asks = false;
  const usePeople = (all: CounterPerson[]) => {
    people = all;
    asks = all.length > 0;
    // Suspended, moved to another branch, or with a new PIN: they are asked again.
    who = all.find((p) => p.id === who?.id && p.pin === who.pin) ?? null;
  };
  const openPeople = () => {
    if (!account?.people) return usePeople([]);
    try {
      usePeople(JSON.parse(vault?.open(account.people) ?? '') as CounterPerson[]);
    } catch (error) {
      // Not read, not opened: the cloud says it again as soon as it answers.
      console.error(String(error));
      usePeople([]);
      asks = true;
    }
  };
  openPeople();
  const pins = new People(() => people, { read: () => store.setting('pins') as Guard | null, write: (g) => store.saveSetting('pins', g) }, now);
  const pinResult = (answer: PinAnswer): PinResult => {
    const until = pins.shutUntil();
    return { answer, until: until === null ? null : new Date(until).toISOString() };
  };
  /** A counter that was removed makes no bills, and has to be reachable to become another one. */
  const locked = () => asks && who === null && !account?.removed;
  const plainPerson = ({ id, name, role }: CounterPerson): Person => ({ id, name, role });

  // ---- customers and what they owe ----

  /** Of the open store: a counter that becomes another shop's has other customers. The trial counter has only those it writes down. */
  const openCustomers = () => new Customers(path.join(folder, `customers-${account?.terminalId ?? 'trial'}.sealed`), account ? vault : null, () => store.ownKadan(), () => store.ownCustomers());
  let customers = openCustomers();
  /** A manager let this customer owe so much, for the bill being made. */
  let kadanAllowed: { customerId: string; owedPaise: number; by: { id: string; name: string } } | null = null;

  // ---- the second copy ----

  let copy: SecondCopy | null = null;
  const openCopy = () => {
    copy = null;
    const hello = account?.hello;
    if (!account?.copyTo || !vault || !canOpen(hello ?? null) || !hello?.rescueKey) return;
    const [id, cloudKey, counterKey] = [account.terminalId, hello.rescueKey, createPrivateKey({ key: Buffer.from(vault.open(account.key), 'base64'), format: 'der', type: 'pkcs8' })];
    const from = store;
    copy = new SecondCopy(account.copyTo, `${hello.branchCode}${hello.counterCode}`, (e) => seal({ key: e.key, type: e.type, body: e.body }, id, cloudKey, counterKey), () => from.waiting(100_000), () => from.counts().waiting === 0);
    void copy.all();
  };
  openCopy();

  async function copyTo(): Promise<boolean> {
    if (!account || !canOpen(account.hello)) return false;
    const chosen = await askFolder();
    if (!chosen || !account) return false;
    account = { ...account, copyTo: chosen };
    writeAccount(folder, account);
    openCopy();
    await (copy as SecondCopy | null)?.all();
    return (copy as SecondCopy | null)?.ok ?? false;
  }

  // ---- the line to the cloud ----

  let line: AccountState['line'] = 'offline';
  let lastScan = 0;
  let closed = false;
  const idle = () => draftOf(store.draft()).lines.length === 0 && performance.now() - lastScan > AFTER_A_SCAN_MS;
  /** Waits a while for a moment between two bills. */
  const quiet = async () => {
    for (let i = 0; i < 100 && !closed; i++) {
      if (idle()) return true;
      line = 'waiting';
      await pause(100);
    }
    return false;
  };

  async function sync(): Promise<void> {
    if (!account || !vault || closed) return;
    try {
      const cloud = cloudAt(account.server, vault.open(account.token), version);
      // Until the shop's details have come once, the open store is the trial's: its bills are nobody's and never leave.
      const own = canOpen(account.hello);
      const last = own ? store.lastDone() : null;
      const asked = now();
      const hello = await cloud.hello(last);
      if (closed) return;
      clock.heard(hello.now, asked);
      if (Number.isFinite(Date.parse(hello.now))) passes(Date.parse(hello.now));
      if (last && hello.hasLast === false) store.sendAgain();
      // Bills first: they wait for nothing, and nothing the cashier does is in their way.
      const sent = !own ? { online: true } : await push(store, (events) => cloud.send(events.map(({ key, type, body }) => ({ key, type, body }))), AT_ONCE.bills, AT_ONCE.letters);
      if (closed) return;
      if (own) void copy?.settled();
      // What came back of this counter's bills at another one: known from now on, with a line or without.
      if (own) store.heardOfReturns(hello.returnedElsewhere ?? []);
      if (!sent.online) throw new Error('the cloud took no more bills');
      const was = account.hello;
      const { people: named = [], ...shop } = hello;
      const opens = !canOpen(was) && canOpen(hello);
      // The number of a bill hangs on these two; a store keeps the ones it was made with.
      if (canOpen(was) && (hello.branchCode !== was.branchCode || hello.counterCode !== was.counterCode)) throw new Error('the cloud gives this counter another number');
      if (!(await quiet())) return;
      account = { ...account, hello: { ...shop, people: [] }, people: vault.seal(JSON.stringify(named)), removed: false };
      writeAccount(folder, account);
      usePeople(named);
      if (account.copyTo && was?.rescueKey !== hello.rescueKey) openCopy();
      if (opens) {
        store.close();
        store = open();
        customers = openCustomers();
        usePrinterOf(store);
        openCopy();
      } else if (canOpen(hello)) store.useShop(terminalOf(hello).shop);
      if (canOpen(hello)) {
        terminal.shop = terminalOf(hello).shop;
        store.setRates(hello.rates);
        if (!(await pullItems(store, cloud, quiet))) return;
        // Known before the question: whatever figure comes back has these in it.
        const arrived = store.arrivedKadan();
        const pages: CounterCustomers[] = [];
        let next: string | null = null;
        do {
          const page: CounterCustomers | null = await cloud.customers(customers.bookmark, next);
          if (!page || closed) break;
          pages.push(page);
          next = page.after;
        } while (next !== null);
        if (closed) return;
        if (pages.length > 0) {
          customers.apply(pages);
          store.kadanSeen(arrived);
        }
        store.saveSetting('upToDate', new Date(now()).toISOString());
      }
      line = 'ok';
    } catch (error) {
      if (closed) return;
      console.error(String(error));
      const refused = error instanceof CloudRefused && error.status === 401 ? error : null;
      // Removed by the owner is said in so many words, and then no more bills are made. Any other no may be the cloud's own
      // mistake, and a shop does not stand still for it.
      line = !refused ? 'offline' : refused.code === 'COUNTER_REMOVED' ? 'cutOff' : 'unknown';
      if (line === 'cutOff' && account && !account.removed) {
        account = { ...account, removed: true };
        writeAccount(folder, account);
      }
      // A stick that was pulled out or is back shows here, when bills wait.
      if (canOpen(account?.hello ?? null)) void copy?.settled();
    }
  }
  /** One at a time; whoever asks meanwhile gets the one under way. */
  let running: Promise<void> | null = null;
  const syncOnce = () => (running ??= sync().finally(() => (running = null)));
  let failures = 0;
  let timer: NodeJS.Timeout | undefined;
  const later = () => {
    if (closed) return;
    failures = line === 'ok' || line === 'waiting' ? 0 : Math.min(failures + 1, 4);
    timer = setTimeout(() => void syncOnce().finally(later), EVERY_MS * 2 ** failures);
  };
  /** A bill was saved: it goes at once, or right after what is under way. */
  let asked = false;
  const soon = () => {
    if (!account || !vault || asked) return;
    asked = true;
    void (running ?? Promise.resolve()).finally(() => {
      asked = false;
      if (!closed && line !== 'offline' && line !== 'cutOff' && line !== 'unknown') void syncOnce();
    });
  };
  if (account) void syncOnce().finally(later);

  async function join(typed: unknown): Promise<JoinResult> {
    const code = textOf(typed).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (account && !account.removed) return 'joined';
    if (!vault) return 'here';
    if (code.length !== 8) return 'code';
    if (draftOf(store.draft()).lines.length > 0) return 'bill';
    if (!isServer(SERVER)) throw new Error('not a server to trust with bills');
    // What is under way belongs to the counter this was, and ends first.
    clearTimeout(timer);
    await running;
    const before = account;
    // A removed counter's PC may become a new counter, once what it holds is safe elsewhere. Its store stays in its folder all the same.
    if (before && canOpen(before.hello) && store.counts().waiting > 0) {
      await copy?.all();
      if (!copy?.ok) return 'unsent';
    }
    const pair = generateKeyPairSync('ed25519');
    try {
      const { terminalId, deviceToken } = await register(SERVER, code, `ed25519:${pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')}`, version);
      account = { server: SERVER, terminalId, token: vault.seal(deviceToken), key: vault.seal(pair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')), hello: null };
      writeAccount(folder, account);
    } catch (error) {
      console.error(String(error));
      if (before) later();
      return error instanceof CloudRefused && error.status < 500 ? 'code' : 'offline';
    }
    copy = null;
    usePeople([]);
    if (before && canOpen(before.hello)) {
      store.close();
      store = open();
      customers = openCustomers();
      usePrinterOf(store);
    }
    lastScan = 0;
    line = 'offline';
    await syncOnce();
    later();
    return 'ok';
  }

  /** Null as well for a cloud that does not know the question. */
  const toBusinesses = () => {
    const said = account?.hello?.turnover;
    return said === null ? ('TURNOVER' as const) : said?.eInvoice ? ('E_INVOICE' as const) : null;
  };

  const accountState = (): AccountState | null => {
    if (!account) return null;
    const h = account.hello;
    const own = canOpen(h);
    return { shop: h?.shop.name ?? '', branch: h?.branchName ?? '', counter: h ? `${h.branchCode}${h.counterCode}` : '', items: own ? store.productCount() : 0, withoutRate: own ? store.withoutRate() : 0, gaps: h?.gaps ?? [], toBusinesses: toBusinesses(), last: own ? (store.setting('upToDate') as string | null) : null, refused: own ? store.counts().refused : 0, removed: account.removed === true, copy: account.copyTo ? { folder: account.copyTo, ok: copy?.ok ?? false } : null, line };
  };

  // ---- the printer ----
  let choice: PrinterChoice = { address: null, paper: 80 };
  let printer: Printer | null = null;
  function usePrinterOf(from: CounterStore): void {
    const kept = from.setting('printer') as PrinterChoice | null;
    // Chosen before the counter joined its shop: the printer is the same one.
    if (!kept && choice.address && !given('printer')) return from.saveSetting('printer', choice);
    choice = given('printer') ? { address: given('printer') as string, paper: paperOf(given('paper')) } : { address: kept?.address ?? null, paper: paperOf(kept?.paper) };
    printer = choice.address ? printerAt(choice.address) : null;
  }
  usePrinterOf(store);
  const sent = async (work: () => Promise<void>): Promise<boolean> => {
    try {
      await work();
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  };
  /** An item at today's price and tax, as a bill takes it. */
  const billLine = (p: CounterProduct, qtyMilli: number): BillLineInput => {
    const { ratePercent, cessPercent } = taxAsked(terminal.shop.taxMode, p);
    return { variantId: p.variantId, name: p.name, nameTa: p.nameTa, unit: p.unit, hsnCode: p.hsnCode, qtyMilli, pricePaise: p.pricePaise, mrpPaise: p.mrpPaise, discountPaise: 0, ratePercent, cessPercent };
  };
  /** What the owner allows; nothing where the cloud has not said it. A counter without a shop has something to try. */
  const discountPercent = () => (account ? (account.hello?.discountPercent ?? 0) : 10);

  /** The items of a bill as the store has them, and what is taken off each. Null: one of them is not sold any more. */
  const pricesOf = (lines: Line[]): { plain: BillLineInput[]; offs: Array<Off | null> } | null => {
    const found = lines.map((l) => ({ p: store.byId(l.variantId), l }));
    if (found.some(({ p }) => !p)) return null;
    return { plain: found.map(({ p, l }) => billLine(p as CounterProduct, l.qtyMilli)), offs: lines.map((l) => l.off ?? null) };
  };
  /** An approval goes with its bill, aside and back; an emptied bill has none. */
  const keptDraft = (lines: unknown, buyer: unknown, whole: unknown, customerId: unknown): Draft => {
    const draft = { lines: linesOf(lines), buyer: buyerOf(buyer), whole: wholeOf(whole) };
    if (draft.lines.length === 0) kadanAllowed = null;
    return { ...draft, customerId: draft.lines.length > 0 && customerId ? textOf(customerId) : null, allowed: draft.lines.length > 0 ? draftOf(store.draft()).allowed : null };
  };

  /** What keeps a bill or a credit note from being made, whatever is on it. */
  const billStands = () => {
    if (account?.removed) return 'REMOVED' as const;
    if (locked()) return 'LOCKED' as const;
    if (wrongDay()) return 'CLOCK' as const;
    // Bills of a shop without address or number would be none.
    if (account && (!canOpen(account.hello) || account.hello.gaps.length > 0)) return 'SHOP_GAPS' as const;
    return account?.hello?.shiftRequired && !store.shift() ? ('NO_SHIFT' as const) : null;
  };
  /** Who is on the bill, and the other State the goods go to, if they do. */
  const supplyTo = (buyer: Buyer | null): { recipient: Recipient | null; place: Place | null } => {
    if (!buyer) return { recipient: null, place: null };
    const { shop } = terminal;
    const to = buyer.stateCode ?? shop.stateCode;
    const lives = buyer.gstin ? buyer.gstin.slice(0, 2) : to;
    const named = (code: string) => ({ state: code === shop.stateCode ? shop.state : (stateName(code) ?? ''), stateCode: code });
    return { recipient: { name: buyer.name, address: buyer.address, ...named(lives), ...(buyer.gstin ? { gstin: buyer.gstin } : {}) }, place: to === shop.stateCode ? null : named(to) };
  };
  const by = () => who && { id: who.id, name: who.name };
  /** What keeps a bill from being made keeps the drawer's book from being written as well. */
  const shiftStands = (): ShiftResult | null => (locked() ? { ok: false, problem: 'LOCKED' } : wrongDay() ? { ok: false, problem: 'CLOCK' } : null);
  const cashOfWindow = (value: unknown): number => {
    if (!Number.isSafeInteger(value) || Math.abs(value as number) > 1_000_000_000) throw new Error('not an amount');
    return value as number;
  };
  const counted = (value: unknown): number => {
    if (cashOfWindow(value) < 0) throw new Error('not an amount in a drawer');
    return value as number;
  };
  /** A reason in words; null where there is none. */
  const reasonOf = (value: unknown): string | null => {
    const text = oneLine(textOf(value));
    return isWords(text) ? text : null;
  };

  /** What the window asks to take back, read strictly: it names lines and quantities, never an amount. */
  const giveBackOf = (value: unknown): GiveBack => {
    const { billId, lines, mode, reason, restock, buyer } = (value ?? {}) as Partial<GiveBack>;
    if (!Array.isArray(lines) || lines.length > 1000 || !lines.every((l) => Number.isSafeInteger(l?.lineNo) && Number.isSafeInteger(l?.qtyMilli)) || !['cash', 'upi', 'card', 'kadan'].includes(mode as string) || typeof restock !== 'boolean') throw new Error('not goods that come back');
    return { billId: textOf(billId), lines: lines.map(({ lineNo, qtyMilli }) => ({ lineNo, qtyMilli })), mode: mode as GiveBack['mode'], reason: reasonOf(reason) ?? '', restock, buyer: buyerOf(buyer) };
  };

  // ---- bills of other counters, for goods that come back (ADR-042) ----

  /** As the cloud gave them last. */
  const elsewhere = new Map<string, CounterBill>();
  const cloudNow = () => (account && vault && !account.removed && canOpen(account.hello) ? cloudAt(account.server, vault.open(account.token), version) : null);
  /** Notes what came back of these bills, and gives those that are not this counter's own. A trial's bills and a shop's are not mixed. */
  const heard = (bills: CounterBill[]): CounterBill[] => {
    const alike = bills.filter((b) => (b.shop.test === true) === (terminal.shop.test === true));
    store.heardOfReturns(alike.flatMap((b) => b.returns));
    const others = alike.filter((b) => !store.bill(b.id));
    for (const b of others) elsewhere.set(b.id, b);
    return others;
  };
  const keptOf = (b: CounterBill): KeptBill => ({ ...b, payments: [], printed: 0, customer: b.customer && { ...b.customer, owedPaise: 0 } });

  const quickKeys = (): QuickKey[] => {
    const kept = store.setting('quickKeys');
    return (Array.isArray(kept) ? (kept as string[]) : []).map((variantId) => {
      const found = store.byId(variantId);
      return { variantId, item: found && itemOf(terminal.shop.taxMode, found) };
    });
  };

  const answers: Answers = {
    sheet: (id, lang) => {
      const doc = store.document(id === null ? undefined : textOf(id));
      return doc && doc.type !== 'R' ? sheetOf(doc, langOf(lang)) : null;
    },
    printPage: () => page.print(),
    // The name becomes a file's: letters, figures and dashes.
    savePdf: (name) => page.pdf(textOf(name).replace(/[^A-Za-z0-9-]+/g, '-') || 'bill'),
    business: (gstin) => {
      const code = textOf(gstin);
      if (!isGstin(code)) return null;
      const known = customers.byGstin(code);
      return known?.address ? { name: known.name, address: known.address } : store.buyerByGstin(code);
    },
    findCustomers: (text): KadanCustomer[] => customers.find(textOf(text), 8),
    addCustomer: (typedName, typedPhone): AddResult => {
      if (locked()) return { ok: false, problem: 'LOCKED' };
      const name = oneLine(textOf(typedName));
      if (!isWords(name) || name.length > 160) return { ok: false, problem: 'NAME' };
      const digits = textOf(typedPhone).replace(/[\s().-]/g, '').replace(/^(\+?91|0)(?=[6-9]\d{9}$)/, '');
      if (digits && !/^[6-9]\d{9}$/.test(digits)) return { ok: false, problem: 'PHONE' };
      const other = digits ? customers.byPhone(digits) : null;
      if (other) return { ok: false, problem: 'TAKEN', customer: other };
      // Where managers allow things, kadan for someone new is one of them until the owner sets a limit.
      const customer = { id: randomUUID(), name, nameTa: null, phone: digits || null, address: null, limitPaise: people.some(mayApprove) ? 0 : null };
      store.addCustomer(customer, by(), new Date(now()));
      soon();
      return { ok: true, customer: { ...customer, balancePaise: 0 } };
    },
    allowKadan: async (id, pin, customerId, owed): Promise<PinResult> => {
      const person = people.find((p) => p.id === id);
      const customer = customers.byId(textOf(customerId));
      if (locked() || !customer || !Number.isSafeInteger(owed) || (person && !mayApprove(person))) throw new Error('nothing that can be allowed');
      const answer = await pins.check(id, pin);
      if (answer === 'ok' && person) kadanAllowed = { customerId: customer.id, owedPaise: owed as number, by: { id: person.id, name: person.name } };
      return pinResult(answer);
    },
    receive: (sent): AccountResult => {
      const { customerId, amountPaise, mode } = (sent ?? {}) as Partial<AccountPayment>;
      if (!Number.isSafeInteger(amountPaise) || (amountPaise as number) <= 0 || (amountPaise as number) > 1_000_000_000 || !['cash', 'upi', 'card'].includes(mode as string)) throw new Error('not a payment');
      const stands = billStands();
      if (stands) return { ok: false, problem: stands };
      const customer = customers.byId(textOf(customerId));
      if (!customer) return { ok: false, problem: 'CUSTOMER' };
      const owedPaise = customer.balancePaise - (amountPaise as number);
      const maker = by();
      try {
        const receipt = store.receiveKadan({ customer: { id: customer.id, name: customer.name, nameTa: customer.nameTa, owedPaise }, amountPaise: amountPaise as number, mode: mode as AccountPayment['mode'] }, todayInIndia(), new Date(now()), maker ? { by: maker } : {});
        passes(now());
        const message = copy && store.message(receipt.id, 'KadanReceived');
        if (message) void copy?.add(message);
        soon();
        return { ok: true, id: receipt.id, number: receipt.number, owedPaise };
      } catch (error) {
        console.error(error);
        return { ok: false, problem: 'NOT_SAVED' };
      }
    },
    findBills: (text): FoundBill[] => store.findBills(textOf(text)),
    soldBill: (id): SoldBill | null => {
      const own = store.bill(textOf(id));
      const other = own ? null : elsewhere.get(textOf(id));
      const b = own ?? (other ? keptOf(other) : null);
      return b && { id: b.id, number: b.number, createdAt: b.createdAt, grandPaise: b.grandPaise, lines: b.lines, returned: store.returned(b.id), buyer: b.recipient && { name: b.recipient.name, address: b.recipient.address }, onAccount: b.customer && { id: b.customer.id, name: b.customer.name, nameTa: b.customer.nameTa }, buyerNeeded: terminal.shop.taxMode !== 'unregistered', elsewhere: other ? { counter: other.counter, silentSince: other.silentSince } : null };
    },
    askElsewhere: async (text): Promise<ElsewhereResult> => {
      const part = textOf(text).toUpperCase().replace(/[^A-Z0-9/]/g, '');
      const cloud = cloudNow();
      if (!cloud) return { ok: false, problem: 'OFFLINE' };
      if (part.length < 4 || part.length > 16) return { ok: true, found: [] };
      try {
        const { bills } = await cloud.bills(part);
        return { ok: true, found: heard(bills).map((b) => ({ id: b.id, number: b.number, createdAt: b.createdAt, grandPaise: b.grandPaise, buyer: b.recipient?.name ?? null, counter: b.counter, silentSince: b.silentSince })) };
      } catch (error) {
        console.error(String(error));
        return { ok: false, problem: 'OFFLINE' };
      }
    },
    giveBack: async (sent, approver): Promise<GiveBackResult> => {
      const r = giveBackOf(sent);
      const stands = billStands();
      if (stands) return { ok: false, problem: stands };
      let approvedBy: { id: string; name: string } | null = null;
      if (people.some(mayApprove)) {
        const { id, pin } = (approver ?? {}) as { id?: unknown; pin?: unknown };
        const person = people.find((p) => p.id === id);
        if (!person || !mayApprove(person)) return { ok: false, problem: 'APPROVER' };
        const answer = await pins.check(id, pin);
        if (answer !== 'ok') return { ok: false, problem: 'PIN', pin: pinResult(answer) };
        // While the PIN was looked at the counter may have been locked.
        if (locked()) return { ok: false, problem: 'LOCKED' };
        approvedBy = { id: person.id, name: person.name };
      }
      const business = toBusinesses();
      const own = store.bill(r.billId);
      const number = own?.number ?? elsewhere.get(r.billId)?.number;
      if (!number) return { ok: false, problem: 'BILL_GONE' };
      // Asked once more now that the money goes out: goods may have come back somewhere else a moment ago. For a bill of this
      // counter a slow line, or none, is no reason to wait; one of another counter is only known from the cloud.
      const cloud = cloudNow();
      const fresh = cloud && (await Promise.race([cloud.bills(number).then(({ bills }) => bills, () => null), ...(own ? [pause(PATIENCE_OWN_MS).then(() => null)] : [])]));
      if (fresh) heard(fresh);
      if (!own && !fresh) return { ok: false, problem: 'OFFLINE' };
      const other = own ? null : elsewhere.get(r.billId);
      if (!own && !other) return { ok: false, problem: 'BILL_GONE' };
      const of = own ?? (other as CounterBill);
      if (business && forEInvoice(of.recipient, of.lines.filter((_, i) => r.lines.some((l) => l.lineNo === i + 1)))) return { ok: false, problem: business };
      const stops = billStands();
      if (stops) return { ok: false, problem: stops };
      // The buyer as the bill has them, registration and State included; only name and address may be written anew.
      const { state, stateCode } = terminal.shop;
      const named = (own ?? other)?.recipient ?? { state, stateCode };
      const maker = by();
      try {
        const note = store.takeBack({ ...r, recipient: r.buyer && { ...named, name: r.buyer.name, address: r.buyer.address } }, todayInIndia(), new Date(now()), { ...(maker ? { by: maker } : {}), ...(approvedBy ? { approvedBy } : {}) }, other ? keptOf(other) : null);
        passes(now());
        const message = copy && store.message(note.id, 'CreditNoteCreated');
        if (message) void copy?.add(message);
        soon();
        return { ok: true, id: note.id, number: note.number, grandPaise: note.grandPaise };
      } catch (error) {
        if (error instanceof ReturnRefused) return { ok: false, problem: error.problem };
        console.error(error);
        return { ok: false, problem: 'NOT_SAVED' };
      }
    },
    shift: (): ShiftView => ({ open: store.shift(), last: store.lastShift() }),
    openShift: (cash): ShiftResult => {
      const stands = shiftStands();
      if (stands) return stands;
      if (store.shift()) return { ok: false, problem: 'STATE' };
      store.openShift(counted(cash), by(), new Date(now()));
      return { ok: true };
    },
    moveCash: (amount, reason): ShiftResult => {
      const stands = shiftStands();
      if (stands) return stands;
      const why = reasonOf(reason);
      if (!why) return { ok: false, problem: 'REASON' };
      return store.moveCash(cashOfWindow(amount), why, by(), new Date(now())) ? { ok: true } : { ok: false, problem: 'STATE' };
    },
    closeShift: (cash, reason): ShiftResult => {
      const stands = shiftStands();
      if (stands) return stands;
      const closed = store.closeShift(counted(cash), reasonOf(reason), by(), new Date(now()));
      if (!closed) return { ok: false, problem: 'STATE' };
      if (!('report' in closed)) return { ok: false, problem: 'DIFFERS', expectedPaise: closed.expectedPaise };
      const message = copy && store.message(closed.report.id, 'ShiftClosed');
      if (message) void copy?.add(message);
      soon();
      return { ok: true };
    },
    unlock: async (id, pin): Promise<PinResult> => {
      const answer = await pins.check(id, pin);
      if (answer === 'ok') who = people.find((p) => p.id === id) ?? null;
      return pinResult(answer);
    },
    lock: (): void => {
      who = null;
    },
    approve: async (id, pin, lines, buyer, whole, customerId): Promise<PinResult> => {
      const draft = keptDraft(lines, buyer, whole, customerId);
      const priced = pricesOf(draft.lines);
      let percent = Math.ceil(discountPercent());
      while (priced && percent <= MOST_PERCENT && tooMuchOff(priced.plain, priced.offs, draft.whole, percent)) percent++;
      const by = people.find((p) => p.id === id);
      if (locked() || !priced || percent > MOST_PERCENT || (by && !mayApprove(by))) throw new Error('nothing that can be allowed');
      const answer = await pins.check(id, pin);
      if (answer === 'ok' && by) store.saveDraft({ ...draft, allowed: { percent, by: { id: by.id, name: by.name } } } satisfies Draft);
      return pinResult(answer);
    },
    join,
    copyTo,
    dateIsRight: (): void => {
      // Against the cloud's word a person's does not count.
      if (clock.fault()?.kind === 'behind') passes(now());
    },
    refresh: () => syncOnce(),
    state: (): CounterState => {
      const draft = draftOf(store.draft());
      return {
      account: accountState(),
      clock: clock.fault(),
      counter: `${terminal.branch}${terminal.counter}`,
      roundToRupee: terminal.roundToRupee,
      state: terminal.shop.state,
      stateCode: terminal.shop.stateCode,
      taxMode: terminal.shop.taxMode,
      discountPercent: discountPercent(),
      held: store.heldCount(),
      allowedPercent: draft.allowed?.percent ?? 0,
      customer: draft.customerId ? customers.byId(draft.customerId) : null,
      people: people.map(plainPerson),
      who: who && plainPerson(who),
      locked: locked(),
      lockMinutes: account?.hello?.lockMinutes ?? 10,
      shiftSince: store.shift()?.openedAt ?? null,
      shiftRequired: account?.hello?.shiftRequired === true,
      voice: voice?.ready === true,
      printer: printer !== null,
      waiting: store.counts().waiting,
      draft: draft.lines.flatMap((l) => {
        const found = store.byId(l.variantId);
        return found ? [{ item: itemOf(terminal.shop.taxMode, found), qtyMilli: l.qtyMilli, off: l.off ?? null }] : [];
      }),
      buyer: draft.buyer,
      whole: draft.whole,
      };
    },
    scan: (code) => {
      lastScan = performance.now();
      const found = store.byBarcode(textOf(code).trim());
      return found && itemOf(terminal.shop.taxMode, found);
    },
    search: (text) => {
      lastScan = performance.now();
      return store.search(textOf(text), 8).map((p) => itemOf(terminal.shop.taxMode, p));
    },
    hear: async (pcm) => {
      const from = store;
      const heard = await (voice?.hear(pcm, `${account?.terminalId ?? ''}:${from.namesVersion()}`, () => from.names()) ?? null);
      // Another shop's store since: its items are other ones.
      return heard && from === store ? { said: heard.said, items: heard.ids.flatMap((id) => store.byId(id) ?? []).map((p) => itemOf(terminal.shop.taxMode, p)) } : null;
    },
    quickKeys: () => quickKeys(),
    setQuickKeys: (ids) => {
      const wanted: unknown[] = Array.isArray(ids) ? ids : [];
      if (locked() || !Array.isArray(ids) || wanted.length > QUICK_KEYS || new Set(wanted).size !== wanted.length || !wanted.every((id) => typeof id === 'string' && id.length <= 60)) throw new Error('not the keys of a counter');
      store.saveSetting('quickKeys', wanted);
      return quickKeys();
    },
    draft: (lines, buyer, whole, customerId) => store.saveDraft(keptDraft(lines, buyer, whole, customerId)),
    hold: (lines, buyer, whole, customerId): void => {
      const draft = keptDraft(lines, buyer, whole, customerId);
      kadanAllowed = null;
      if (draft.lines.length === 0) throw new Error('nothing to put aside');
      store.hold(draft, new Date(now()));
    },
    held: (): Held[] =>
      store.held().map(({ id, at, draft }) => {
        const d = draftOf(draft);
        const there = d.lines.flatMap((l) => {
          const p = store.byId(l.variantId);
          return p ? [{ line: billLine(p, l.qtyMilli), off: l.off ?? null }] : [];
        });
        const first = there[0]?.line;
        return { id, at, lines: d.lines.length, totalPaise: billTotals(discounted(there.map((x) => x.line), there.map((x) => x.off), d.whole), terminal.roundToRupee).grandPaise, who: d.buyer ? { name: d.buyer.name, nameTa: null } : { name: first?.name ?? '', nameTa: first?.nameTa ?? null } };
      }),
    resume: (id): boolean => draftOf(store.draft()).lines.length === 0 && store.resume(textOf(id)) !== null,
    save: (sentLines, sentPayments, sentBuyer, sentWhole, customerId, over): SaveResult => {
      const buyer = buyerOf(sentBuyer);
      const stands = billStands();
      if (stands) return { ok: false, problems: [stands] };
      const { recipient, place } = supplyTo(buyer);
      const whole = wholeOf(sentWhole);
      const payments = paymentsOf(sentPayments);
      const priced = pricesOf(linesOf(sentLines));
      if (!priced) return { ok: false, problems: ['ITEM_GONE'] };
      const { plain, offs } = priced;
      const beyond = tooMuchOff(plain, offs, whole, discountPercent());
      const allowed = beyond ? draftOf(store.draft()).allowed : null;
      if (beyond && (!allowed || tooMuchOff(plain, offs, whole, allowed.percent))) return { ok: false, problems: ['DISCOUNT_LIMIT'] };
      const lines = discounted(plain, offs, whole);
      const business = toBusinesses();
      if (business && forEInvoice(recipient, lines)) return { ok: false, problems: [business] };
      const kadan = payments.reduce((n, p) => n + (p.mode === 'kadan' ? p.amountPaise : 0), 0);
      const customer = customerId ? customers.byId(textOf(customerId)) : null;
      if (kadan > 0 && !customer) return { ok: false, problems: ['CUSTOMER'] };
      const owedPaise = (customer?.balancePaise ?? 0) + kadan;
      const beyondLimit = customer !== null && overLimit(customer.limitPaise, customer.balancePaise, kadan);
      const kadanBy = beyondLimit && kadanAllowed?.customerId === customer?.id && (kadanAllowed?.owedPaise ?? 0) >= owedPaise ? kadanAllowed?.by : undefined;
      if (beyondLimit && !kadanBy && (people.some(mayApprove) || over !== true)) return { ok: false, problems: ['KADAN_LIMIT'] };
      try {
        const saved = store.commit({ type: billTypeFor(terminal.shop.taxMode, lines), billDate: todayInIndia(), lines, payments, recipient, place }, new Date(now()), { ...(who ? { by: { id: who.id, name: who.name } } : {}), ...(allowed ? { approvedBy: allowed.by } : kadanBy ? { approvedBy: kadanBy } : {}) }, customer && kadan > 0 ? { id: customer.id, name: customer.name, nameTa: customer.nameTa, owedPaise } : null);
        kadanAllowed = null;
        passes(now());
        const message = copy && store.message(saved.id);
        if (message) void copy?.add(message);
        soon();
        return { ok: true, id: saved.id, number: saved.number, grandPaise: saved.grandPaise, waiting: store.counts().waiting };
      } catch (error) {
        if (error instanceof BillRefused) return { ok: false, problems: error.problems };
        // A full disk, a damaged file: there is no bill, and the person must know it.
        console.error(error);
        return { ok: false, problems: ['NOT_SAVED'] };
      }
    },
    receipt: (id, lang): ReceiptJob | null => {
      const bill = store.document(id === null ? undefined : textOf(id));
      if (!bill) return null;
      const rows = receiptRows(bill, langOf(lang));
      return { billId: bill.id, number: bill.number, dots: PAPER[choice.paper].dots, rows: isPlain(rows) ? null : rows };
    },
    print: async (id, lang, picture): Promise<boolean> => {
      const bill = store.document(textOf(id));
      const to = printer;
      if (!to || !bill) return false;
      return sent(async () => {
        // The drawer opens for the bill's first receipt, and only when there is cash to put in it.
        const options = { paper: choice.paper, openDrawer: bill.printed === 0 && (bill.type === 'C' || bill.type === 'R' ? bill.mode === 'cash' : bill.payments.some((p) => p.mode === 'cash')) };
        await to.send(picture instanceof Uint8Array ? printPicture(picture, options) : printText(receiptRows(bill, langOf(lang)), options));
        store.receiptPrinted(bill.id, new Date(now()));
      });
    },
    setup: async (): Promise<Setup> => ({
      printer: choice,
      installed: await installedPrinters().catch((error) => {
        console.error(error);
        return null;
      }),
    }),
    usePrinter: (value): boolean => {
      const { address, paper } = (value ?? {}) as Partial<PrinterChoice>;
      if (address !== null && (typeof address !== 'string' || !isAddress(address))) return false;
      choice = { address, paper: paperOf(paper) };
      store.saveSetting('printer', choice);
      printer = address === null ? null : printerAt(address);
      return true;
    },
    testPage: (lang) => {
      const rows = testRows(langOf(lang), choice.paper);
      return { dots: PAPER[choice.paper].dots, rows: isPlain(rows) ? null : rows };
    },
    printTest: async (lang, picture): Promise<boolean> => {
      const to = printer;
      if (!to) return false;
      const options = { paper: choice.paper, openDrawer: false };
      return sent(() => to.send(picture instanceof Uint8Array ? printPicture(picture, options) : printText(testRows(langOf(lang), choice.paper), options)));
    },
  };

  return {
    answers,
    hears: () => voice?.ready === true,
    close: () => {
      closed = true;
      voice?.close();
      clearTimeout(timer);
      store.close();
    },
  };
}
