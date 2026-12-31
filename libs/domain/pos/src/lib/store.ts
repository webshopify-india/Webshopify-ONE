import type { CounterItem, CounterRate } from '@webshopify-one/contracts';
import { rateOn } from '@webshopify-one/tax';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { billNumber, billProblems, billTotals, documentProblems, financialYear, type BillLine, type BillLineInput, type BillProblem, type BillTotals, type BillType, type Payment, type Place, type Recipient, type Shop } from './bill';
import { creditOf, returnProblem, type CreditNote, type RefundMode, type ReturnProblem, type ReturnedLine } from './credit';
import type { BillCustomer, KadanReceipt, NewCustomer } from './kadan';
import { expectedPaise, type CashMove, type OpenShift, type Person, type ShiftReport } from './shift';
import { ulid } from './ulid';

export interface Terminal {
  branch: string;
  counter: string;
  roundToRupee: boolean;
  shop: Shop;
}

export interface CounterProduct {
  variantId: string;
  name: string;
  nameTa: string | null;
  hsnCode: string | null;
  unit: string;
  pricePaise: number;
  mrpPaise: number | null;
  ratePercent: number;
  cessPercent: number;
  barcodes: string[];
}

export interface NewBill {
  type: BillType;
  /** The day of the bill, YYYY-MM-DD: it decides the financial year, not the clock of the machine. */
  billDate: string;
  lines: BillLineInput[];
  payments: Payment[];
  recipient?: Recipient | null;
  /** The other State the goods are supplied in: the tax is IGST. */
  place?: Place | null;
}

export interface SavedBill extends BillTotals {
  id: string;
  number: string;
  type: BillType;
  billDate: string;
  createdAt: string;
  payments: Payment[];
  recipient: Recipient | null;
  /** Null: supplied in the shop's own State. */
  place: Place | null;
}

/** A bill with the shop as it was that day: all a receipt needs, today or in a year. */
export interface KeptBill extends SavedBill {
  shop: Shop;
  /** On whose account it is, whole or in part. */
  customer: BillCustomer | null;
  /** How often its receipt has gone to the printer. */
  printed: number;
}

/** Who made a bill, and who allowed what the counter may not give by itself. */
export interface BillPeople {
  by?: Person | null;
  approvedBy?: Person | null;
}

/** One message to the cloud. The key is the same however often it is sent. */
export type OutboxEvent = { seq: number; key: string } & (
  /** With the shop as the receipt names it: the cloud keeps the shop's own copy of the document. */
  | { type: 'BillCreated'; body: SavedBill & { shop: Shop; shiftId?: string; customer?: BillCustomer } & BillPeople }
  | { type: 'KadanReceived'; body: KadanReceipt & { shiftId?: string } & BillPeople }
  | { type: 'CustomerCreated'; body: NewCustomer }
  | { type: 'CreditNoteCreated'; body: CreditNote & { shop: Shop; shiftId?: string } & BillPeople }
  /** Goes after the bills and credit notes of the shift. */
  | { type: 'ShiftClosed'; body: ShiftReport }
);

/** A credit note with the shop as it was that day. */
export interface KeptCredit extends CreditNote {
  shop: Shop;
  printed: number;
}

/** A payment on an account, with the shop as it was that day. */
export interface KeptReceipt extends KadanReceipt {
  shop: Shop;
  printed: number;
}

export interface NewReturn {
  billId: string;
  lines: ReturnedLine[];
  mode: RefundMode;
  reason: string;
  restock: boolean;
  recipient: Recipient | null;
}

export class ReturnRefused extends Error {
  constructor(readonly problem: ReturnProblem) {
    super(`the goods cannot be taken back: ${problem}`);
  }
}

