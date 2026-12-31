import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject, input, output, signal } from '@angular/core';
import { formatInr, posDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import type { AccountPayment, CounterBridge } from '../../counter/contract';
import type { KadanCustomer } from '@webshopify-one/pos/kadan';
import { amountPaise } from './typed';

/** Customers of the shop: whose bill this is, or, without a bill, who pays on their account. */
@Component({
  selector: 'ws-accounts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'key($event)' },
  templateUrl: './accounts.html',
  styleUrls: ['./setup.scss', './shift.scss', './returns.scss'],
})
export class AccountsPage implements OnInit {
  readonly lang = input.required<Lang>();
  /** A bill waits for its customer. */
  readonly forBill = input.required<boolean>();
  readonly chosen = output<KadanCustomer>();
  readonly paid = output<{ id: string; number: string; amountPaise: number; owedPaise: number; mode: AccountPayment['mode'] }>();
  readonly closed = output<void>();
  private readonly page = inject(DOCUMENT);
  private readonly counter = this.page.defaultView?.counter as CounterBridge;
  protected readonly modes: ReadonlyArray<AccountPayment['mode']> = ['cash', 'upi', 'card'];
  protected readonly text = signal('');
  protected readonly found = signal<KadanCustomer[]>([]);
  protected readonly at = signal(0);
  protected readonly adding = signal(false);
  protected readonly name = signal('');
  protected readonly phone = signal('');
  protected readonly customer = signal<KadanCustomer | null>(null);
  protected readonly amount = signal('');
  protected readonly mode = signal<AccountPayment['mode']>('cash');
  protected readonly busy = signal(false);
  protected readonly told = signal<string | null>(null);
  private searchNo = 0;

  protected t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, this.lang(), key, params);
  protected inr = (paise: number) => formatInr(paise / 100);
  protected abs = Math.abs;
  protected value = (event: Event) => (event.target as HTMLInputElement).value;
  protected nameOf = (c: KadanCustomer) => (this.lang() === 'ta' && c.nameTa ? c.nameTa : c.name);
  protected otherName = (c: KadanCustomer) => (c.nameTa ? (this.lang() === 'ta' ? c.name : c.nameTa) : null);

  ngOnInit(): void {
    this.search('');
    this.focus('#find-customer');
  }

  private focus(selector: string): void {
    setTimeout(() => {
      const field = this.page.querySelector<HTMLInputElement>(`ws-accounts ${selector}`);
      field?.focus();
      field?.select();
    });
  }

  protected key(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (this.adding() || this.customer()) return this.list();
      return this.closed.emit();
    }
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (by && !this.adding() && !this.customer()) {
      event.preventDefault();
      this.at.update((n) => Math.max(0, Math.min(this.found().length - 1, n + by)));
    }
    if (event.key === 'F2' && !this.adding() && !this.customer()) {
      event.preventDefault();
      this.write();
    }
  }

  protected list(): void {
    this.adding.set(false);
    this.customer.set(null);
    this.told.set(null);
    this.search(this.text());
    this.focus('#find-customer');
  }

  protected search(text: string): void {
    this.text.set(text);
    this.told.set(null);
    const no = ++this.searchNo;
    void this.counter.findCustomers(text).then((all) => {
      if (no !== this.searchNo) return;
      this.found.set(all);
      this.at.set(0);
    }, () => this.told.set(this.t('stopped')));
  }

  /** Enter may come before the list of the text just typed: the counter is asked once more. */
  protected async pick(i = this.at()): Promise<void> {
    const no = this.searchNo;
    const all = await this.counter.findCustomers(this.text()).catch(() => []);
    if (no !== this.searchNo) return;
    const c = all[i];
    if (!c) return this.told.set(this.t('accounts.nobody'));
    this.take(c);
  }

  private take(c: KadanCustomer): void {
    if (this.forBill()) return this.chosen.emit(c);
    this.told.set(null);
    this.adding.set(false);
    this.customer.set(c);
    this.amount.set('');
    this.focus('#paid-amount');
  }

  /** Someone new: what was looked for is most likely their name or number. */
  protected write(): void {
    const text = this.text().trim();
    this.name.set(/\p{L}/u.test(text) ? text : '');
    this.phone.set(/^[\d\s+-]+$/.test(text) ? text : '');
    this.told.set(null);
    this.adding.set(true);
    this.focus(this.name() ? '#new-phone' : '#new-name');
  }

  protected async add(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.told.set(null);
    try {
      const result = await this.counter.addCustomer(this.name(), this.phone());
      if (result.ok) return this.take(result.customer);
      if (result.problem === 'TAKEN') {
        this.told.set(this.t('accounts.taken', { name: this.nameOf(result.customer) }));
        return this.focus('#new-phone');
      }
      this.told.set(this.t(result.problem === 'LOCKED' ? 'problem.LOCKED' : `accounts.${result.problem}`));
      this.focus(result.problem === 'NAME' ? '#new-name' : '#new-phone');
    } catch {
      this.told.set(this.t('stopped'));
    } finally {
      this.busy.set(false);
    }
  }

  protected async receive(): Promise<void> {
    const c = this.customer();
    const paise = amountPaise(this.amount());
    if (!c || this.busy()) return;
    if (!paise) {
      this.told.set(this.t('amount.wrong'));
      return this.focus('#paid-amount');
    }
    this.busy.set(true);
    this.told.set(null);
    try {
      const result = await this.counter.receive({ customerId: c.id, amountPaise: paise, mode: this.mode() });
      if (result.ok) return this.paid.emit({ id: result.id, number: result.number, amountPaise: paise, owedPaise: result.owedPaise, mode: this.mode() });
      this.told.set(this.t(result.problem === 'CUSTOMER' ? 'accounts.nobody' : result.problem === 'NOT_SAVED' ? 'accounts.NOT_SAVED' : `problem.${result.problem}`));
    } catch {
      this.told.set(this.t('stopped'));
    } finally {
      this.busy.set(false);
    }
  }
}
