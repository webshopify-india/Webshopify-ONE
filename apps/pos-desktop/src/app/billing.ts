import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, OnInit, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { billTotals, discounted, isWords, forEInvoice, needsRecipient, oneLine, tooMuchOff, type Off, type BillLineInput, type Payment, type TaxMode } from '@webshopify-one/pos/bill';
import { gstinFits, isGstin, stateName, stateTaxName, states } from '@webshopify-one/tax';
import { formatInr, isLang, posDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import type { ClockFault } from '../../counter/clock';
import type { AccountState, Buyer, CounterBridge, CounterState, Held, Item, Line, Person, QuickKey } from '../../counter/contract';
import { drawReceipt } from './draw';
import { overLimit, type KadanCustomer } from '@webshopify-one/pos/kadan';
import { AccountsPage } from './accounts';
import { PinPage } from './pin';
import { PrinterSetup } from './setup';
import { QuickKeysPage } from './quick';
import { ReturnsPage } from './returns';
import { ShiftPage } from './shift';
import { SheetPage } from './sheet-page';
import { ShopSetup } from './shop';
import { Mic } from './mic';
import { indianTime } from './time';
import { amountPaise, discountText, discountTyped, qtyMilli, qtyText, soldInParts } from './typed';

interface ShownLine {
  item: Item;
  qtyMilli: number;
  off: Off | null;
}
type Mode = Payment['mode'];
const MODES: ReadonlyArray<{ mode: Mode; key: string }> = [{ mode: 'cash', key: 'F6' }, { mode: 'upi', key: 'F7' }, { mode: 'card', key: 'F8' }, { mode: 'kadan', key: 'Shift F8' }];

/**
 * The billing screen. One field takes everything: a scan, a name, a quantity, an amount; the keyboard never has to be
 * left for the mouse. What is typed goes through one queue, so that scans faster than the screen stay in their order.
 */
@Component({
  selector: 'ws-billing',
  imports: [AccountsPage, PinPage, PrinterSetup, QuickKeysPage, ReturnsPage, SheetPage, ShiftPage, ShopSetup],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'key($event)', '(document:keyup)': 'keyUp($event)', '(window:blur)': 'heardAll()', '(document:pointerdown)': 'touch()' },
  templateUrl: './billing.html',
  styleUrl: './billing.scss',
})
export class BillingScreen implements OnInit {
  private readonly counter = inject(DOCUMENT).defaultView?.counter as CounterBridge;
  private readonly page = inject(DOCUMENT);
  private readonly gone = inject(DestroyRef);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');
  protected readonly modes = MODES;

  protected readonly lang = signal<Lang>(startLang());
  protected readonly name = signal('');
  private readonly roundToRupee = signal(true);
  protected readonly printer = signal(false);
  /** The printer's or the shop's page is open; the bill waits behind it. */
  protected readonly settingUp = signal<'printer' | 'shop' | 'shift' | 'returns' | 'sheet' | 'quick' | null>(null);
  protected readonly account = signal<AccountState | null>(null);
  protected readonly clock = signal<ClockFault | null>(null);
  /** Saved bills whose receipt did not come, the oldest first. They stay until printed or put aside with Esc. */
  protected readonly unprinted = signal<Array<{ id: string; number: string }>>([]);
  protected readonly waiting = signal(0);
  protected readonly lines = signal<ShownLine[]>([]);
  protected readonly at = signal(0);
  /** Items on keys of their own, and which ten of them are shown. */
  protected readonly quick = signal<QuickKey[]>([]);
  protected readonly quickRow = signal(0);
  protected readonly quickShown = computed(() => this.quick().slice(this.quickRow() * 10, this.quickRow() * 10 + 10));
  protected readonly found = signal<Item[]>([]);
  /** The counter can find items by voice; and what it is doing about it. */
  protected readonly voice = signal(false);
  protected readonly hearing = signal<'listens' | 'thinks' | null>(null);
  private mic: { mic: Mic; open: Promise<boolean>; until: ReturnType<typeof setTimeout> } | null = null;
  protected readonly foundAt = signal(0);
  /** An item whose quantity is being asked: a new one, or the line at that place. */
  protected readonly asking = signal<{ item: Item; line: number | null } | null>(null);
  protected readonly paying = signal<Mode | null>(null);
  protected readonly buyer = signal<Buyer | null>(null);
  /**
   * What is being asked of the buyer: name or GSTIN, the name behind a GSTIN, the address, the State. What is known so far
   * goes along; `then` is the payment that waits for it.
   */
  protected readonly naming = signal<{ step: 'who' | 'name' | 'address' | 'state'; gstin: string | null; name: string; address: string; then: Mode | null } | null>(null);
  protected readonly stateCode = signal('');
  protected readonly taxMode = signal<TaxMode>('regular');
  /** A GSTIN whose last sign does not fit the others: taken when it is typed again. */
  private doubted = '';
  /** The State that is typed, by code or by the start of its name. */
  protected readonly stateTyped = computed(() => (this.naming()?.step === 'state' ? stateOf(this.typed()) : null));
  /** Goods to another State: the tax is IGST. */
  protected readonly interState = computed(() => !!this.buyer()?.stateCode && this.buyer()?.stateCode !== this.stateCode());
  protected readonly taxName = computed(() => (this.interState() ? 'IGST' : `CGST + ${stateTaxName(this.stateCode())}`));
  protected readonly state = signal('');
  /** A discount is being asked: for the line at that place, or for the whole bill. */
  protected readonly cutting = signal<{ line: number | null } | null>(null);
  /** The discount on the whole bill. */
  protected readonly whole = signal<Off | null>(null);
  protected readonly discountPercent = signal(0);
  /** What a manager has allowed this bill. */
  private readonly allowedPercent = signal(0);
  /** Discounts that wait for a manager's PIN, and the percentage they come to. */
  protected readonly approving = signal<{ offs: Array<Off | null>; whole: Off | null; percent: number } | null>(null);
  protected readonly people = signal<Person[]>([]);
  protected readonly approvers = computed(() => this.people().filter((p) => p.role === 'owner' || p.role === 'manager'));
  protected readonly who = signal<Person | null>(null);
  protected readonly locked = signal(false);
  protected readonly lastWho = signal(localStorage.getItem('wso.who'));
  private lockMinutes = 10;
  protected readonly shiftSince = signal<string | null>(null);
  protected readonly shiftRequired = signal(false);
  private touched = { at: Date.now(), up: performance.now() };
  /** On whose account the bill is to be. */
  protected readonly customer = signal<KadanCustomer | null>(null);
  /** The page of the customers is open: for this bill, or for a payment on an account. */
  protected readonly choosing = signal<'bill' | 'account' | null>(null);
  /** So much the customer would owe in all, and it waits for a manager. */
  protected readonly allowing = signal<number | null>(null);
  /** The limit was seen, or a manager allowed it, for as much as this. */
  private kadanOk = 0;
  /** Another page stands before the bill, which waits behind it. */
  protected readonly away = computed(() => !!this.settingUp() || this.locked() || !!this.approving() || !!this.choosing() || this.allowing() !== null);
  /** Bills put aside, while one is being chosen; and how many there are. */
  protected readonly aside = signal<Held[] | null>(null);
  protected readonly asideAt = signal(0);
  protected readonly held = signal(0);
  /** Something other than the next item is being asked. */
  protected readonly special = computed(() => !!this.asking() || !!this.naming() || !!this.cutting() || !!this.aside());
  protected readonly payments = signal<Payment[]>([]);
  protected readonly typed = signal('');
  protected readonly notice = signal<{ kind: 'error' | 'done' | 'info'; text: string; change?: number } | null>(null);
  /** Codes and names that were not found. They stay until Esc: the next good scan must not hide that an item is not on the bill. */
  protected readonly missed = signal<string[]>([]);
  protected readonly busy = signal(false);
  private queue: Promise<void> = Promise.resolve();
  private paper: Promise<void> = Promise.resolve();
  private searchNo = 0;
  /** The text the shown items were found for: Enter on newer text must not take one of them. */
  private foundFor = '';
  /** Told when the question for a quantity is answered or dropped: scans behind it wait. */
  private answered: (() => void) | null = null;

