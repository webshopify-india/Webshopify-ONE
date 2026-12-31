import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { RECEIPT_MODES, type Customer, type KadanEntry, type Statement } from '@webshopify-one/contracts';
import { adminDictionaries, formatInr, translate } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchStore } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import { CustomerFormComponent } from './customer-form.component';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

/**
 * One customer's account: what they owe, what they paid, and the statement that goes with it. Entries are never edited;
 * a payment or a correction is a new one (ADR-035). The reminder opens WhatsApp with the text; a person sends it.
 */
@Component({
  selector: 'ws-customer-page',
  imports: [RouterLink, CustomerFormComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <a class="ws-btn ws-btn--ghost back no-print" routerLink="/app/customers">← {{ t('customers.title') }}</a>
      <div role="status" class="no-print">@if (notice(); as n) { <div class="ws-banner" [class.ws-banner--error]="n.error" [class.ws-banner--success]="!n.error">{{ n.text }}</div> }</div>
      @if (customer(); as c) {
        @if (editing()) { <ws-customer-form class="no-print" [customer]="c" (saved)="changed($event, 'customers.saved')" (closed)="editing.set(false)" /> }
        <header class="ws-row ws-row--between">
          <div class="who">
            <p class="only-print">{{ session.selected()?.tradeName }} · {{ t('customers.statement') }}</p>
            <h1 class="ws-page-title">{{ c.erased ? t('customers.erased') : lang() === 'ta' && c.nameTa ? c.nameTa : c.name }}</h1>
            <p class="ws-page-subtitle">@if (c.nameTa) { {{ lang() === 'ta' ? c.name : c.nameTa }} · }<span class="num">{{ c.phone ?? t('customers.noPhone') }}</span>@if (c.address) { · {{ c.address }} }@if (c.gstin) { · <span class="num">GSTIN {{ c.gstin }}</span> }</p>
            <p class="ws-help no-print" data-testid="consent">{{ c.marketingConsentAt ? t('customers.consentSince', { day: day(c.marketingConsentAt.slice(0, 10)) }) : t('customers.noConsent') }}</p>
          </div>
          <div class="sum" data-testid="balance">
            <span class="ws-help">{{ t(c.balance < 0 ? 'customers.advanceHeld' : 'customers.owes') }}</span>
            <strong class="num">{{ inr(abs(c.balance)) }}</strong>
            <span class="ws-help">{{ c.limit === null ? t('customers.noLimit') : t('customers.limitIs', { amount: inr(c.limit) }) }}</span>
            @if (c.limit !== null && c.balance > c.limit) { <span class="ws-pill ws-pill--danger">{{ t('customers.over') }}</span> }
          </div>
        </header>

        @if (canManage() && !c.erased) {
          <div class="ws-row no-print">
            <button type="button" class="ws-btn ws-btn--primary" (click)="ask('receipt')">{{ t('customers.receive') }}</button>
            @if (reminder(); as link) { <a class="ws-btn ws-btn--secondary" [href]="link" target="_blank" rel="noopener noreferrer" data-testid="remind">{{ t('customers.remind') }}</a> }
            <button type="button" class="ws-btn ws-btn--ghost" (click)="editing.set(true)">{{ t('customers.edit') }}</button>
            @if (isOwner()) { <button type="button" class="ws-btn ws-btn--ghost" (click)="ask('adjustment')">{{ t('customers.adjust') }}</button> }
          </div>
        }
        @if (asking(); as kind) {
          <form class="ws-card ws-stack no-print" (submit)="enter($event)" data-testid="entry-form">
            <h2>{{ t(kind === 'receipt' ? 'customers.receive' : 'customers.adjust') }}</h2>
            <div class="ws-row fields">
              @if (kind === 'adjustment') {
                <div class="ws-field"><label class="ws-label" for="e-way">{{ t('customers.way') }}</label><select id="e-way" class="ws-select" (change)="way.set($any($event.target).value === 'more' ? 1 : -1)"><option value="less" [selected]="way() < 0">{{ t('customers.less') }}</option><option value="more" [selected]="way() > 0">{{ t('customers.more') }}</option></select></div>
              }
              <div class="ws-field"><label class="ws-label" for="e-amount">{{ t('payment.amount') }}</label><input id="e-amount" class="ws-input num amount" inputmode="decimal" maxlength="12" autocomplete="off" [value]="amount()" (input)="amount.set(value($event))" [attr.aria-invalid]="wrong()['amount'] ? 'true' : null" /></div>
              <div class="ws-field"><label class="ws-label" for="e-date">{{ t('payment.date') }}</label><input id="e-date" class="ws-input num" type="date" [max]="last" [value]="date()" (input)="date.set(value($event))" [attr.aria-invalid]="wrong()['date'] ? 'true' : null" /></div>
              @if (kind === 'receipt') {
                <div class="ws-field"><label class="ws-label" for="e-mode">{{ t('payment.mode') }}</label><select id="e-mode" class="ws-select" (change)="mode.set($any($event.target).value)">@for (m of modes; track m) { <option [value]="m" [selected]="m === mode()">{{ t('customers.mode.' + m) }}</option> }</select></div>
              }
              <div class="ws-field note"><label class="ws-label" for="e-note">{{ t(kind === 'receipt' ? 'customers.note' : 'customers.why') }}</label><input id="e-note" class="ws-input" maxlength="300" autocomplete="off" [value]="note()" (input)="note.set(value($event))" [attr.aria-invalid]="wrong()['note'] ? 'true' : null" /></div>
            </div>
            @for (e of messages(); track e) { <p class="ws-error">{{ e }}</p> }
            @if (kind === 'receipt' && c.balance >= 0 && +amount() > c.balance) { <p class="ws-help" data-testid="too-much">{{ t('customers.becomesAdvance', { amount: inr(+amount() - c.balance) }) }}</p> }
            <div class="ws-row"><button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy()">{{ t('customers.saveEntry') }}</button><button type="button" class="ws-btn ws-btn--ghost" (click)="asking.set(null)">{{ t('common.cancel') }}</button></div>
          </form>
        }

        <section class="ws-stack">
          <div class="ws-row fields no-print">
            <h2>{{ t('customers.statement') }}</h2>
            <div class="ws-field"><label class="ws-label" for="s-from">{{ t('customers.from') }}</label><input id="s-from" class="ws-input num" type="date" [max]="to()" [value]="from()" (change)="from.set(value($event)); load()" /></div>
            <div class="ws-field"><label class="ws-label" for="s-to">{{ t('customers.to') }}</label><input id="s-to" class="ws-input num" type="date" [max]="last" [value]="to()" (change)="to.set(value($event)); load()" /></div>
            <button type="button" class="ws-btn ws-btn--ghost" (click)="print()">{{ t('customers.print') }}</button>
          </div>
          @if (statement(); as s) {
            <p class="only-print num">{{ day(s.from) }} – {{ day(s.to) }}</p>
            <div class="ws-table-wrap">
              <table class="ws-table">
                <thead><tr><th scope="col">{{ t('ledger.date') }}</th><th scope="col">{{ t('ledger.entry') }}</th><th scope="col" class="is-numeric hide-sm">{{ t('customers.added') }}</th><th scope="col" class="is-numeric hide-sm">{{ t('customers.paid') }}</th><th scope="col" class="is-numeric">{{ t('ledger.balance') }}</th></tr></thead>
                <tbody>
                  <tr><td class="num">{{ day(s.from) }}</td><td>{{ t('customers.before') }}</td><td class="hide-sm"></td><td class="hide-sm"></td><td class="is-numeric num" data-testid="before">{{ inr(s.before) }}</td></tr>
                  @for (e of s.entries; track e.id) {
                    <tr data-testid="entry">
                      <td class="num one-line">{{ day(e.date) }}</td>
                      <td class="what">{{ what(e) }}<strong class="num phone-only no-print">{{ e.amount > 0 ? '+' : '−' }}{{ inr(abs(e.amount)) }}</strong> @if (e.refType === 'bill' && e.refNumber) { <a class="num" [routerLink]="['/app/bills', e.refId]">{{ e.refNumber }}</a> } @else if (e.refNumber) { <span class="num">{{ e.refNumber }}</span> }@if (e.note) { <div class="ws-help">{{ e.note }}</div> }@if (e.by) { <div class="ws-help no-print">{{ e.by }}@if (e.approvedBy) { · {{ t('credits.approvedBy', { name: e.approvedBy }) }} }</div> }</td>
                      <td class="is-numeric num hide-sm">{{ e.amount > 0 ? inr(e.amount) : '' }}</td><td class="is-numeric num hide-sm">{{ e.amount < 0 ? inr(-e.amount) : '' }}</td><td class="is-numeric num">{{ inr(e.balance) }}</td>
                    </tr>
                  }
                  <tr class="end"><td class="num">{{ day(s.to) }}</td><td>{{ t('customers.after') }}</td><td class="hide-sm"></td><td class="hide-sm"></td><td class="is-numeric num" data-testid="after">{{ inr(s.after) }}</td></tr>
                </tbody>
              </table>
            </div>
          }
        </section>
        @if (isOwner() && !c.erased) {
          <details class="ws-card no-print">
            <summary>{{ t('customers.erase') }}</summary>
            <p class="ws-help">{{ t('customers.eraseHelp') }}</p>
            <button type="button" class="ws-btn ws-btn--danger" [disabled]="busy() || c.balance !== 0" (click)="erase()">{{ t('customers.eraseNow') }}</button>
          </details>
        }
      }
    </div>
  `,
  styles: `
    .back { align-self: flex-start; }
    .who { flex: 1 1 280px; min-width: 0; overflow-wrap: anywhere; }
    .sum { display: grid; justify-items: end; gap: var(--space-1); }
    .sum strong { font-size: 32px; line-height: 40px; }
    h2 { margin: 0 auto 0 0; font-size: 18px; line-height: 26px; }
    .fields { align-items: flex-end; }
    .amount { width: 150px; }
    .note { flex: 1 1 220px; }
    .what { overflow-wrap: anywhere; }
    .phone-only { display: none; }
    @media (max-width: 760px) { .phone-only { display: block; } .sum { justify-items: start; } }
    .one-line { white-space: nowrap; }
    .end td { font-weight: 600; border-top: 2px solid var(--border-strong); }
    summary { cursor: pointer; min-height: 44px; display: flex; align-items: center; }
  `,
})
export class CustomerPage implements OnInit {
  private readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly page = inject(DOCUMENT);
  protected readonly session = inject(SessionStore);
  private readonly branches = inject(BranchStore);
  protected readonly lang = this.i18n.lang;
  protected readonly modes = RECEIPT_MODES;
  protected readonly last = today();
  protected readonly canManage = computed(() => ['owner', 'manager'].includes(this.session.selected()?.role ?? ''));
  protected readonly isOwner = computed(() => this.session.selected()?.role === 'owner');
  protected readonly statement = signal<Statement | null>(null);
  protected readonly customer = computed(() => this.statement()?.customer ?? null);
  protected readonly from = signal(new Date(Date.parse(`${this.last}T00:00:00Z`) - 90 * 86_400_000).toISOString().slice(0, 10));
  protected readonly to = signal(this.last);
  protected readonly editing = signal(false);
  protected readonly asking = signal<'receipt' | 'adjustment' | null>(null);
  protected readonly amount = signal('');
  protected readonly date = signal(this.last);
  protected readonly mode = signal<string>('cash');
  protected readonly note = signal('');
  protected readonly way = signal<1 | -1>(-1);
  protected readonly wrong = signal<Record<string, string>>({});
  protected readonly messages = computed(() => [...new Set(Object.values(this.wrong()))]);
  protected readonly busy = signal(false);
  protected readonly notice = signal<{ error: boolean; text: string } | null>(null);
  /** The entry's own id: sent again after a lost answer it is the same entry. */
  private entryId = '';

  /** WhatsApp's own link for a chat with a text in it, in the customer's language. */
  protected readonly reminder = computed(() => {
    const c = this.customer();
    if (!c?.phone || c.balance <= 0) return null;
    const text = translate(adminDictionaries, c.language, 'customers.reminder', { name: (c.language === 'ta' && c.nameTa) || c.name, shop: this.shopName(c.language), amount: formatInr(c.balance), day: this.day(this.last) });
    return `https://wa.me/91${c.phone}?text=${encodeURIComponent(text)}`;
  });

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (amount: number) => formatInr(amount);
  protected abs = Math.abs;
  protected day = (iso: string) => iso.split('-').reverse().join('-');
  protected value = (event: Event) => (event.target as HTMLInputElement).value;
  protected what = (e: KadanEntry) => `${this.t(`customers.type.${e.type}`)}${e.mode ? ` (${this.t(`customers.mode.${e.mode}`)})` : ''} `;
  private shopName(lang: 'ta' | 'en'): string {
    const shop = this.session.selected();
    return (lang === 'ta' && shop?.tradeNameTa) || (shop?.tradeName ?? '');
  }
  private get id(): string {
    return encodeURIComponent(this.route.snapshot.paramMap.get('id') ?? '');
  }

  ngOnInit(): void {
    // From a customer to the one who has the same phone number: the page stays, its customer changes.
    this.route.paramMap.subscribe(() => {
      this.editing.set(false);
      this.asking.set(null);
      this.notice.set(null);
      void this.load();
    });
  }

  protected async load(): Promise<void> {
    try {
      this.statement.set(await this.api.get<Statement>(`/customers/${this.id}/statement?${new URLSearchParams({ from: this.from(), to: this.to() })}`));
    } catch (error) {
      this.fail(error);
    }
  }

  protected async changed(_: Customer, key: string): Promise<void> {
    this.editing.set(false);
    this.asking.set(null);
    this.notice.set({ error: false, text: this.t(key) });
    await this.load();
  }

  protected ask(kind: 'receipt' | 'adjustment'): void {
    this.entryId = crypto.randomUUID();
    this.asking.set(kind);
    this.amount.set('');
    this.note.set('');
    this.date.set(this.last);
    this.wrong.set({});
    this.notice.set(null);
    setTimeout(() => this.page.getElementById('e-amount')?.focus());
  }

  protected async enter(event: Event): Promise<void> {
    event.preventDefault();
    const kind = this.asking();
    if (!kind || this.busy()) return;
    this.busy.set(true);
    this.wrong.set({});
    this.notice.set(null);
    try {
      const amount = Number(this.amount().trim() || NaN);
      const c = await this.api.post<Customer>(`/customers/${this.id}/${kind}s`, { id: this.entryId, amount: kind === 'receipt' ? amount : this.way() * amount, date: this.date(), note: this.note(), ...(kind === 'receipt' ? { mode: this.mode(), branchId: this.branches.currentId() ?? undefined } : {}) });
      await this.changed(c, kind === 'receipt' ? 'customers.received' : 'customers.adjusted');
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy.set(false);
    }
  }

  protected async erase(): Promise<void> {
    if (!this.page.defaultView?.confirm(this.t('customers.eraseSure'))) return;
    this.busy.set(true);
    try {
      await this.changed(await this.api.post<Customer>(`/customers/${this.id}/erase`, {}), 'customers.wasErased');
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy.set(false);
    }
  }

  protected print(): void {
    this.page.defaultView?.print();
  }

  private fail(error: unknown): void {
    const e = error instanceof ApiError ? error : null;
    if (e?.errors.length) return this.wrong.set(Object.fromEntries(e.errors.map((x) => [x.field, this.t(`customers.error.${x.code ?? 'WORDS'}`)])));
    this.notice.set({ error: true, text: this.t(e?.status === 404 ? 'customers.notFound' : e?.code === 'NOT_SETTLED' ? 'customers.error.settled' : e?.code === 'DAYS' ? 'customers.error.DATE' : e?.code === 'ACCOUNT_READ_ONLY' ? 'account.readOnlyAction' : e?.status === 403 ? 'errors.forbidden' : e?.status === 0 ? 'errors.network' : 'errors.generic') });
  }
}