export class BillRefused extends Error {
  constructor(readonly problems: BillProblem[]) {
    super(`the bill cannot be saved: ${problems.join(', ')}`);
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS product (
  variant_id TEXT PRIMARY KEY, name TEXT NOT NULL, name_ta TEXT, hsn TEXT, unit TEXT NOT NULL, price INTEGER NOT NULL, mrp INTEGER,
  rate REAL NOT NULL, cess REAL NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS barcode (code TEXT PRIMARY KEY, variant_id TEXT NOT NULL REFERENCES product (variant_id)) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS barcode_variant ON barcode (variant_id);
-- Vowel signs of Tamil are marks, not letters: without M* a Tamil word is cut to pieces at each of them.
CREATE VIRTUAL TABLE IF NOT EXISTS product_text USING fts5 (variant_id UNINDEXED, name, name_ta, tokenize = "unicode61 remove_diacritics 0 categories 'L* N* M* Co'", prefix = '2 3');
CREATE TABLE IF NOT EXISTS series (type TEXT NOT NULL, fy TEXT NOT NULL, last INTEGER NOT NULL, PRIMARY KEY (type, fy)) STRICT;
CREATE TABLE IF NOT EXISTS shop (id INTEGER PRIMARY KEY, body TEXT NOT NULL UNIQUE) STRICT;
CREATE TABLE IF NOT EXISTS bill (
  id TEXT PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shop (id), recipient TEXT, number TEXT NOT NULL UNIQUE, type TEXT NOT NULL, fy TEXT NOT NULL, sequence INTEGER NOT NULL, bill_date TEXT NOT NULL,
  created_at TEXT NOT NULL, taxable INTEGER NOT NULL, cgst INTEGER NOT NULL, sgst INTEGER NOT NULL, cess INTEGER NOT NULL, round_off INTEGER NOT NULL, grand INTEGER NOT NULL, shift_id TEXT, customer TEXT, place TEXT,
  UNIQUE (type, fy, sequence), CHECK (taxable + cgst + sgst + cess + round_off = grand)
) STRICT;
-- Where the bill has a place, its goods went to another State, and the figures in cgst are IGST, those in sgst nothing: a
-- store made before there was IGST needs no other tables for it.
CREATE TABLE IF NOT EXISTS bill_line (
  bill_id TEXT NOT NULL REFERENCES bill (id), line_no INTEGER NOT NULL, variant_id TEXT NOT NULL, name TEXT NOT NULL, name_ta TEXT, unit TEXT NOT NULL, hsn TEXT, qty_milli INTEGER NOT NULL, price INTEGER NOT NULL,
  mrp INTEGER, discount INTEGER NOT NULL, rate REAL NOT NULL, cess_rate REAL NOT NULL, taxable INTEGER NOT NULL, cgst INTEGER NOT NULL, sgst INTEGER NOT NULL, cess INTEGER NOT NULL, total INTEGER NOT NULL,
  PRIMARY KEY (bill_id, line_no), CHECK (taxable + cgst + sgst + cess = total)
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS bill_payment (
  bill_id TEXT NOT NULL REFERENCES bill (id), line_no INTEGER NOT NULL, mode TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), tendered INTEGER CHECK (tendered >= amount), unverified INTEGER NOT NULL,
  PRIMARY KEY (bill_id, line_no)
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS receipt_print (bill_id TEXT NOT NULL REFERENCES bill (id), at TEXT NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS receipt_print_bill ON receipt_print (bill_id);
CREATE TABLE IF NOT EXISTS outbox (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, type TEXT NOT NULL, body TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'done', 'refused')), reason TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS outbox_waiting ON outbox (seq) WHERE state = 'waiting';
CREATE TABLE IF NOT EXISTS draft (one INTEGER PRIMARY KEY CHECK (one = 1), body TEXT NOT NULL) STRICT;
-- Rates by class and day: an item from the cloud names its class, and the day says the rate.
CREATE TABLE IF NOT EXISTS tax_rate (class TEXT NOT NULL, rate REAL NOT NULL, cess REAL NOT NULL, from_day TEXT NOT NULL, to_day TEXT) STRICT;
CREATE TABLE IF NOT EXISTS setting (name TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT, WITHOUT ROWID;
-- Bills put aside for a while: a buyer went to fetch something. They have no number yet.
CREATE TABLE IF NOT EXISTS held (id TEXT PRIMARY KEY, at TEXT NOT NULL, body TEXT NOT NULL) STRICT;
-- One drawer, one open shift at a time. The report is written when it is closed, and then nothing of it changes.
CREATE TABLE IF NOT EXISTS shift (id TEXT PRIMARY KEY, opened_at TEXT NOT NULL, opened_by TEXT, opening INTEGER NOT NULL CHECK (opening >= 0), first_count INTEGER, report TEXT) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS shift_open ON shift ((1)) WHERE report IS NULL;
CREATE TABLE IF NOT EXISTS cash_move (id INTEGER PRIMARY KEY, shift_id TEXT NOT NULL REFERENCES shift (id), at TEXT NOT NULL, by TEXT, amount INTEGER NOT NULL CHECK (amount <> 0), reason TEXT NOT NULL) STRICT;
CREATE TRIGGER IF NOT EXISTS shift_closed BEFORE UPDATE ON shift WHEN OLD.report IS NOT NULL BEGIN SELECT RAISE(ABORT, 'a closed shift is final'); END;
CREATE TRIGGER IF NOT EXISTS shift_no_delete BEFORE DELETE ON shift BEGIN SELECT RAISE(ABORT, 'a shift is final'); END;
${['UPDATE', 'DELETE'].map((what) => `CREATE TRIGGER IF NOT EXISTS cash_move_no_${what.toLowerCase()} BEFORE ${what} ON cash_move BEGIN SELECT RAISE(ABORT, 'money moved stays written'); END;`).join('\n')}
-- Goods that came back. The bill is not touched; how much of a line came back is the sum of these.
-- The bill may be one of another counter, which is in the cloud and not here (ADR-042).
CREATE TABLE IF NOT EXISTS credit_note (
  id TEXT PRIMARY KEY, bill_id TEXT NOT NULL, shop_id INTEGER NOT NULL REFERENCES shop (id), number TEXT NOT NULL UNIQUE, fy TEXT NOT NULL, sequence INTEGER NOT NULL,
  grand INTEGER NOT NULL CHECK (grand > 0), mode TEXT NOT NULL, shift_id TEXT, body TEXT NOT NULL, UNIQUE (fy, sequence)
) STRICT;
CREATE INDEX IF NOT EXISTS credit_note_bill ON credit_note (bill_id);
CREATE TABLE IF NOT EXISTS credit_line (note_id TEXT NOT NULL REFERENCES credit_note (id), line_no INTEGER NOT NULL, qty_milli INTEGER NOT NULL CHECK (qty_milli > 0), PRIMARY KEY (note_id, line_no)) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS credit_print (note_id TEXT NOT NULL REFERENCES credit_note (id), at TEXT NOT NULL) STRICT;
-- What came back at other counters, as the cloud told it: of bills of this counter, and of bills asked for here.
CREATE TABLE IF NOT EXISTS returned_elsewhere (note_id TEXT NOT NULL, bill_id TEXT NOT NULL, line_no INTEGER NOT NULL, qty_milli INTEGER NOT NULL CHECK (qty_milli > 0), PRIMARY KEY (note_id, line_no)) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS returned_elsewhere_bill ON returned_elsewhere (bill_id);
-- Money customers paid on their accounts.
CREATE TABLE IF NOT EXISTS kadan_receipt (
  id TEXT PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shop (id), number TEXT NOT NULL UNIQUE, fy TEXT NOT NULL, sequence INTEGER NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), mode TEXT NOT NULL,
  shift_id TEXT, body TEXT NOT NULL, UNIQUE (fy, sequence)
) STRICT;
CREATE TABLE IF NOT EXISTS kadan_print (receipt_id TEXT NOT NULL REFERENCES kadan_receipt (id), at TEXT NOT NULL) STRICT;
-- What this counter wrote on accounts; seen: the cloud's figure of the customer has it in it.
CREATE TABLE IF NOT EXISTS kadan_own (key TEXT PRIMARY KEY, customer_id TEXT NOT NULL, amount INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS kadan_unseen ON kadan_own (customer_id) WHERE seen = 0;
-- A saved bill is final: a correction is another document (ADR-004).
${['shop', 'bill', 'bill_line', 'bill_payment', 'credit_note', 'credit_line', 'kadan_receipt'].flatMap((t) => ['UPDATE', 'DELETE'].map((what) => `CREATE TRIGGER IF NOT EXISTS ${t}_no_${what.toLowerCase()} BEFORE ${what} ON ${t} BEGIN SELECT RAISE(ABORT, 'a saved bill is final'); END;`)).join('\n')}
`;

/**
 * The store of one billing counter: one SQLite file, one process. Write-ahead log with full sync, so that a commit is
 * on the disk before the bill is said to be saved and its receipt printed.
 */
export class CounterStore {
  /** How often a name was written since the store was opened. */
  private named = 0;
  private readonly db: DatabaseSync;
  private readonly prepared = new Map<string, StatementSync>();
  private shopId: number;
  private rates: CounterRate[] = [];

  constructor(
    path: string,
    private readonly terminal: Terminal,
    /** The day in India, YYYY-MM-DD: it decides which tax rate is in force. */
    private readonly today: () => string = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()),
  ) {
    billNumber('I', terminal.branch, terminal.counter, '00', 1); // a counter that cannot number a bill does not open
    this.db = new DatabaseSync(path);
    // One process owns the file: a second copy of the application on the same counter would be refused here.
    this.db.exec('PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;');
    this.freeCreditNotes();
    this.shopId = this.transaction(() => {
      this.db.exec(SCHEMA);
      // A store made before items came from the cloud.
      if (!(this.db.prepare('PRAGMA table_info(product)').all() as Array<{ name: string }>).some((c) => c.name === 'tax_class')) this.db.exec('ALTER TABLE product ADD COLUMN tax_class TEXT');
      if (!(this.db.prepare('PRAGMA table_info(bill)').all() as Array<{ name: string }>).some((c) => c.name === 'shift_id')) this.db.exec('ALTER TABLE bill ADD COLUMN shift_id TEXT');
      if (!(this.db.prepare('PRAGMA table_info(bill)').all() as Array<{ name: string }>).some((c) => c.name === 'customer')) this.db.exec('ALTER TABLE bill ADD COLUMN customer TEXT');
      if (!(this.db.prepare('PRAGMA table_info(bill)').all() as Array<{ name: string }>).some((c) => c.name === 'place')) this.db.exec('ALTER TABLE bill ADD COLUMN place TEXT');
      this.db.exec('CREATE INDEX IF NOT EXISTS bill_shift ON bill (shift_id) WHERE shift_id IS NOT NULL');
      this.db.exec("CREATE INDEX IF NOT EXISTS bill_gstin ON bill (recipient ->> 'gstin') WHERE recipient ->> 'gstin' IS NOT NULL");
      return this.shopRow(terminal.shop);
    });
    this.rates = this.readRates();
  }

  /**
   * A store of before returns at any counter ties each credit note to a bill of its own. SQLite takes such a tie away only
   * with the table: it is written anew, whole or not at all, and SCHEMA gives it its index and its guards again.
   */
  private freeCreditNotes(): void {
    const tied = (this.db.prepare('PRAGMA foreign_key_list(credit_note)').all() as Array<{ table: string }>).some((k) => k.table === 'bill');
    if (!tied) return;
    this.db.exec('PRAGMA foreign_keys = OFF;');
    try {
      this.transaction(() => {
        const { sql } = this.db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'credit_note'").get() as { sql: string };
        this.db.exec(sql.replace('credit_note', 'credit_note_new').replace('REFERENCES bill (id)', ''));
        this.db.exec('INSERT INTO credit_note_new SELECT * FROM credit_note ORDER BY rowid; DROP TABLE credit_note; ALTER TABLE credit_note_new RENAME TO credit_note;');
        if (this.db.prepare('PRAGMA foreign_key_check').all().length > 0) throw new Error('the credit notes do not fit together any more');
      });
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  private shopRow(shop: Shop): number {
    const body = JSON.stringify(shop);
    this.db.prepare('INSERT INTO shop (body) VALUES (?) ON CONFLICT DO NOTHING').run(body);
    return (this.db.prepare('SELECT id FROM shop WHERE body = ?').get(body) as { id: number }).id;
  }

  /** The shop's details changed: bills from now on carry the new ones, saved bills keep theirs. */
  useShop(shop: Shop): void {
    this.shopId = this.transaction(() => this.shopRow(shop));
    this.terminal.shop = shop;
  }

  close(): void {
    this.db.close();
  }

  private sql(text: string): StatementSync {
    let statement = this.prepared.get(text);
    if (!statement) this.prepared.set(text, (statement = this.db.prepare(text)));
    return statement;
  }

  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }

  // ---- the catalogue as the cloud sent it ----

  putProducts(products: Iterable<CounterProduct>): void {
    this.transaction(() => {
      for (const p of products) this.putProduct(p, null);
    });
  }

  private putProduct(p: CounterProduct, taxClass: string | null): void {
    this.sql('DELETE FROM barcode WHERE variant_id = ?').run(p.variantId);
    this.sql(`INSERT INTO product (variant_id, name, name_ta, hsn, unit, price, mrp, rate, cess, tax_class) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (variant_id) DO UPDATE SET
      name = excluded.name, name_ta = excluded.name_ta, hsn = excluded.hsn, unit = excluded.unit, price = excluded.price, mrp = excluded.mrp, rate = excluded.rate, cess = excluded.cess, tax_class = excluded.tax_class`).run(
      p.variantId, p.name, p.nameTa, p.hsnCode, p.unit, p.pricePaise, p.mrpPaise, p.ratePercent, p.cessPercent, taxClass,
    );
    const { rowid } = this.sql('SELECT rowid FROM product WHERE variant_id = ?').get(p.variantId) as { rowid: number };
    this.sql('DELETE FROM product_text WHERE rowid = ?').run(rowid);
    this.named++;
    this.sql('INSERT INTO product_text (rowid, variant_id, name, name_ta) VALUES (?, ?, ?, ?)').run(rowid, p.variantId, p.name, p.nameTa ?? '');
    for (const code of p.barcodes) this.sql('INSERT INTO barcode VALUES (?, ?) ON CONFLICT (code) DO UPDATE SET variant_id = excluded.variant_id').run(code, p.variantId);
  }

  private dropProduct(variantId: string): void {
    this.sql('DELETE FROM product_text WHERE rowid = (SELECT rowid FROM product WHERE variant_id = ?)').run(variantId);
    this.sql('DELETE FROM barcode WHERE variant_id = ?').run(variantId);
    this.sql('DELETE FROM product WHERE variant_id = ?').run(variantId);
  }

  /** One page of what changed. A saved bill keeps its own words and prices, so an item can go at any time. */
  applyItems(items: readonly CounterItem[], gone: readonly string[]): void {
    this.transaction(() => {
      for (const id of gone) this.dropProduct(id);
      for (const { taxClass, ...i } of items) this.putProduct({ ...i, ratePercent: 0, cessPercent: 0 }, taxClass);
    });
  }

  keepOnly(variantIds: ReadonlySet<string>): void {
    this.transaction(() => {
      for (const { variant_id: id } of this.sql('SELECT variant_id FROM product').all() as Array<{ variant_id: string }>) if (!variantIds.has(id)) this.dropProduct(id);
    });
  }

  /** How far the items have been read (`CounterItems.bookmark`). */
  bookmark(): string | null {
    return this.setting('bookmark') as string | null;
  }

  setBookmark(bookmark: string | null): void {
    this.saveSetting('bookmark', bookmark);
  }

  setRates(rates: readonly CounterRate[]): void {
    this.transaction(() => {
      this.sql('DELETE FROM tax_rate').run();
      for (const r of rates) this.sql('INSERT INTO tax_rate VALUES (?, ?, ?, ?, ?)').run(r.taxClassCode, r.ratePercent, r.cessPercent, r.effectiveFrom, r.effectiveTo);
    });
    this.rates = this.readRates();
  }

  private readRates(): CounterRate[] {
    return (this.db.prepare('SELECT * FROM tax_rate').all() as Array<{ class: string; rate: number; cess: number; from_day: string; to_day: string | null }>).map((r) => ({ taxClassCode: r.class, ratePercent: r.rate, cessPercent: r.cess, effectiveFrom: r.from_day, effectiveTo: r.to_day }));
  }

  /** Items whose class has no rate today, as after a slab was withdrawn. They cannot be sold until the shop gives them another class. */
  withoutRate(): number {
    return (this.sql('SELECT tax_class, count(*) AS n FROM product WHERE tax_class IS NOT NULL GROUP BY tax_class').all() as Array<{ tax_class: string; n: number }>).reduce((n, c) => n + (rateOn(this.rates, c.tax_class, this.today()) ? 0 : c.n), 0);
  }

  private productOf(r: ProductRow | undefined, barcodes: string[]): CounterProduct | null {
    if (!r) return null;
    const rate = r.tax_class === null ? { ratePercent: r.rate, cessPercent: r.cess } : rateOn(this.rates, r.tax_class, this.today());
    if (!rate) return null;
    return { variantId: r.variant_id, name: r.name, nameTa: r.name_ta, hsnCode: r.hsn, unit: r.unit, pricePaise: r.price, mrpPaise: r.mrp, ratePercent: rate.ratePercent, cessPercent: rate.cessPercent, barcodes };
  }

  byBarcode(code: string): CounterProduct | null {
    return this.productOf(this.sql('SELECT p.* FROM barcode b JOIN product p USING (variant_id) WHERE b.code = ?').get(code) as ProductRow | undefined, [code]);
  }

  byId(variantId: string): CounterProduct | null {
    return this.productOf(this.sql('SELECT * FROM product WHERE variant_id = ?').get(variantId) as ProductRow | undefined, []);
  }

  productCount(): number {
    return (this.sql('SELECT count(*) AS n FROM product').get() as { n: number }).n;
  }

  /** Every item by its names, and a number that changes with them. */
  names(): Array<{ id: string; name: string; nameTa: string | null }> {
    return this.sql('SELECT variant_id AS id, name, name_ta AS nameTa FROM product').all() as Array<{ id: string; name: string; nameTa: string | null }>;
  }

  namesVersion(): string {
    const { n, last } = this.sql('SELECT count(*) AS n, max(rowid) AS last FROM product_text').get() as { n: number; last: number | null };
    return `${n}.${last}.${this.named}`;
  }

  /** Items whose English or Tamil name has words that begin so, in any order. */
  search(text: string, limit = 20): CounterProduct[] {
    const words = text.normalize('NFC').match(/[\p{L}\p{N}\p{M}]+/gu);
    if (!words) return [];
    const rows = this.sql('SELECT p.* FROM product_text t JOIN product p ON p.rowid = t.rowid WHERE product_text MATCH ? ORDER BY rank LIMIT ?').all(words.map((w) => `"${w}"*`).join(' '), limit) as unknown as ProductRow[];
    return rows.flatMap((r) => this.productOf(r, []) ?? []);
  }

  // ---- bills ----

  /** The bill being made, kept after every change, so that a power cut loses no typed line. */
  saveDraft(draft: unknown): void {
    this.sql('INSERT INTO draft VALUES (1, ?) ON CONFLICT (one) DO UPDATE SET body = excluded.body').run(JSON.stringify(draft));
  }

  draft(): unknown {
    const row = this.sql('SELECT body FROM draft').get() as { body: string } | undefined;
    return row ? JSON.parse(row.body) : null;
  }

  /** Puts the bill being made aside. In one step: it is on the screen or aside, never both and never neither. */
  hold(draft: unknown, now: Date = new Date()): string {
    return this.transaction(() => {
      const id = ulid(now.getTime());
      this.sql('INSERT INTO held VALUES (?, ?, ?)').run(id, now.toISOString(), JSON.stringify(draft));
      this.sql('DELETE FROM draft').run();
      return id;
    });
  }

  held(): Array<{ id: string; at: string; draft: unknown }> {
    return (this.sql('SELECT * FROM held ORDER BY rowid').all() as Array<{ id: string; at: string; body: string }>).map((h) => ({ id: h.id, at: h.at, draft: JSON.parse(h.body) as unknown }));
  }

  heldCount(): number {
    return (this.sql('SELECT count(*) AS n FROM held').get() as { n: number }).n;
  }

  /** Takes one back: it is the bill being made again. It takes the place of whatever is being made: ask first. Null: it is not there. */
  resume(id: string): unknown {
    return this.transaction(() => {
      const h = this.sql('SELECT body FROM held WHERE id = ?').get(id) as { body: string } | undefined;
      if (!h) return null;
      this.sql('INSERT INTO draft VALUES (1, ?) ON CONFLICT (one) DO UPDATE SET body = excluded.body').run(h.body);
      this.sql('DELETE FROM held WHERE id = ?').run(id);
      return JSON.parse(h.body) as unknown;
    });
  }

  /**
   * Save a bill: its number, lines, payments, the message to the cloud and the end of the draft in one commit. When this
   * returns, the bill is on the disk; when it throws, there is no bill and no number was used.
   */
  commit(bill: NewBill, now: Date = new Date(), people: BillPeople = {}, customer: BillCustomer | null = null): SavedBill {
    const kadan = bill.payments.reduce((n, p) => n + (p.mode === 'kadan' ? p.amountPaise : 0), 0);
    if (kadan > 0 && !customer) throw new Error('kadan is somebody\'s');
    const recipient = bill.recipient ?? null;
    const place = bill.place ?? null;
    const problems = [...billProblems(bill.lines, bill.payments, this.terminal.roundToRupee, bill.billDate), ...documentProblems(bill.type, bill.lines, recipient, this.terminal.shop, place)];
    if (problems.length > 0) throw new BillRefused(problems);
    const totals = billTotals(bill.lines, this.terminal.roundToRupee, place !== null);
    const fy = financialYear(bill.billDate);
    return this.transaction(() => {
      const { last } = this.sql('INSERT INTO series VALUES (?, ?, 1) ON CONFLICT (type, fy) DO UPDATE SET last = last + 1 RETURNING last').get(bill.type, fy) as { last: number };
      const id = ulid(now.getTime());
      const shiftId = this.openShiftId();
      const number = billNumber(bill.type, this.terminal.branch, this.terminal.counter, fy, last);
      this.sql('INSERT INTO bill (id, shop_id, recipient, number, type, fy, sequence, bill_date, created_at, taxable, cgst, sgst, cess, round_off, grand, shift_id, customer, place) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        id, this.shopId, recipient && JSON.stringify(recipient), number, bill.type, fy, last, bill.billDate, now.toISOString(), totals.taxablePaise, totals.cgstPaise + totals.igstPaise, totals.sgstPaise, totals.cessPaise, totals.roundOffPaise, totals.grandPaise, shiftId, customer && JSON.stringify(customer), place && JSON.stringify(place),
      );
      totals.lines.forEach((l, i) =>
        this.sql('INSERT INTO bill_line VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
          id, i + 1, l.variantId, l.name, l.nameTa, l.unit, l.hsnCode, l.qtyMilli, l.pricePaise, l.mrpPaise, l.discountPaise, l.ratePercent, l.cessPercent, l.taxablePaise, l.cgstPaise + l.igstPaise, l.sgstPaise, l.cessPaise, l.totalPaise,
        ),
      );
      bill.payments.forEach((p, i) => this.sql('INSERT INTO bill_payment VALUES (?, ?, ?, ?, ?, ?)').run(id, i + 1, p.mode, p.amountPaise, p.tenderedPaise ?? null, p.unverified ? 1 : 0));
      const saved: SavedBill = { id, number, type: bill.type, billDate: bill.billDate, createdAt: now.toISOString(), payments: bill.payments, recipient, place, ...totals };
      this.sql("INSERT INTO outbox (key, type, body) VALUES (?, 'BillCreated', ?)").run(`${id}:BillCreated:1`, JSON.stringify({ ...saved, shop: this.terminal.shop, ...people, ...(shiftId ? { shiftId } : {}), ...(customer ? { customer } : {}) }));
      if (customer && kadan > 0) this.onAccount(`${id}:BillCreated:1`, customer.id, kadan);
      this.sql('DELETE FROM draft').run();
      return saved;
    });
  }

  /** Name and address of a business as they were last written on a bill here: they need not be typed again. */
  buyerByGstin(gstin: string): { name: string; address: string } | null {
    const row = this.sql("SELECT recipient FROM bill WHERE recipient ->> 'gstin' = ? ORDER BY rowid DESC LIMIT 1").get(gstin) as { recipient: string } | undefined;
    const r = row && (JSON.parse(row.recipient) as Recipient);
    return r ? { name: r.name, address: r.address } : null;
  }

  /** A saved bill as it was, the last one if none is named. Read from its own rows, never from the catalogue of today. */
  bill(id?: string): KeptBill | null {
    const b = (id === undefined ? this.sql('SELECT * FROM bill ORDER BY rowid DESC LIMIT 1').get() : this.sql('SELECT * FROM bill WHERE id = ?').get(id)) as BillRow | undefined;
    if (!b) return null;
    const inter = b.place !== null;
    const lines = (this.sql('SELECT * FROM bill_line WHERE bill_id = ? ORDER BY line_no').all(b.id) as unknown as LineRow[]).map((l): BillLine => ({
      variantId: l.variant_id, name: l.name, nameTa: l.name_ta, unit: l.unit, hsnCode: l.hsn, qtyMilli: l.qty_milli, pricePaise: l.price, mrpPaise: l.mrp, discountPaise: l.discount,
      ratePercent: l.rate, cessPercent: l.cess_rate, taxablePaise: l.taxable, cgstPaise: inter ? 0 : l.cgst, sgstPaise: l.sgst, igstPaise: inter ? l.cgst : 0, cessPaise: l.cess, totalPaise: l.total,
    }));
    const payments = (this.sql('SELECT * FROM bill_payment WHERE bill_id = ? ORDER BY line_no').all(b.id) as unknown as PaymentRow[]).map((p): Payment => ({
      mode: p.mode, amountPaise: p.amount, ...(p.tendered === null ? {} : { tenderedPaise: p.tendered }), ...(p.unverified ? { unverified: true } : {}),
    }));
    const { body } = this.sql('SELECT body FROM shop WHERE id = ?').get(b.shop_id) as { body: string };
    const { n } = this.sql('SELECT count(*) AS n FROM receipt_print WHERE bill_id = ?').get(b.id) as { n: number };
    return {
      id: b.id, number: b.number, type: b.type, billDate: b.bill_date, createdAt: b.created_at, recipient: b.recipient === null ? null : (JSON.parse(b.recipient) as Recipient), place: b.place === null ? null : (JSON.parse(b.place) as Place), lines, payments,
      taxablePaise: b.taxable, cgstPaise: inter ? 0 : b.cgst, sgstPaise: b.sgst, igstPaise: inter ? b.cgst : 0, cessPaise: b.cess, roundOffPaise: b.round_off, grandPaise: b.grand, shop: JSON.parse(body) as Shop, printed: n, customer: b.customer === null ? null : (JSON.parse(b.customer) as BillCustomer),
    };
  }

  /** The printer took the receipt: the next one of this document is a copy. */
  receiptPrinted(id: string, now: Date = new Date()): void {
    if (this.sql('SELECT 1 FROM kadan_receipt WHERE id = ?').get(id)) return void this.sql('INSERT INTO kadan_print VALUES (?, ?)').run(id, now.toISOString());
    if (this.sql('SELECT 1 FROM credit_note WHERE id = ?').get(id)) return void this.sql('INSERT INTO credit_print VALUES (?, ?)').run(id, now.toISOString());
    this.sql('INSERT INTO receipt_print VALUES (?, ?)').run(id, now.toISOString());
  }

  // ---- goods that come back ----

  /** Bills of this counter whose number has these letters and figures in it, the latest first; without any, the latest. */
  findBills(text: string, limit = 8): Array<{ id: string; number: string; createdAt: string; grandPaise: number; buyer: string | null }> {
    const like = text.toUpperCase().replace(/[^A-Z0-9/]/g, '');
    if (!like && text.trim()) return [];
    return this.sql("SELECT id, number, created_at AS createdAt, grand AS grandPaise, recipient ->> 'name' AS buyer FROM bill WHERE instr(number, ?) > 0 ORDER BY rowid DESC LIMIT ?").all(like, limit) as Array<{ id: string; number: string; createdAt: string; grandPaise: number; buyer: string | null }>;
  }

  /** What came back of a bill until now, here and, as far as this counter has heard, elsewhere. */
  returned(billId: string): ReturnedLine[] {
    return this.sql(`SELECT l.line_no AS lineNo, l.qty_milli AS qtyMilli FROM credit_note n JOIN credit_line l ON l.note_id = n.id WHERE n.bill_id = ?1
      UNION ALL SELECT e.line_no, e.qty_milli FROM returned_elsewhere e WHERE e.bill_id = ?1`).all(billId) as unknown as ReturnedLine[];
  }

  /** The cloud tells of credit notes; those known already, and this counter's own, change nothing. */
  heardOfReturns(notes: ReadonlyArray<{ noteId: string; billId: string; lines: readonly ReturnedLine[] }>): void {
    const known = this.sql('SELECT 1 FROM returned_elsewhere WHERE note_id = ?1 UNION ALL SELECT 1 FROM credit_note WHERE id = ?1');
    const fresh = notes.filter((n) => !known.get(n.noteId));
    if (fresh.length === 0) return;
    this.transaction(() => {
      for (const n of fresh) for (const l of n.lines) this.sql('INSERT OR IGNORE INTO returned_elsewhere VALUES (?, ?, ?, ?)').run(n.noteId, n.billId, l.lineNo, l.qtyMilli);
    });
  }

  /**
   * Takes goods back: the credit note with its number, what it says and its message to the cloud in one commit. When it
   * throws, nothing came back and no number was used. `elsewhere`: the bill, where another counter made it, as the cloud
   * gave it a moment ago.
   */
  takeBack(r: NewReturn, date: string, now: Date = new Date(), people: BillPeople = {}, elsewhere: KeptBill | null = null): CreditNote {
    return this.transaction(() => {
      const bill = this.bill(r.billId) ?? (elsewhere?.id === r.billId ? elsewhere : null);
      if (!bill) throw new ReturnRefused('BILL_GONE');
      const problem = returnProblem(bill, date, this.terminal.shop.taxMode !== 'unregistered', r.recipient, r.reason);
      if (problem) throw new ReturnRefused(problem);
      if (r.mode === 'kadan' && !bill.customer) throw new ReturnRefused('CUSTOMER');
      const totals = creditOf(bill, this.returned(bill.id), r.lines);
      if (typeof totals === 'string') throw new ReturnRefused(totals);
      const fy = financialYear(date);
      const { last } = this.sql("INSERT INTO series VALUES ('C', ?, 1) ON CONFLICT (type, fy) DO UPDATE SET last = last + 1 RETURNING last").get(fy) as { last: number };
      const id = ulid(now.getTime());
      const shiftId = this.openShiftId();
      const note: CreditNote = {
        id, number: billNumber('C', this.terminal.branch, this.terminal.counter, fy, last), type: 'C', billDate: date, createdAt: now.toISOString(), against: { id: bill.id, number: bill.number, billDate: bill.billDate },
        mode: r.mode, reason: r.reason, restock: r.restock, recipient: r.recipient, place: bill.place, ...totals,
      };
      this.sql('INSERT INTO credit_note VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, bill.id, this.shopId, note.number, fy, last, note.grandPaise, note.mode, shiftId, JSON.stringify(note));
      for (const l of note.lines) this.sql('INSERT INTO credit_line VALUES (?, ?, ?)').run(id, l.lineNo, l.qtyMilli);
      this.sql("INSERT INTO outbox (key, type, body) VALUES (?, 'CreditNoteCreated', ?)").run(`${id}:CreditNoteCreated:1`, JSON.stringify({ ...note, shop: this.terminal.shop, ...people, ...(shiftId ? { shiftId } : {}) }));
      if (r.mode === 'kadan' && bill.customer) this.onAccount(`${id}:CreditNoteCreated:1`, bill.customer.id, -note.grandPaise);
      return note;
    });
  }

  credit(id: string): KeptCredit | null {
    const n = this.sql('SELECT n.body, s.body AS shop, (SELECT count(*) FROM credit_print p WHERE p.note_id = n.id) AS printed FROM credit_note n JOIN shop s ON s.id = n.shop_id WHERE n.id = ?').get(id) as { body: string; shop: string; printed: number } | undefined;
    return n ? { ...(JSON.parse(n.body) as CreditNote), shop: JSON.parse(n.shop) as Shop, printed: n.printed } : null;
  }

  /** What was handed out last, or the one named: a bill, a credit note, or the receipt of a payment on an account. */
  document(id?: string): KeptBill | KeptCredit | KeptReceipt | null {
    if (id !== undefined) return this.bill(id) ?? this.credit(id) ?? this.receipt(id);
    const last = (table: string) => (this.sql(`SELECT id FROM ${table} ORDER BY rowid DESC LIMIT 1`).get() as { id: string } | undefined)?.id;
    const [note, receipt] = [last('credit_note'), last('kadan_receipt')];
    const all = [this.bill(), note ? this.credit(note) : null, receipt ? this.receipt(receipt) : null].filter((d) => d !== null);
    return all.reduce<(typeof all)[number] | null>((latest, d) => (latest && latest.createdAt > d.createdAt ? latest : d), null);
  }

  // ---- accounts of customers ----

  private onAccount(key: string, customerId: string, amountPaise: number): void {
    this.sql('INSERT INTO kadan_own (key, customer_id, amount) VALUES (?, ?, ?)').run(key, customerId, amountPaise);
  }

  /** What this counter wrote on each account that the cloud's figure does not have in it yet. */
  ownKadan(): Map<string, number> {
    return new Map((this.sql('SELECT customer_id, sum(amount) AS amount FROM kadan_own WHERE seen = 0 GROUP BY customer_id').all() as Array<{ customer_id: string; amount: number }>).map((r) => [r.customer_id, r.amount]));
  }

  /** Entries the cloud has said it holds: any figure it gives from now on has them in it. Ask before asking the cloud. */
  arrivedKadan(): string[] {
    return (this.sql("SELECT k.key FROM kadan_own k JOIN outbox o ON o.key = k.key WHERE k.seen = 0 AND o.state = 'done'").all() as Array<{ key: string }>).map((r) => r.key);
  }

  kadanSeen(keys: readonly string[]): void {
    this.transaction(() => {
      for (const key of keys) this.sql('UPDATE kadan_own SET seen = 1 WHERE key = ?').run(key);
    });
  }

  /** Money on an account: its receipt with a number, and its message to the cloud, in one commit. */
  receiveKadan(r: Pick<KadanReceipt, 'customer' | 'amountPaise' | 'mode'>, date: string, now: Date = new Date(), people: BillPeople = {}): KadanReceipt {
    return this.transaction(() => {
      const fy = financialYear(date);
      const { last } = this.sql("INSERT INTO series VALUES ('R', ?, 1) ON CONFLICT (type, fy) DO UPDATE SET last = last + 1 RETURNING last").get(fy) as { last: number };
      const id = ulid(now.getTime());
      const shiftId = this.openShiftId();
      const receipt: KadanReceipt = { id, number: billNumber('R', this.terminal.branch, this.terminal.counter, fy, last), type: 'R', billDate: date, createdAt: now.toISOString(), customer: r.customer, amountPaise: r.amountPaise, mode: r.mode };
      this.sql('INSERT INTO kadan_receipt VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, this.shopId, receipt.number, fy, last, r.amountPaise, r.mode, shiftId, JSON.stringify(receipt));
      const key = `${id}:KadanReceived:1`;
      this.sql("INSERT INTO outbox (key, type, body) VALUES (?, 'KadanReceived', ?)").run(key, JSON.stringify({ ...receipt, ...people, ...(shiftId ? { shiftId } : {}) }));
      this.onAccount(key, r.customer.id, -r.amountPaise);
      return receipt;
    });
  }

  receipt(id: string): KeptReceipt | null {
    const r = this.sql('SELECT r.body, s.body AS shop, (SELECT count(*) FROM kadan_print p WHERE p.receipt_id = r.id) AS printed FROM kadan_receipt r JOIN shop s ON s.id = r.shop_id WHERE r.id = ?').get(id) as { body: string; shop: string; printed: number } | undefined;
    return r ? { ...(JSON.parse(r.body) as KadanReceipt), shop: JSON.parse(r.shop) as Shop, printed: r.printed } : null;
  }

  /** Someone new. The message goes before any bill on their account. */
  addCustomer(customer: NewCustomer['customer'], by: Person | null, now: Date = new Date()): void {
    const id = ulid(now.getTime());
    this.transaction(() => {
      this.sql("INSERT INTO outbox (key, type, body) VALUES (?, 'CustomerCreated', ?)").run(`${id}:CustomerCreated:1`, JSON.stringify({ id, createdAt: now.toISOString(), customer, by } satisfies NewCustomer));
      // Nothing owed; it says whether the cloud's list has them yet.
      this.onAccount(`${id}:CustomerCreated:1`, customer.id, 0);
    });
  }

  /** People this counter wrote down whom the cloud's list, as it was last read, does not have yet. */
  ownCustomers(): Array<NewCustomer['customer']> {
    return (this.sql("SELECT o.body FROM outbox o JOIN kadan_own k ON k.key = o.key WHERE o.type = 'CustomerCreated' AND k.seen = 0 ORDER BY o.seq").all() as Array<{ body: string }>).map((r) => (JSON.parse(r.body) as NewCustomer).customer);
  }

  // ---- shifts ----

  private openShiftId(): string | null {
    return (this.sql('SELECT id FROM shift WHERE report IS NULL').get() as { id: string } | undefined)?.id ?? null;
  }

  /** From now on every bill belongs to this shift. Throws where one is open. */
  openShift(openingPaise: number, by: Person | null, now: Date = new Date()): void {
    this.sql('INSERT INTO shift (id, opened_at, opened_by, opening) VALUES (?, ?, ?, ?)').run(ulid(now.getTime()), now.toISOString(), by && JSON.stringify(by), openingPaise);
  }

  shift(): OpenShift | null {
    const s = this.sql('SELECT * FROM shift WHERE report IS NULL').get() as { id: string; opened_at: string; opened_by: string | null; opening: number } | undefined;
    if (!s) return null;
    const person = (text: string | null) => (text === null ? null : (JSON.parse(text) as Person));
    const moves = (this.sql('SELECT * FROM cash_move WHERE shift_id = ? ORDER BY id').all(s.id) as Array<{ at: string; by: string | null; amount: number; reason: string }>).map((m): CashMove => ({ at: m.at, by: person(m.by), amountPaise: m.amount, reason: m.reason }));
    return { id: s.id, openedAt: s.opened_at, openedBy: person(s.opened_by), openingPaise: s.opening, moves };
  }

  /** Money put in or taken out by hand. False: no shift is open. */
  moveCash(amountPaise: number, reason: string, by: Person | null, now: Date = new Date()): boolean {
    const id = this.openShiftId();
    if (id) this.sql('INSERT INTO cash_move (shift_id, at, by, amount, reason) VALUES (?, ?, ?, ?, ?)').run(id, now.toISOString(), by && JSON.stringify(by), amountPaise, reason);
    return id !== null;
  }

  /**
   * Closes the shift with what was counted: its report and the message to the cloud in one commit. Where the count differs
   * and no reason is given, nothing is closed and the difference is told; what was counted first stays written.
   */
  closeShift(countedPaise: number, reason: string | null, by: Person | null, now: Date = new Date()): { report: ShiftReport } | { expectedPaise: number } | null {
    return this.transaction(() => {
      const open = this.shift();
      if (!open) return null;
      this.sql('UPDATE shift SET first_count = ? WHERE id = ? AND first_count IS NULL').run(countedPaise, open.id);
      const { first_count: firstCountPaise } = this.sql('SELECT first_count FROM shift WHERE id = ?').get(open.id) as { first_count: number };
      const { bills, sales } = this.sql('SELECT count(*) AS bills, coalesce(sum(grand), 0) AS sales FROM bill WHERE shift_id = ?').get(open.id) as { bills: number; sales: number };
      const byMode = (this.sql('SELECT p.mode, sum(p.amount) AS amount, sum(p.amount * p.unverified) AS unverified FROM bill b JOIN bill_payment p ON p.bill_id = b.id WHERE b.shift_id = ? GROUP BY p.mode ORDER BY p.mode').all(open.id) as Array<{ mode: Payment['mode']; amount: number; unverified: number }>).map((m) => ({ mode: m.mode, amountPaise: m.amount, unverifiedPaise: m.unverified }));
      const back = this.sql("SELECT count(*) AS returns, coalesce(sum(grand), 0) AS returnsPaise, coalesce(sum(grand) FILTER (WHERE mode = 'cash'), 0) AS cashReturnsPaise FROM credit_note WHERE shift_id = ?").get(open.id) as { returns: number; returnsPaise: number; cashReturnsPaise: number };
      const received = this.sql("SELECT coalesce(sum(amount), 0) AS receivedPaise, coalesce(sum(amount) FILTER (WHERE mode = 'cash'), 0) AS cashReceivedPaise FROM kadan_receipt WHERE shift_id = ?").get(open.id) as { receivedPaise: number; cashReceivedPaise: number };
      const expected = expectedPaise({ ...open, byMode, ...back, ...received });
      if (countedPaise !== expected && !reason) return { expectedPaise: expected };
      const report: ShiftReport = { ...open, closedAt: now.toISOString(), closedBy: by, bills, salesPaise: sales, byMode, ...back, ...received, expectedPaise: expected, countedPaise, firstCountPaise, reason: countedPaise === expected ? null : reason };
      this.sql('UPDATE shift SET report = ? WHERE id = ?').run(JSON.stringify(report), open.id);
      this.sql("INSERT INTO outbox (key, type, body) VALUES (?, 'ShiftClosed', ?)").run(`${open.id}:ShiftClosed:1`, JSON.stringify(report));
      return { report };
    });
  }

  lastShift(): ShiftReport | null {
    const row = this.sql('SELECT report FROM shift WHERE report IS NOT NULL ORDER BY rowid DESC LIMIT 1').get() as { report: string } | undefined;
    return row ? (JSON.parse(row.report) as ShiftReport) : null;
  }

  // ---- what belongs to this counter alone, like its printer ----

  setting(name: string): unknown {
    const row = this.sql('SELECT body FROM setting WHERE name = ?').get(name) as { body: string } | undefined;
    return row ? JSON.parse(row.body) : null;
  }

  saveSetting(name: string, value: unknown): void {
    this.sql('INSERT INTO setting VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET body = excluded.body').run(name, JSON.stringify(value));
  }

  // ---- to the cloud ----

  waiting(limit = 500): OutboxEvent[] {
    const rows = this.sql("SELECT seq, key, type, body FROM outbox WHERE state = 'waiting' ORDER BY seq LIMIT ?").all(limit) as unknown as MessageRow[];
    return rows.map(messageOf);
  }

  /** The message a saved bill or a closed shift waits with. */
  message(id: string, type: OutboxEvent['type'] = 'BillCreated'): OutboxEvent | null {
    const r = this.sql("SELECT seq, key, type, body FROM outbox WHERE key = ?").get(`${id}:${type}:1`) as MessageRow | undefined;
    return r ? messageOf(r) : null;
  }

  /** What the cloud answered. A refused message stays and is shown to a person; it is not sent again by itself. */
  settle(answers: ReadonlyArray<{ key: string; status: 'applied' | 'duplicate' | 'refused'; reason?: string }>): void {
    this.transaction(() => {
      for (const a of answers) this.sql("UPDATE outbox SET state = ?, reason = ? WHERE key = ? AND state = 'waiting'").run(a.status === 'refused' ? 'refused' : 'done', a.reason ?? null, a.key);
    });
  }

  /** The last bill or shift the cloud has said it holds. */
  lastDone(): string | null {
    const row = this.sql("SELECT key FROM outbox WHERE state = 'done' ORDER BY seq DESC LIMIT 1").get() as { key: string } | undefined;
    return row ? row.key.slice(0, 26) : null;
  }

  /** The cloud has lost bills it held: every one goes again, and those it still has it knows by their keys. */
  sendAgain(): void {
    this.sql("UPDATE outbox SET state = 'waiting' WHERE state = 'done'").run();
  }

  // ---- looking at itself ----

  counts(): { bills: number; waiting: number; done: number; refused: number } {
    return this.sql(`SELECT (SELECT count(*) FROM bill) AS bills, count(*) FILTER (WHERE state = 'waiting') AS waiting, count(*) FILTER (WHERE state = 'done') AS done, count(*) FILTER (WHERE state = 'refused') AS refused FROM outbox`).get() as {
      bills: number; waiting: number; done: number; refused: number;
    };
  }

  numbers(): string[] {
    return (this.sql('SELECT number FROM bill ORDER BY type, fy, sequence').all() as Array<{ number: string }>).map((r) => r.number);
  }

  /** Everything that must hold after any crash; empty when it does. */
  faults(): string[] {
    const out: string[] = [];
    const count = (what: string, text: string) => {
      const { n } = this.db.prepare(text).get() as { n: number };
      if (n > 0) out.push(`${what}: ${n}`);
    };
    const whole = (this.db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
    if (whole !== 'ok') out.push(`the file is damaged: ${whole}`);
    count('series whose bills are not 1, 2, 3 up to the last number', "SELECT count(*) AS n FROM series s WHERE s.type NOT IN ('C', 'R') AND (s.last <> (SELECT count(*) FROM bill b WHERE b.type = s.type AND b.fy = s.fy) OR s.last <> (SELECT max(sequence) FROM bill b WHERE b.type = s.type AND b.fy = s.fy))");
    count('credit notes that are not 1, 2, 3 up to the last number', "SELECT count(*) AS n FROM series s WHERE s.type = 'C' AND (s.last <> (SELECT count(*) FROM credit_note c WHERE c.fy = s.fy) OR s.last <> (SELECT max(sequence) FROM credit_note c WHERE c.fy = s.fy))");
    count('lines of which more came back than was sold', 'SELECT count(*) AS n FROM bill_line b WHERE b.qty_milli < (SELECT coalesce(sum(l.qty_milli), 0) FROM credit_note c JOIN credit_line l ON l.note_id = c.id WHERE c.bill_id = b.bill_id AND l.line_no = b.line_no)');
    count('bills for which more was given back than was paid', 'SELECT count(*) AS n FROM bill b WHERE b.grand < (SELECT coalesce(sum(c.grand), 0) FROM credit_note c WHERE c.bill_id = b.id)');
    count('credit notes without their message to the cloud', "SELECT count(*) AS n FROM credit_note c WHERE NOT EXISTS (SELECT 1 FROM outbox o WHERE o.key = c.id || ':CreditNoteCreated:1')");
    count('bills whose lines do not add up', 'SELECT count(*) AS n FROM bill b WHERE b.grand - b.round_off IS NOT (SELECT sum(total) FROM bill_line l WHERE l.bill_id = b.id)');
    count('bills not paid to the paisa', 'SELECT count(*) AS n FROM bill b WHERE b.grand IS NOT (SELECT sum(amount) FROM bill_payment p WHERE p.bill_id = b.id)');
    count('bills without their message to the cloud', "SELECT count(*) AS n FROM bill b WHERE NOT EXISTS (SELECT 1 FROM outbox o WHERE o.key = b.id || ':BillCreated:1')");
    count('messages without a bill', "SELECT count(*) AS n FROM outbox o WHERE o.type NOT IN ('KadanReceived', 'CustomerCreated') AND NOT EXISTS (SELECT 1 FROM bill b WHERE b.id = substr(o.key, 1, 26)) AND NOT EXISTS (SELECT 1 FROM shift s WHERE s.report IS NOT NULL AND s.id = substr(o.key, 1, 26)) AND NOT EXISTS (SELECT 1 FROM credit_note c WHERE c.id = substr(o.key, 1, 26))");
    count('payments that are not 1, 2, 3 up to the last number', "SELECT count(*) AS n FROM series s WHERE s.type = 'R' AND (s.last <> (SELECT count(*) FROM kadan_receipt r WHERE r.fy = s.fy) OR s.last <> (SELECT max(sequence) FROM kadan_receipt r WHERE r.fy = s.fy))");
    count('payments without their message or their entry', "SELECT count(*) AS n FROM kadan_receipt r WHERE NOT EXISTS (SELECT 1 FROM outbox o WHERE o.key = r.id || ':KadanReceived:1') OR NOT EXISTS (SELECT 1 FROM kadan_own k WHERE k.key = r.id || ':KadanReceived:1' AND k.amount = -r.amount)");
    count('bills whose kadan is on no account', "SELECT count(*) AS n FROM bill_payment p WHERE p.mode = 'kadan' AND NOT EXISTS (SELECT 1 FROM kadan_own k WHERE k.key = p.bill_id || ':BillCreated:1')");
    count('closed shifts without their message to the cloud', "SELECT count(*) AS n FROM shift s WHERE s.report IS NOT NULL AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.key = s.id || ':ShiftClosed:1')");
    count('bills of a closed shift that its report does not have', "SELECT count(*) AS n FROM shift s WHERE s.report IS NOT NULL AND s.report ->> 'bills' <> (SELECT count(*) FROM bill b WHERE b.shift_id = s.id)");
    return out;
  }
}

interface MessageRow {
  seq: number; key: string; type: OutboxEvent['type']; body: string;
}
const messageOf = (r: MessageRow) => ({ ...r, body: JSON.parse(r.body) as unknown }) as OutboxEvent;
interface BillRow {
  id: string; shop_id: number; recipient: string | null; number: string; type: BillType; bill_date: string; created_at: string;
  taxable: number; cgst: number; sgst: number; cess: number; round_off: number; grand: number; customer: string | null; place: string | null;
}
interface LineRow {
  variant_id: string; name: string; name_ta: string | null; unit: string; hsn: string | null; qty_milli: number; price: number; mrp: number | null; discount: number; rate: number; cess_rate: number;
  taxable: number; cgst: number; sgst: number; cess: number; total: number;
}
interface PaymentRow {
  mode: Payment['mode']; amount: number; tendered: number | null; unverified: number;
}
interface ProductRow {
  variant_id: string; name: string; name_ta: string | null; hsn: string | null; unit: string; price: number; mrp: number | null; rate: number; cess: number; tax_class: string | null;
}