  protected readonly totals = computed(() => billTotals(discounted(this.lines().map(lineOf), this.offs(), this.whole()), this.roundToRupee(), this.interState()));
  protected readonly offPaise = computed(() => this.totals().lines.reduce((n, l) => n + l.discountPaise, 0));
  protected readonly duePaise = computed(() => this.totals().grandPaise - this.payments().reduce((n, p) => n + p.amountPaise, 0));
  /** What goes back to the buyer for the cash typed; null while there is none to give. */
  protected readonly changePaise = computed(() => {
    const got = amountPaise(this.typed());
    return this.paying() === 'cash' && got !== null && got >= this.duePaise() ? got - this.duePaise() : null;
  });
  protected readonly ask = computed(() => {
    const asking = this.asking();
    if (asking) return this.t('qty.ask', { unit: this.unit(asking.item), name: this.nameOf(asking.item) });
    const naming = this.naming();
    if (naming) return this.t(naming.step === 'who' ? (this.taxMode() === 'unregistered' ? 'buyer.name' : 'buyer.who') : naming.step === 'state' ? (naming.gstin ? 'buyer.goes' : 'buyer.state') : `buyer.${naming.step}`);
    const cutting = this.cutting();
    if (cutting) return cutting.line === null ? this.t('off.askWhole') : this.t('off.ask', { name: this.nameOf(this.lines()[cutting.line].item) });
    if (this.aside()) return this.t('held.choose');
    if (this.paying() === 'kadan') return this.t('kadan.amount');
    return this.paying() ? this.t('tendered') : this.t('findShort');
  });

  constructor() {
    effect(() => {
      this.page.documentElement.lang = this.lang();
      this.page.defaultView?.localStorage.setItem('wso.lang', this.lang());
    });
    // The field is always ready: whatever was clicked, the next scan lands in it.
    effect(() => {
      for (const changed of [this.lines, this.paying, this.asking, this.naming, this.cutting, this.aside, this.notice, this.lang, this.busy, this.away, this.quickRow, this.field]) changed();
      untracked(() => queueMicrotask(() => this.focus()));
    });
  }

  async ngOnInit(): Promise<void> {
    await this.look();
    // What the cloud said meanwhile: cut off, something missing, all in order again.
    const every = setInterval(() => void this.counter.state().then((s) => {
      this.account.set(s.account);
      this.clock.set(s.clock);
      this.waiting.set(s.waiting);
      this.discountPercent.set(s.discountPercent);
      this.voice.set(s.voice);
      this.usePeople(s);
      this.lockIfLeft();
      void this.lookAtKeys();
      // Its shop's details came only now: from here on it numbers its bills as that shop's counter.
      if (s.counter !== this.name() && this.lines().length === 0 && !this.busy()) void this.look();
    }, () => undefined), 5_000);
    this.gone.onDestroy(() => clearInterval(every));
  }

  /** Everything as the counter has it: at the start, and after it joined a shop. */
  private async look(): Promise<void> {
    const s = await this.counter.state().catch(() => null);
    if (!s) return this.stopped();
    this.name.set(s.counter);
    this.roundToRupee.set(s.roundToRupee);
    this.waiting.set(s.waiting);
    this.printer.set(s.printer);
    this.state.set(s.state);
    this.stateCode.set(s.stateCode);
    this.taxMode.set(s.taxMode);
    this.account.set(s.account);
    this.clock.set(s.clock);
    this.discountPercent.set(s.discountPercent);
    this.voice.set(s.voice);
    this.usePeople(s);
    await this.lookAtKeys();
    if (this.show(s)) this.notice.set({ kind: 'info', text: this.t('recovered') });
  }

