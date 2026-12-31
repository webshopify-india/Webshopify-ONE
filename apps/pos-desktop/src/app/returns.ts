import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { formatInr, posDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import { isWords, oneLine, type BillLine } from '@webshopify-one/pos/bill';
import { creditOf, returnedByLine, type RefundMode, type ReturnedLine } from '@webshopify-one/pos/credit';
import type { CounterBridge, FoundBill, FoundElsewhere, GiveBack, GiveBackResult, Person, PinResult, SoldBill } from '../../counter/contract';
import { PinPage } from './pin';
import { indianTime } from './time';
import { qtyMilli, qtyText } from './typed';

/** Goods come back: find the bill, say what came back and why, and give the money. The bill itself is never changed. */
@Component({
  selector: 'ws-returns',
  imports: [PinPage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'key($event)' },
  templateUrl: './returns.html',
  styleUrls: ['./setup.scss', './shift.scss', './returns.scss'],
})
export class ReturnsPage implements OnInit {
  readonly lang = input.required<Lang>();
  /** Those who may allow it; with none, nobody is asked. */
  readonly approvers = input.required<Person[]>();
  readonly closed = output<void>();
  readonly given = output<{ id: string; number: string; grandPaise: number; mode: RefundMode }>();
  private readonly page = inject(DOCUMENT);
  private readonly counter = this.page.defaultView?.counter as CounterBridge;
  /** Onto the account only where the bill was on one. */
  protected readonly modes = computed((): readonly RefundMode[] => (this.bill()?.onAccount ? ['kadan', 'cash', 'upi', 'card'] : ['cash', 'upi', 'card']));

  protected readonly text = signal('');
  protected readonly found = signal<FoundBill[]>([]);
  /** Bills of the other counters, once they were asked for; null: the list is this counter's. */
  protected readonly others = signal<FoundElsewhere[] | null>(null);
  protected readonly asked = signal(false);
  protected readonly at = signal(0);
  protected readonly bill = signal<SoldBill | null>(null);
  /** What was typed for each line of the bill; empty: nothing of it came back. */
  protected readonly typed = signal<string[]>([]);
  protected readonly mode = signal<RefundMode>('cash');
  protected readonly reason = signal('');
  protected readonly restock = signal(true);
  protected readonly name = signal('');
  protected readonly address = signal('');
  protected readonly busy = signal(false);
  protected readonly told = signal<string | null>(null);
  protected readonly asking = signal<GiveBack | null>(null);
  private searchNo = 0;
  /** What the last question to the counter came to, for the page of the PIN to pass on. */
  private done: Extract<GiveBackResult, { ok: true }> | null = null;

  protected readonly left = computed(() => {
    const b = this.bill();
    const was = returnedByLine(b?.returned ?? []);
    return b?.lines.map((l, i) => l.qtyMilli - (was.get(i + 1) ?? 0)) ?? [];
  });
  /** The lines that came back; null where something typed is no quantity, or more than is left. */
  protected readonly wanted = computed((): ReturnedLine[] | null => {
    const out: ReturnedLine[] = [];
    for (const [i, l] of (this.bill()?.lines ?? []).entries()) {
      const value = (this.typed()[i] ?? '').trim();
      if (value === '' || /^0+$/.test(value)) continue;
      const qty = qtyMilli(value, l.unit);
      if (qty === null || qty > this.left()[i]) return null;
      out.push({ lineNo: i + 1, qtyMilli: qty });
    }
    return out;
  });
  /** What the buyer gets. The counter works it out again when it saves. */
  protected readonly amount = computed(() => {
    const [b, wanted] = [this.bill(), this.wanted()];
    const credit = b && wanted && wanted.length > 0 ? creditOf(b, b.returned, wanted) : null;
    return credit && typeof credit !== 'string' ? credit.grandPaise : 0;
  });

  protected t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, this.lang(), key, params);
  protected inr = (paise: number) => formatInr(paise / 100);
  protected when = indianTime;
  protected qty = qtyText;
  protected value = (event: Event) => (event.target as HTMLInputElement).value;
  protected counterOf = (f: FoundBill) => ('counter' in f ? (f as FoundElsewhere).counter : null);
  protected nameOf = (l: BillLine) => (this.lang() === 'ta' && l.nameTa ? l.nameTa : l.name);

  ngOnInit(): void {
    this.search('');
    this.focus('#find-bill');
  }

  private focus(selector: string): void {
    setTimeout(() => {
      const field = this.page.querySelector<HTMLInputElement>(`ws-returns ${selector}`);
      field?.focus();
      if (field?.type === 'text') field.select();
    });
  }

  protected key(event: KeyboardEvent): void {
    if (this.asking()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (this.bill()) return this.other();
      return this.closed.emit();
    }
    if (event.key === 'F9' && !this.bill()) {
      event.preventDefault();
      return void this.lookElsewhere();
    }
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (by && !this.bill()) {
      event.preventDefault();
      this.at.update((n) => Math.max(0, Math.min((this.others() ?? this.found()).length - 1, n + by)));
    }
  }

  protected search(text: string): void {
    this.text.set(text);
    this.told.set(null);
    this.others.set(null);
    const no = ++this.searchNo;
    void this.counter.findBills(text).then((all) => {
      if (no !== this.searchNo) return;
      this.found.set(all);
      this.at.set(0);
    }, () => this.told.set(this.t('stopped')));
  }

  /** Bills of the shop's other counters. They are in the cloud, so it needs the line. */
  protected async lookElsewhere(): Promise<void> {
    if (this.asked()) return;
    if (this.text().replace(/[^A-Za-z0-9/]/g, '').length < 4) {
      this.told.set(this.t('returns.longer'));
      return this.focus('#find-bill');
    }
    const no = this.searchNo;
    this.told.set(null);
    this.asked.set(true);
    const result = await this.counter.askElsewhere(this.text()).catch(() => null);
    this.asked.set(false);
    // Another number was typed meanwhile.
    if (no !== this.searchNo) return;
    if (!result?.ok) return this.told.set(this.t('returns.OFFLINE'));
    this.others.set(result.found);
    this.at.set(0);
    if (result.found.length === 0) this.told.set(this.t('returns.nowhere'));
    this.focus('#find-bill');
  }

  protected async choose(i = this.at()): Promise<void> {
    // The list may still be that of the text before.
    const no = this.searchNo;
    const all: FoundBill[] = this.others() ?? (await this.counter.findBills(this.text()).catch(() => []));
    const chosen = no === this.searchNo ? all[i] : undefined;
    const b = chosen ? await this.counter.soldBill(chosen.id).catch(() => null) : null;
    if (!b) return this.told.set(this.t('returns.notFound'));
    this.told.set(null);
    this.typed.set(b.lines.map(() => ''));
    this.name.set(b.buyer?.name ?? '');
    this.address.set(b.buyer?.address ?? '');
    this.bill.set(b);
    this.mode.set(b.onAccount ? 'kadan' : 'cash');
    this.focus('.came:not(:disabled)');
  }

  /** Back to the list of bills. */
  protected other(): void {
    this.bill.set(null);
    this.told.set(null);
    this.focus('#find-bill');
  }

  protected set(i: number, text: string): void {
    this.typed.update((all) => all.map((t, k) => (k === i ? text : t)));
    this.told.set(null);
  }

  protected everything(): void {
    this.typed.set(this.left().map((q) => (q > 0 ? qtyText(q) : '')));
    this.focus('#why');
  }

  protected async give(): Promise<void> {
    const b = this.bill();
    if (!b || this.busy()) return;
    const wanted = this.wanted();
    const stop = (key: string, field: string) => {
      this.told.set(this.t(key));
      this.focus(field);
    };
    if (wanted === null) return stop('returns.QTY', '.came[aria-invalid=true]');
    if (wanted.length === 0 || this.amount() === 0) return stop('returns.NOTHING', '.came:not(:disabled)');
    if (!isWords(oneLine(this.reason()))) return stop('returns.REASON', '#why');
    const buyer = { name: oneLine(this.name()), address: oneLine(this.address()) };
    const named = isWords(buyer.name) && isWords(buyer.address);
    if (!named && (b.buyerNeeded || buyer.name || buyer.address)) return stop('returns.RECIPIENT', isWords(buyer.name) ? '#who-address' : '#who');
    const request: GiveBack = { billId: b.id, lines: wanted, mode: this.mode(), reason: this.reason(), restock: this.restock(), buyer: named ? buyer : null };
    if (this.approvers().length > 0) return this.asking.set(request);
    if (await this.ask(request, null)) this.finish();
  }

  protected bad = (i: number) => {
    const [value, l] = [(this.typed()[i] ?? '').trim(), this.bill()?.lines[i]];
    if (!l || value === '' || /^0+$/.test(value)) return false;
    const qty = qtyMilli(value, l.unit);
    return qty === null || qty > this.left()[i];
  };

  /** True: it is saved. False: said why not. */
  private async ask(request: GiveBack, approver: { id: string; pin: string } | null): Promise<GiveBackResult | null> {
    this.busy.set(true);
    try {
      const result = await this.counter.giveBack(request, approver);
      if (result.ok) {
        this.done = result;
        return result;
      }
      if (result.problem === 'PIN') return result;
      const known = ['QTY', 'NOTHING', 'REASON', 'RECIPIENT', 'TOO_LATE', 'BILL_GONE', 'APPROVER', 'OFFLINE'].includes(result.problem);
      this.told.set(this.t(known ? `returns.${result.problem}` : result.problem === 'NOT_SAVED' ? 'returns.NOT_SAVED' : `problem.${result.problem}`));
    } catch {
      this.told.set(this.t('stopped'));
    } finally {
      this.busy.set(false);
    }
    return null;
  }

  /** The manager's PIN goes with the goods: it allows these and no others. */
  protected allowWith = async (id: string, pin: string): Promise<PinResult> => {
    const request = this.asking();
    const result = request && (await this.ask(request, { id, pin }));
    if (result && !result.ok && result.problem === 'PIN') return result.pin;
    // Whatever else keeps it from being done is said on the page of the goods.
    if (!result) this.asking.set(null);
    return { answer: 'ok', until: null };
  };

  protected finish(): void {
    const done = this.done;
    this.asking.set(null);
    if (done) this.given.emit({ id: done.id, number: done.number, grandPaise: done.grandPaise, mode: this.mode() });
  }
}
