import path from 'node:path';
import { isLang, type Lang } from '@webshopify-one/i18n';
import { BillRefused, CounterStore, PAPER, billTypeFor, isPlain, isWords, oneLine, printPicture, printText, receiptRows, taxAsked, testRows, type BillLineInput, type CounterProduct, type Paper, type Payment, type TaxMode, type Terminal } from '@webshopify-one/pos';
import { TEST_SHOP, product } from '@webshopify-one/pos/testing';
import type { Buyer, CounterBridge, CounterState, Item, Line, ReceiptJob, PrinterChoice, SaveResult, Setup } from './contract';
import { isAddress, printerAt } from './printer';
import { installedPrinters } from './windows-printer';

/**
 * The billing counter without a window: owns the store and the printer and answers the window's few questions. It knows
 * nothing of what the window runs in; Electron and Tauri both use it (ADR-002).
 *
 * This is the M01 benchmark build. The counter is not registered with a shop yet (M07): it has a fixed name and, with
 * `--demo=<n>`, made-up goods; the window and every receipt say so. The printer is chosen on the settings screen and kept in the
 * store; one named at the start goes before it: `--printer=tcp:192.168.1.50`, `--printer=file:/dev/usb/lp0`, `--paper=58`.
 */
export const given = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const demo = Number(given('demo') ?? 0);
const taxMode = (['composition', 'unregistered'] as TaxMode[]).find((m) => m === given('tax')) ?? 'regular';
const TERMINAL: Terminal = { branch: 'TST', counter: '1', roundToRupee: true, shop: { ...TEST_SHOP, taxMode, gstin: taxMode === 'unregistered' ? null : TEST_SHOP.gstin } };
const paperOf = (value: unknown): Paper => (Number(value) === 58 ? 58 : 80);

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
const buyerOf = (value: unknown): Buyer | null => {
  if (value === null || value === undefined) return null;
  const { name, address } = value as Partial<Buyer>;
  if (typeof name !== 'string' || typeof address !== 'string') throw new Error('not a buyer');
  const buyer = { name: oneLine(name), address: oneLine(address) };
  if (!isWords(buyer.name) || !isWords(buyer.address)) throw new Error('not a buyer');
  return buyer;
};
/** A draft of an older build is the lines alone. */
const draftOf = (kept: unknown): { lines: Line[]; buyer: Buyer | null } => (Array.isArray(kept) ? { lines: kept as Line[], buyer: null } : ((kept ?? { lines: [], buyer: null }) as { lines: Line[]; buyer: Buyer | null }));
const textOf = (value: unknown) => (typeof value === 'string' ? value.slice(0, 200) : '');
const langOf = (value: unknown): Lang => (isLang(value as string) ? (value as Lang) : 'en');
const todayInIndia = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

export type Answers = Record<keyof CounterBridge, (...args: unknown[]) => unknown>;

function answers(store: CounterStore): Answers {
  const kept = store.setting('printer') as PrinterChoice | null;
  let choice: PrinterChoice = given('printer') ? { address: given('printer') as string, paper: paperOf(given('paper')) } : { address: kept?.address ?? null, paper: paperOf(kept?.paper) };
  let printer = choice.address ? printerAt(choice.address) : null;
  const sent = async (work: () => Promise<void>): Promise<boolean> => {
    try {
      await work();
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  };
  return {
    state: (): CounterState => {
      const draft = draftOf(store.draft());
      return {
      counter: `${TERMINAL.branch}${TERMINAL.counter}`,
      roundToRupee: TERMINAL.roundToRupee,
      state: TERMINAL.shop.state,
      printer: printer !== null,
      waiting: store.counts().waiting,
      draft: draft.lines.flatMap((l) => {
        const found = store.byId(l.variantId);
        return found ? [{ item: itemOf(found), qtyMilli: l.qtyMilli }] : [];
      }),
      buyer: draft.buyer,
      };
    },
    scan: (code) => {
      const found = store.byBarcode(textOf(code).trim());
      return found && itemOf(found);
    },
    search: (text) => store.search(textOf(text), 8).map(itemOf),
    draft: (lines, buyer) => store.saveDraft({ lines: linesOf(lines), buyer: buyerOf(buyer) }),
    save: (sentLines, sentPayments, sentBuyer): SaveResult => {
      const buyer = buyerOf(sentBuyer);
      const { state, stateCode } = TERMINAL.shop;
      const lines: BillLineInput[] = [];
      const payments = paymentsOf(sentPayments);
      for (const { variantId, qtyMilli } of linesOf(sentLines)) {
        const p = store.byId(variantId);
        if (!p) return { ok: false, problems: ['ITEM_GONE'] };
        const { ratePercent, cessPercent } = taxAsked(TERMINAL.shop.taxMode, p);
        lines.push({ variantId, name: p.name, nameTa: p.nameTa, unit: p.unit, hsnCode: p.hsnCode, qtyMilli, pricePaise: p.pricePaise, mrpPaise: p.mrpPaise, discountPaise: 0, ratePercent, cessPercent });
      }
      try {
        const saved = store.commit({ type: billTypeFor(TERMINAL.shop.taxMode, lines), billDate: todayInIndia(), lines, payments, recipient: buyer && { ...buyer, state, stateCode } });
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
      return { billId: bill.id, number: bill.number, dots: PAPER[choice.paper].dots, rows: isPlain(rows) ? null : rows };
    },
    print: async (id, lang, picture): Promise<boolean> => {
      const bill = store.bill(textOf(id));
      const to = printer;
      if (!to || !bill) return false;
      return sent(async () => {
        // The drawer opens for the bill's first receipt, and only when there is cash to put in it.
        const options = { paper: choice.paper, openDrawer: bill.printed === 0 && bill.payments.some((p) => p.mode === 'cash') };
        await to.send(picture instanceof Uint8Array ? printPicture(picture, options) : printText(receiptRows(bill, langOf(lang)), options));
        store.receiptPrinted(bill.id);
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
}

/** Opens the store in a folder. Throws where another program has it open. */
export function openCounter(folder: string): { answers: Answers; close: () => void } {
  const store = new CounterStore(path.join(folder, 'counter.db'), TERMINAL);
  if (demo > 0 && store.productCount() === 0) store.putProducts((function* () { for (let i = 0; i < demo; i++) yield product(i); })());
  return { answers: answers(store), close: () => store.close() };
}