  private async lookAtKeys(): Promise<void> {
    this.quick.set(await this.counter.quickKeys().catch(() => []));
    if (this.quick().length <= 10) this.quickRow.set(0);
  }

  /** The bill the counter has: kept while the program was off, or taken back. */
  private show(s: CounterState): boolean {
    this.held.set(s.held);
    this.buyer.set(s.buyer);
    this.whole.set(s.whole);
    this.allowedPercent.set(s.allowedPercent);
    this.customer.set(s.customer);
    this.kadanOk = 0;
    this.lines.set(s.draft);
    this.at.set(Math.max(0, s.draft.length - 1));
    return s.draft.length > 0;
  }

  // ---- who stands here ----

  private usePeople(s: CounterState): void {
    this.people.set(s.people);
    this.who.set(s.who);
    this.lockMinutes = s.lockMinutes;
    this.shiftSince.set(s.shiftSince);
    this.shiftRequired.set(s.shiftRequired);
    // A bill that is being saved ends first.
    if (!s.locked || !this.busy()) this.locked.set(s.locked);
  }

  protected touch(): void {
    this.touched = { at: Date.now(), up: performance.now() };
  }

  /** By the clock of the day and by the one that only runs: the PC may have slept, and its date may have been set. */
  private lockIfLeft(): void {
    const left = Math.max(Date.now() - this.touched.at, performance.now() - this.touched.up);
    if (this.who() && left > this.lockMinutes * 60_000) void this.lock();
  }

  /** The bill stays as it is, also in the midst of the money, for whoever unlocks. */
  protected async lock(): Promise<void> {
    if (!this.who() || this.busy()) return;
    this.approving.set(null);
    this.allowing.set(null);
    this.choosing.set(null);
    this.settingUp.set(null);
    this.locked.set(true);
    await this.counter.lock().catch(() => this.stopped());
    this.who.set(null);
  }

  protected unlockWith = (id: string, pin: string) => this.counter.unlock(id, pin);
  protected unlocked(id: string): void {
    this.touch();
    localStorage.setItem('wso.who', id);
    this.lastWho.set(id);
    this.who.set(this.people().find((p) => p.id === id) ?? null);
    this.locked.set(false);
  }

  /** The bill goes with the PIN: what is allowed is these discounts and not any. */
  protected approveWith = (id: string, pin: string) => {
    const a = this.approving();
    return this.counter.approve(id, pin, this.sent(a?.offs), this.buyer(), a?.whole ?? null, this.customer()?.id);
  };
  protected approved(): void {
    const a = this.approving();
    if (!a) return;
    this.allowedPercent.set(a.percent);
    this.takeOff(a.offs, a.whole);
    this.approving.set(null);
  }

  private readonly offs = computed(() => this.lines().map((l) => l.off));
  /** The bill as the counter is told it: items, quantities and discounts, never a price. */
  private sent(offs: ReadonlyArray<Off | null> = this.offs()): Line[] {
    return this.lines().map(({ item, qtyMilli: qty }, i) => ({ variantId: item.variantId, qtyMilli: qty, ...(offs[i] ? { off: offs[i] } : {}) }));
  }
  protected offText = discountText;

  protected t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, this.lang(), key, params);
  protected when = indianTime;
  protected stateName = stateName;
  protected inr = (paise: number) => formatInr(paise / 100);
  protected nameOf(item: Item): string {
    return this.lang() === 'ta' && item.nameTa ? item.nameTa : item.name;
  }
  protected otherName(item: Item): string | null {
    return this.lang() === 'ta' ? (item.nameTa ? item.name : null) : item.nameTa;
  }
  protected unit(item: Item): string {
    return this.t(`unit.${item.unit}`);
  }
  protected qty(line: ShownLine): string {
    return qtyText(line.qtyMilli);
  }
  protected totalOf = (line: ShownLine) => this.inr(billTotals(discounted([lineOf(line)], [line.off], null), false).grandPaise);

  protected switchLang(): void {
    this.lang.update((l) => (l === 'ta' ? 'en' : 'ta'));
  }

  // ---- what is typed ----

  protected type(value: string): void {
    this.typed.set(value);
    if (this.notice()?.kind === 'error') this.notice.set(null);
    if (this.special() || this.paying()) return;
    // A name is looked for as it is typed; a barcode only when it is whole.
    const no = ++this.searchNo;
    if (!/\p{L}/u.test(value)) return this.found.set([]);
    void this.counter.search(value).then((items) => {
      if (no !== this.searchNo) return;
      this.found.set(items);
      this.foundFor = value.trim();
      this.foundAt.set(0);
    }, () => this.stopped());
  }

  /** Enter: whatever the field holds is taken away at once and dealt with after what came before it. */
  protected enter(): void {
    const value = this.typed().trim();
    const chosen = this.foundFor === value ? this.found()[this.foundAt()] : undefined;
    if (this.paying()) return void this.pay();
    const asking = this.asking();
    if (asking) return this.answerQty(asking, value);
    if (this.naming()) return this.answerBuyer(value);
    if (this.cutting()) return this.answerOff(value);
    // With the list of bills open, Enter alone takes one; a scan is the first item of a new bill.
    if (this.aside() && !value) return void this.resume();
    this.aside.set(null);
    // An empty field with items under it: they were found by voice.
    if (!value && !chosen) return;
    this.clearField();
    if (chosen) return this.add(chosen);
    // A question that fails is said, and does not hold up the scans behind it.
    this.queue = this.queue.then(async () => {
      const item = (await this.counter.scan(value)) ?? only(/\p{L}/u.test(value) ? await this.counter.search(value) : []);
      if (item) {
        this.missed.update((all) => all.filter((m) => m !== value));
        this.add(item);
        if (this.asking()) await new Promise<void>((done) => (this.answered = done));
      }
      else this.missed.update((all) => [...all.filter((m) => m !== value), value]);
    }).catch(() => this.stopped());
  }

  /** Taken from the list with the mouse. */
  protected choose(item: Item): void {
    this.clearField();
    this.add(item);
  }

  /** A key of its own: one of the item, or the question how much of it. In its turn, like a scan. */
  protected press(i: number): void {
    if (this.special() || this.paying() || this.busy() || !this.quick()[i]) return;
    this.clearField();
    this.queue = this.queue.then(async () => {
      if (this.special() || this.paying()) return;
      // Asked anew: a price may have changed since the keys were drawn.
      const keys = await this.counter.quickKeys();
      this.quick.set(keys);
      const item = keys[i]?.item;
      if (!item) return this.notice.set({ kind: 'error', text: this.t('quick.gone') });
      this.add(item);
      if (this.asking()) await new Promise<void>((done) => (this.answered = done));
    }).catch(() => this.stopped());
  }

  /** Never touches the field: when a scan is answered, the first digits of the next one are already in it. */
  private add(item: Item): void {
    this.notice.set(null);
    if (soldInParts(item.unit)) return this.asking.set({ item, line: null });
    // The same packet again is one more of it.
    const same = this.lines().findIndex((l) => l.item.variantId === item.variantId);
    if (same >= 0) {
      this.lines.update((all) => all.map((l, i) => (i === same ? { ...l, qtyMilli: l.qtyMilli + 1000 } : l)));
      this.at.set(same);
    } else this.append({ item, qtyMilli: 1000, off: null });
    this.keep();
  }

  private answerQty(asking: { item: Item; line: number | null }, value: string): void {
    const qty = qtyMilli(value, asking.item.unit);
    if (qty === null) return this.notice.set({ kind: 'error', text: this.t('qty.wrong', { unit: this.unit(asking.item) }) });
    this.notice.set(null);
    if (asking.line === null) this.append({ item: asking.item, qtyMilli: qty, off: null });
    else this.lines.update((all) => all.map((l, i) => (i === asking.line ? { ...l, qtyMilli: qty } : l)));
    this.endAsking();
    this.clearField();
    this.keep();
  }

  private append(line: ShownLine): void {
    this.lines.update((all) => [...all, line]);
    this.at.set(this.lines().length - 1);
  }

  /** The bill as it stands goes to the disk: a power cut loses no line. */
  private keep(): void {
    void this.counter.draft(this.sent(), this.buyer(), this.whole(), this.customer()?.id).catch(() => this.stopped());
  }

  /** The store did not answer: nothing on this screen can be trusted to be kept. */
  private stopped(): void {
    this.notice.set({ kind: 'error', text: this.t('stopped') });
  }

  // ---- by voice ----

  /** Hears as long as the key or the button is held (ADR-047). It only fills the list under the field: a person chooses. */
  protected listen(): void {
    if (!this.voice() || this.hearing() || this.away() || this.special() || this.paying() || this.busy()) return;
    this.clearField();
    this.notice.set(null);
    this.hearing.set('listens');
    const mic = new Mic();
    this.mic = { mic, open: mic.open().then(() => true, () => false), until: setTimeout(() => void this.heardAll(), 7_000) };
  }

  protected async heardAll(): Promise<void> {
    const now = this.mic;
    if (!now) return;
    this.mic = null;
    clearTimeout(now.until);
    const pcm = now.mic.stop();
    const no = this.searchNo;
    this.hearing.set('thinks');
    try {
      if (!(await now.open)) return this.notice.set({ kind: 'error', text: this.t('voice.noMic') });
      // Shorter than any name: the key was only touched.
      if (pcm.length < 4_800) return this.notice.set({ kind: 'info', text: this.t('voice.hold') });
      const heard = await this.counter.hear(pcm);
      // Something was typed, scanned or opened meanwhile: that goes first.
      if (no !== this.searchNo || this.away() || this.special() || this.paying()) return;
      if (!heard) return this.notice.set({ kind: 'error', text: this.t('voice.failed') });
      if (heard.items.length === 0) return this.notice.set({ kind: 'info', text: heard.said ? this.t('voice.unknown', { said: heard.said }) : this.t('voice.nothing') });
      this.notice.set({ kind: 'info', text: this.t('voice.said', { said: heard.said }) });
      this.found.set(heard.items);
      this.foundFor = '';
      this.foundAt.set(0);
    } catch {
      this.notice.set({ kind: 'error', text: this.t('voice.failed') });
    } finally {
      this.hearing.set(null);
    }
  }

  protected keyUp(event: KeyboardEvent): void {
    if (event.key === 'Insert') void this.heardAll();
  }

  // ---- the keys ----

  protected key(event: KeyboardEvent): void {
    this.touch();
    if (this.away()) return;
    if (event.ctrlKey && event.key.toLowerCase() === 'l') {
      event.preventDefault();
      return this.afterScans(() => this.lock());
    }
    if (event.ctrlKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      return this.afterScans(() => this.openSetup('quick'));
    }
    // By the place of the key: with Shift the figure is another sign. AltGr writes letters and comes with Ctrl.
    const figure = event.altKey && !event.ctrlKey ? /^Digit(\d)$/.exec(event.code)?.[1] : undefined;
    if (figure !== undefined) {
      event.preventDefault();
      return event.repeat ? undefined : this.press((Number(figure) + 9) % 10 + (event.shiftKey ? 10 : 0));
    }
    if (event.ctrlKey && event.key.toLowerCase() === 'p') {
      event.preventDefault();
      return this.afterScans(() => this.openSetup('sheet'));
    }
    if (event.key === 'Insert' && this.voice()) {
      event.preventDefault();
      return event.repeat ? undefined : this.listen();
    }
    const act = this.actionFor(event);
    if (!act) return;
    event.preventDefault();
    if (!this.busy()) act();
  }

  /** What was scanned before the key belongs to the bill; what is scanned after it waits until the work is done. */
  private afterScans(work: () => void | Promise<void>): void {
    this.queue = this.queue.then(work);
  }

  private actionFor(event: KeyboardEvent): (() => void) | null {
    const idle = !this.special() && !this.paying();
    const mode = MODES.find((m) => m.key === `${event.shiftKey ? 'Shift ' : ''}${event.key}`)?.mode ?? (event.shiftKey ? undefined : MODES.find((m) => m.key === event.key)?.mode);
    // Without a bill: someone pays on their account.
    if (mode === 'kadan' && idle && this.lines().length === 0) return () => this.afterScans(() => (this.lines().length > 0 ? this.startPaying(mode) : this.openAccounts()));
    // The key of cash with nothing to pay: the drawer itself.
    if (mode === 'cash' && idle && this.lines().length === 0) return () => this.afterScans(() => (this.lines().length > 0 ? this.startPaying(mode) : this.openSetup('shift')));
    if (mode) return this.lines().length > 0 && !this.special() ? () => this.afterScans(() => this.startPaying(mode)) : null;
    switch (event.key) {
      case 'Enter': return (event.target as HTMLElement).tagName === 'BUTTON' ? null : () => this.enter();
      case 'Escape': return () => this.escape();
      case 'F1': return () => this.back();
      case 'F2': return idle ? () => this.afterScans(() => this.askQty()) : null;
      case 'F3': return idle ? () => this.afterScans(() => this.askOff(event.shiftKey)) : null;
      case 'F5': return idle ? () => this.afterScans(() => this.holdOrTake()) : () => undefined;
      case 'F4': return idle ? () => this.afterScans(() => this.askBuyer()) : null;
      // With a bill on the screen it waits: goods of one buyer come back, and another one's bill is not mixed up with it.
      case 'F9': return event.shiftKey ? (idle ? () => this.afterScans(() => this.openReturns()) : () => undefined) : () => void this.printAgain();
      case 'F10': return () => (this.paying() ? void this.pay() : this.afterScans(() => this.startPaying('cash')));
      case 'F11': return () => this.afterScans(() => this.openSetup('shop'));
      case 'F12': return () => this.afterScans(() => this.openSetup('printer'));
      case 'Delete': return idle && !this.typed() ? () => this.afterScans(() => this.remove()) : null;
      case 'ArrowDown': return () => this.move(1);
      case 'ArrowUp': return () => this.move(-1);
      default: return null;
    }
  }

  private move(by: number): void {
    const within = (n: number, length: number) => Math.max(0, Math.min(length - 1, n));
    const aside = this.aside();
    if (aside) this.asideAt.update((n) => within(n + by, aside.length));
    else if (this.found().length > 0) this.foundAt.update((n) => within(n + by, this.found().length));
    else if (!this.paying() && !this.special()) this.at.update((n) => within(n + by, this.lines().length));
  }

  protected askQty(): void {
    const line = this.lines()[this.at()];
    if (!line) return;
    this.clearField();
    this.asking.set({ item: line.item, line: this.at() });
  }

  protected remove(): void {
    if (!this.lines()[this.at()]) return;
    this.lines.update((all) => all.filter((_, i) => i !== this.at()));
    this.at.update((n) => Math.max(0, Math.min(n, this.lines().length - 1)));
    // An emptied bill belongs to nobody: the next buyer must not get the name of the last.
    if (this.lines().length === 0) this.empty();
    this.keep();
  }

  private endAsking(): void {
    this.asking.set(null);
    this.answered?.();
    this.answered = null;
  }

  protected escape(): void {
    // Paying or asking is left first; messages that must not be missed go with an Esc of their own.
    if (!this.paying() && !this.special() && !this.typed()) {
      if (this.missed().length > 0) this.missed.set([]);
      else this.unprinted.set([]);
    }
    this.back();
  }

  protected back(): void {
    this.endAsking();
    this.naming.set(null);
    this.cutting.set(null);
    this.aside.set(null);
    this.paying.set(null);
    this.payments.set([]);
    this.clearField();
    if (this.notice()?.kind === 'error') this.notice.set(null);
  }

  // ---- the printer's page and the shop's ----

  protected openSetup(what: 'printer' | 'shop' | 'shift' | 'returns' | 'sheet' | 'quick'): void {
    if (this.special() || this.paying() || this.busy()) return;
    this.clearField();
    this.settingUp.set(what);
  }

  protected openReturns(): void {
    if (this.lines().length > 0) return this.notice.set({ kind: 'info', text: this.t('returns.first') });
    this.openSetup('returns');
  }

  /** The credit note is saved: its paper comes, and the drawer opens where cash goes back. */
  protected gaveBack(note: { id: string; number: string; grandPaise: number; mode: Mode }): void {
    this.closeSetup();
    this.notice.set({ kind: 'done', text: this.t(note.mode === 'kadan' ? 'returns.doneKadan' : 'returns.done', { number: note.number, amount: this.inr(note.grandPaise), mode: this.t(note.mode) }) });
    if (this.printer()) void this.print(note.id, note.number);
  }

  protected closeSetup(): void {
    const joined = (this.account()?.removed ?? true) && this.settingUp() === 'shop';
    this.settingUp.set(null);
    void this.lookAtKeys();
    // A bill on the screen is the counter's own; only one that is empty is read again.
    if (joined && this.lines().length === 0) return void this.look();
    void this.counter.state().then((s) => {
      this.printer.set(s.printer);
      this.account.set(s.account);
      this.clock.set(s.clock);
      this.usePeople(s);
    }, () => this.stopped());
  }

  // ---- the buyer ----

  protected askBuyer(then: Mode | null = null): void {
    if (this.lines().length === 0 || this.special()) return;
    this.found.set([]);
    this.notice.set(then ? { kind: 'info', text: this.t('problem.RECIPIENT') } : null);
    const b = this.buyer();
    this.doubted = '';
    this.naming.set({ step: 'who', gstin: null, name: b?.name ?? '', address: b?.address ?? '', then });
    this.fill(b?.gstin ?? b?.name ?? '');
    this.field()?.nativeElement.select();
  }

  /** One thing after the other; an emptied first answer takes the buyer off the bill. */
  private answerBuyer(typed: string): void {
    const naming = this.naming();
    if (!naming) return;
    const value = oneLine(typed);
    const next = (now: NonNullable<ReturnType<typeof this.naming>>, text: string) => {
      this.notice.set(null);
      this.naming.set(now);
      this.fill(text);
      this.field()?.nativeElement.select();
    };
    const wrong = (key: string) => this.notice.set({ kind: 'error', text: this.t(key) });
    switch (naming.step) {
      case 'who': {
        if (value === '' && this.buyer()) {
          this.buyer.set(null);
          this.back();
          return this.keep();
        }
        const code = value.toUpperCase().replace(/\s/g, '');
        // Two figures, letters and figures, and nothing else: that was meant as a GSTIN.
        if (this.taxMode() !== 'unregistered' && /^\d{2}[A-Z][A-Z0-9]{5,}$/.test(code)) {
          if (!isGstin(code)) return wrong('buyer.gstinWrong');
          if (!gstinFits(code) && this.doubted !== code) {
            this.doubted = code;
            return wrong('buyer.gstinDoubt');
          }
          const known = { ...naming, step: 'name' as const, gstin: code };
          next(known, naming.name);
          // A business that bought here before, or is among the customers, need not be written again.
          void this.counter.business(code).then((b) => {
            if (b && this.naming() === known && !naming.name && !this.typed()) next({ ...known, address: b.address }, b.name);
          }, () => undefined);
          return;
        }
        if (!isWords(value)) return wrong('buyer.wrong');
        return next({ ...naming, step: 'address', name: value }, naming.address);
      }
      case 'name':
        if (!isWords(value)) return wrong('buyer.wrong');
        return next({ ...naming, step: 'address', name: value }, naming.address);
      case 'address': {
        if (!isWords(value)) return wrong('buyer.wrong');
        const known = { ...naming, address: value };
        // Only a regular taxpayer may supply another State: for others there is nothing to ask.
        if (this.taxMode() !== 'regular') return this.named(known, null);
        const code = (naming.gstin === (this.buyer()?.gstin ?? null) ? this.buyer()?.stateCode : null) ?? naming.gstin?.slice(0, 2) ?? this.stateCode();
        return next({ ...known, step: 'state' }, stateName(code) ?? '');
      }
      case 'state': {
        const found = stateOf(value);
        if (!found) return wrong('buyer.stateWrong');
        return this.named(naming, found.code === this.stateCode() ? null : found.code);
      }
    }
  }

  private named({ gstin, name, address, then }: NonNullable<ReturnType<typeof this.naming>>, stateCode: string | null): void {
    this.notice.set(null);
    this.buyer.set({ name, address, ...(gstin ? { gstin } : {}), ...(stateCode ? { stateCode } : {}) });
    this.naming.set(null);
    this.clearField();
    this.keep();
    if (then) this.startPaying(then);
  }

  // ---- discounts ----

  /** What belongs to one bill goes with it: the next buyer gets neither the name nor the discount of the last. */
  private empty(): void {
    this.buyer.set(null);
    this.whole.set(null);
    this.allowedPercent.set(0);
    this.customer.set(null);
    this.kadanOk = 0;
  }

  private tooMuch(offs: ReadonlyArray<Off | null>, whole: Off | null, percent = Math.max(this.discountPercent(), this.allowedPercent())): boolean {
    return tooMuchOff(this.lines().map(lineOf), offs, whole, percent);
  }

  /** Beyond what the counter may give: a manager is asked, where there is one and the discount is one a shop may give. */
  private refuseOrAsk(offs: Array<Off | null>, whole: Off | null): void {
    let percent = Math.ceil(this.discountPercent());
    while (percent <= 90 && this.tooMuch(offs, whole, percent)) percent++;
    if (this.approvers().length > 0 && percent <= 90) {
      this.notice.set(null);
      return this.approving.set({ offs, whole, percent });
    }
    this.notice.set({ kind: 'error', text: this.t('problem.DISCOUNT_LIMIT', { percent: this.approvers().length > 0 ? 90 : this.discountPercent() }) });
  }

  protected askOff(whole: boolean): void {
    if (this.lines().length === 0 || this.special() || this.paying()) return;
    if (this.discountPercent() === 0 && this.approvers().length === 0) return this.notice.set({ kind: 'info', text: this.t('off.none') });
    this.found.set([]);
    this.notice.set(null);
    const line = whole ? null : this.at();
    this.cutting.set({ line });
    const now = line === null ? this.whole() : this.lines()[line].off;
    this.fill(now ? discountText(now).replace('₹', '') : '');
    this.field()?.nativeElement.select();
  }

  /** An emptied field takes the discount away. */
  private answerOff(value: string): void {
    const cutting = this.cutting();
    if (!cutting) return;
    const off = value === '' ? null : discountTyped(value);
    if (value !== '' && !off) return this.notice.set({ kind: 'error', text: this.t('off.wrong') });
    const offs = this.offs().map((o, i) => (i === cutting.line ? off : o));
    const whole = cutting.line === null ? off : this.whole();
    if (off && this.tooMuch(offs, whole)) return this.refuseOrAsk(offs, whole);
    this.takeOff(offs, whole);
  }

  private takeOff(offs: ReadonlyArray<Off | null>, whole: Off | null): void {
    this.notice.set(null);
    this.whole.set(whole);
    this.lines.update((all) => all.map((l, i) => ({ ...l, off: offs[i] })));
    this.cutting.set(null);
    this.clearField();
    this.keep();
  }

  // ---- bills put aside ----

  /** With a bill on the screen: aside with it. Without: which one is to come back? */
  protected async holdOrTake(): Promise<void> {
    if (this.special() || this.paying() || this.busy()) return;
    this.busy.set(true);
    try {
      if (this.lines().length > 0) {
        await this.counter.hold(this.sent(), this.buyer(), this.whole(), this.customer()?.id);
        this.lines.set([]);
        this.empty();
        this.at.set(0);
        this.clearField();
        this.held.update((n) => n + 1);
        this.notice.set({ kind: 'info', text: this.t('held.done') });
        return;
      }
      const all = await this.counter.held();
      this.held.set(all.length);
      if (all.length === 0) return this.notice.set({ kind: 'info', text: this.t('held.none') });
      this.clearField();
      this.notice.set(null);
      this.asideAt.set(0);
      this.aside.set(all);
    } catch {
      this.stopped();
    } finally {
      this.busy.set(false);
    }
  }

  /** The button does what the key does, after the scans before it. */
  protected holdKey(): void {
    this.afterScans(() => this.holdOrTake());
  }

  protected async resume(at = this.asideAt()): Promise<void> {
    const chosen = this.aside()?.[at];
    if (!chosen || this.busy()) return;
    if (this.lines().length > 0) return this.aside.set(null);
    this.busy.set(true);
    try {
      if (!(await this.counter.resume(chosen.id))) return this.stopped();
      this.show(await this.counter.state());
      this.aside.set(null);
      this.clearField();
      // Something it held may not be sold any more.
      this.notice.set(this.lines().length < chosen.lines ? { kind: 'error', text: this.t('held.less', { count: chosen.lines - this.lines().length }) } : null);
    } catch {
      this.stopped();
    } finally {
      this.busy.set(false);
    }
  }

  protected whoOf = (h: Held) => (this.lang() === 'ta' && h.who.nameTa ? h.who.nameTa : h.who.name);

  // ---- the money ----

  protected startPaying(mode: Mode): void {
    if (this.lines().length === 0 || this.special()) return;
    // What would refuse the bill is said before the money is taken. The counter looks again when it saves.
    const [a, clock] = [this.account(), this.clock()];
    const stands = a?.removed ? 'REMOVED' : clock && clock.kind !== 'off' ? 'CLOCK' : a?.gaps.length ? 'SHOP_GAPS' : this.shiftRequired() && !this.shiftSince() ? 'NO_SHIFT' : this.tooMuch(this.offs(), this.whole()) ? 'DISCOUNT_LIMIT' : null;
    if (stands === 'DISCOUNT_LIMIT') return this.refuseOrAsk(this.offs(), this.whole());
    if (stands === 'NO_SHIFT') return this.openSetup('shift');
    if (stands) return this.notice.set({ kind: 'error', text: this.t(`problem.${stands}`, { percent: this.discountPercent() }) });
    if (a?.toBusinesses && forEInvoice(this.buyer() as { gstin?: string } | null, this.lines().map((l) => l.item))) return this.notice.set({ kind: 'error', text: this.t(`problem.${a.toBusinesses}`) });
    // A registered buyer claims the tax back by the HSN code of each item.
    const without = this.buyer()?.gstin && this.taxMode() === 'regular' ? this.lines().find((l) => (l.item.ratePercent > 0 || l.item.cessPercent > 0) && !/^\d{4,8}$/.test(l.item.hsnCode ?? '')) : undefined;
    if (without) return this.notice.set({ kind: 'error', text: this.t('problem.HSN', { name: this.nameOf(without.item) }) });
    // The law asks who buys before the money is taken, not after.
    if (!this.buyer() && needsRecipient(this.totals().lines)) return this.askBuyer(mode);
    if (mode === 'kadan' && !this.customer()) return this.choosing.set('bill');
    this.paying.set(mode);
    this.found.set([]);
    this.notice.set(null);
    // Cash is counted; a card or UPI is asked for what is still to come.
    this.fill(mode === 'cash' ? '' : (this.duePaise() / 100).toFixed(2));
    this.field()?.nativeElement.select();
  }

  /** Enter or F10 while paying: a part leaves the rest to come, the whole ends the bill. */
  protected async pay(): Promise<void> {
    const mode = this.paying();
    if (!mode || this.busy()) return;
    const due = this.duePaise();
    const typed = this.typed().trim();
    // Nothing typed for cash means the exact amount was handed over.
    const got = typed === '' && mode === 'cash' ? due : amountPaise(typed);
    if (got === null || got <= 0) return this.notice.set({ kind: 'error', text: this.t('amount.wrong') });
    if (mode !== 'cash' && got > due) return this.notice.set({ kind: 'error', text: this.t('amount.much') });
    if (mode === 'kadan') {
      const c = this.customer();
      if (!c) return this.choosing.set('bill');
      const kadan = got + this.payments().reduce((n, p) => n + (p.mode === 'kadan' ? p.amountPaise : 0), 0);
      const owed = c.balancePaise + kadan;
      if (overLimit(c.limitPaise, c.balancePaise, kadan) && this.kadanOk < owed) {
        if (this.approvers().length > 0) return this.allowing.set(owed);
        // Nobody to ask: the person at the counter is told, and says it again.
        this.kadanOk = owed;
        return this.notice.set({ kind: 'error', text: this.t('kadan.over', { name: this.customerName(c), owed: this.inr(owed), limit: this.inr(c.limitPaise ?? 0) }) });
      }
    }
    const payments = [...this.payments(), { mode, amountPaise: Math.min(got, due), ...(got > due ? { tenderedPaise: got } : {}) }];
    if (got < due) {
      this.payments.set(payments);
      this.startPaying(mode === 'cash' ? (this.customer() ? 'kadan' : 'upi') : 'cash');
      return;
    }
    this.busy.set(true);
    try {
      const result = await this.counter.save(this.sent(), payments, this.buyer(), this.whole(), this.customer()?.id, this.kadanOk > 0);
      if (!result.ok) {
        const known = ['REMOVED', 'LOCKED', 'CLOCK', 'SHOP_GAPS', 'NO_SHIFT', 'DISCOUNT_LIMIT', 'ABOVE_MRP', 'ITEM_GONE', 'RECIPIENT', 'GSTIN', 'OTHER_STATE', 'CUSTOMER', 'KADAN_LIMIT', 'PAYMENT_TOTAL', 'E_INVOICE', 'TURNOVER'].find((p) => (result.problems as string[]).includes(p));
        this.back();
        if (known === 'LOCKED') this.locked.set(true);
        return this.notice.set({ kind: 'error', text: this.t(`problem.${known ?? 'other'}`, { percent: this.discountPercent() }) });
      }
      this.lines.set([]);
      this.empty();
      this.missed.set([]);
      this.at.set(0);
      this.back();
      this.waiting.set(result.waiting);
      this.notice.set({ kind: 'done', text: this.t('saved', { number: result.number }), change: got - Math.min(got, due) });
      // The bill is safe; the next buyer does not wait for the paper.
      if (this.printer()) void this.print(result.id, result.number);
    } catch {
      this.back();
      this.notice.set({ kind: 'error', text: this.t('problem.other') });
    } finally {
      this.busy.set(false);
    }
  }

  // ---- on somebody's account ----

  protected customerName = (c: KadanCustomer) => (this.lang() === 'ta' && c.nameTa ? c.nameTa : c.name);

  protected openAccounts(): void {
    if (this.special() || this.paying() || this.busy()) return;
    this.clearField();
    this.notice.set(null);
    this.choosing.set('account');
  }

  /** Whose bill it is; the part on their account comes next. What was paid so far stays. */
  protected choseCustomer(c: KadanCustomer): void {
    this.choosing.set(null);
    this.customer.set(c);
    this.kadanOk = 0;
    this.keep();
    this.startPaying('kadan');
  }

  protected allowWith = (id: string, pin: string) => this.counter.allowKadan(id, pin, this.customer()?.id ?? '', this.allowing() ?? 0);
  protected allowed(): void {
    this.kadanOk = this.allowing() ?? 0;
    this.allowing.set(null);
    void this.pay();
  }

  protected received(p: { id: string; number: string; amountPaise: number; owedPaise: number; mode: Mode }): void {
    this.choosing.set(null);
    this.notice.set({ kind: 'done', text: this.t(p.owedPaise < 0 ? 'accounts.doneAdvance' : 'accounts.done', { number: p.number, amount: this.inr(p.amountPaise), owed: this.inr(Math.abs(p.owedPaise)) }) });
    if (this.printer()) void this.print(p.id, p.number);
  }

  // ---- the receipt ----

  /** One after the other: F9 during the first receipt asks for a second one, marked as a copy. */
  private print(id: string | null, number?: string, told?: boolean): Promise<void> {
    return (this.paper = this.paper.then(() => this.printOne(id, number, told)));
  }

  /** Printing can fail in many ways, and none of them undoes the bill. */
  private async printOne(id: string | null, number = '', told = false): Promise<void> {
    let went = false;
    try {
      const job = await this.counter.receipt(id, this.lang());
      if (!job) return this.notice.set({ kind: 'info', text: this.t('print.nothing') });
      ({ billId: id, number } = job);
      went = await this.counter.print(job.billId, this.lang(), job.rows && (await drawReceipt(job.rows, job.dots)));
    } catch (error) {
      console.error(error);
    }
    this.unprinted.update((all) => [...all.filter((b) => b.id !== id), ...(went || id === null ? [] : [{ id, number }])]);
    if (went && told) this.notice.set({ kind: 'info', text: this.t('printed', { number }) });
  }

  /** F9: what did not come, or else the last bill once more. */
  protected async printAgain(): Promise<void> {
    if (!this.printer()) return this.notice.set({ kind: 'info', text: this.t('print.none') });
    const waiting = this.unprinted()[0];
    await this.print(waiting?.id ?? null, waiting?.number, true);
  }

  /** At once in the field itself, not when the screen is drawn next: what is typed before that would be mixed with it. */
  private fill(text: string): void {
    const field = this.field()?.nativeElement;
    if (field) field.value = text;
    this.typed.set(text);
  }

  private clearField(): void {
    this.fill('');
    this.found.set([]);
    this.searchNo++;
  }

  private focus(): void {
    this.field()?.nativeElement.focus();
  }
}

function lineOf({ item, qtyMilli: qty }: ShownLine): BillLineInput {
  return { variantId: item.variantId, name: item.name, nameTa: item.nameTa, unit: item.unit, hsnCode: item.hsnCode, qtyMilli: qty, pricePaise: item.pricePaise, mrpPaise: item.mrpPaise, discountPaise: 0, ratePercent: item.ratePercent, cessPercent: item.cessPercent };
}

/** By code, or by the start of the name where only one State begins so. */
function stateOf(typed: string): { code: string; name: string } | null {
  const text = typed.trim().toLowerCase();
  if (!text) return null;
  const all = states();
  const exact = all.find((s) => s.code === text || s.name.toLowerCase() === text);
  const begins = all.filter((s) => s.name.toLowerCase().startsWith(text));
  return exact ?? (begins.length === 1 ? begins[0] : null);
}

const only = (items: Item[]): Item | null => (items.length === 1 ? items[0] : null);

function startLang(): Lang {
  const kept = localStorage.getItem('wso.lang');
  return isLang(kept) ? kept : navigator.languages.some((l) => l.startsWith('ta')) ? 'ta' : 'en';
}
