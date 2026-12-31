import { ChangeDetectionStrategy, Component, DOCUMENT, computed, inject, signal } from '@angular/core';
import { EXPENSE_CATEGORIES, type DayBook, type DayBookEntry, type DrawerMove } from '@webshopify-one/contracts';
import { formatInr } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchStore, whenBranchChanges } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import { saveWorkbook } from './save-workbook';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

/**
 * The day book (WSO-064, ADR-040): what came in and went out on a day, by the way it was paid, and what the shop spends.
 * Money a counter took from its drawer is counted once somebody has said what it was for.
 */
@Component({
  selector: 'ws-day-book-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header>
        <h1 class="ws-page-title">{{ t('dayBook.title') }}</h1>
        <p class="ws-page-subtitle">{{ t('dayBook.subtitle') }}</p>
      </header>
      <div class="ws-row fields">
        <div class="ws-field">
          <label class="ws-label" for="d-day">{{ t('bills.day') }}</label>
          <div class="ws-row step">
            <button type="button" class="ws-btn ws-btn--ghost" [attr.aria-label]="t('bills.dayBefore')" (click)="step(-1)">‹</button>
            <input id="d-day" class="ws-input num" type="date" [max]="last" [value]="day()" (change)="show(value($event))" />
            <button type="button" class="ws-btn ws-btn--ghost" [attr.aria-label]="t('bills.dayAfter')" [disabled]="day() >= last" (click)="step(1)">›</button>
          </div>
        </div>
        @if (branches.branches().length > 1) {
          <div class="ws-field">
            <label class="ws-label" for="d-branch">{{ t('branch.label') }}</label>
            <select id="d-branch" class="ws-select" (change)="branch.set(value($event)); load()">
              <option value="" [selected]="!branch()">{{ t('dayBook.allBranches') }}</option>
              @for (b of branches.branches(); track b.id) { <option [value]="b.id" [selected]="b.id === branch()">{{ branches.nameOf(b) }}</option> }
            </select>
          </div>
        }
        @if (records()) { <button type="button" class="ws-btn ws-btn--primary" (click)="ask(null)">{{ t('dayBook.add') }}</button> }
        @if (exports()) { <button type="button" class="ws-btn ws-btn--secondary" [disabled]="busy()" (click)="save()">{{ t('dayBook.excel') }}</button> }
      </div>
      <div role="status">@if (notice(); as n) { <div class="ws-banner" [class.ws-banner--error]="n.error" [class.ws-banner--success]="!n.error" data-testid="told">{{ n.text }}</div> }</div>

      @if (asking(); as a) {
        <form class="ws-card ws-stack" (submit)="enter($event)" data-testid="expense-form">
          <h2>{{ a.move ? t('dayBook.wasFor', { amount: inr(-a.move.amount), reason: a.move.reason }) : t('dayBook.add') }}</h2>
          <div class="ws-row fields">
            <div class="ws-field"><label class="ws-label" for="x-for">{{ t('dayBook.for') }}</label><select id="x-for" class="ws-select" [attr.aria-invalid]="wrong()['category'] ? 'true' : null" (change)="category.set(value($event))"><option value="" [selected]="!category()">{{ t('dayBook.choose') }}</option>@for (c of categories; track c) { <option [value]="c" [selected]="c === category()">{{ t('dayBook.category.' + c) }}</option> }</select></div>
            @if (!a.move) {
              <div class="ws-field"><label class="ws-label" for="x-amount">{{ t('payment.amount') }}</label><input id="x-amount" class="ws-input num amount" inputmode="decimal" maxlength="12" autocomplete="off" [attr.aria-invalid]="wrong()['amount'] ? 'true' : null" [value]="amount()" (input)="amount.set(value($event))" /></div>
              <div class="ws-field"><label class="ws-label" for="x-date">{{ t('payment.date') }}</label><input id="x-date" class="ws-input num" type="date" [max]="last" [attr.aria-invalid]="wrong()['date'] ? 'true' : null" [value]="date()" (input)="date.set(value($event))" /></div>
              <div class="ws-field"><label class="ws-label" for="x-mode">{{ t('payment.mode') }}</label><select id="x-mode" class="ws-select" (change)="mode.set(value($event))">@for (m of modes; track m) { <option [value]="m" [selected]="m === mode()">{{ modeName(m) }}</option> }</select></div>
              @if (branches.open().length > 1) {
                <div class="ws-field"><label class="ws-label" for="x-branch">{{ t('branch.label') }}</label><select id="x-branch" class="ws-select" (change)="at.set(value($event))">@for (b of branches.open(); track b.id) { <option [value]="b.id" [selected]="b.id === at()">{{ branches.nameOf(b) }}</option> }</select></div>
              }
            }
            <div class="ws-field note"><label class="ws-label" for="x-note">{{ t(category() === 'other' ? 'dayBook.noteNeeded' : 'dayBook.note') }}</label><input id="x-note" class="ws-input" maxlength="300" autocomplete="off" [attr.aria-invalid]="wrong()['note'] ? 'true' : null" [value]="note()" (input)="note.set(value($event))" /></div>
          </div>
          @for (e of messages(); track e) { <p class="ws-error">{{ e }}</p> }
          <div class="ws-row"><button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy()">{{ t('payment.save') }}</button><button type="button" class="ws-btn ws-btn--ghost" (click)="asking.set(null)">{{ t('common.cancel') }}</button></div>
        </form>
      }

      @if (view(); as v) {
        @if (v.testBills) { <div class="ws-banner ws-banner--warn">{{ t('dayBook.tests', { count: v.testBills }) }}</div> }
        @if (v.silent.length) { <div class="ws-banner ws-banner--warn">{{ t('gst.silent', { counters: v.silent.join(', ') }) }}</div> }
        @if (open().length) {
          <section class="ws-card ws-stack" data-testid="unsorted">
            <h2>{{ t('dayBook.drawer') }}</h2>
            <p class="ws-help">{{ t('dayBook.drawerHelp') }}</p>
            @for (m of open(); track m.shiftId + m.line) {
              <div class="ws-row ws-row--between move" data-testid="move">
                <span><strong>{{ m.reason }}</strong> · {{ t('bills.counter') }} <span class="num">{{ m.counter }}</span>@if (m.by) { · {{ m.by }} }</span>
                <span class="ws-row"><strong class="num">{{ signed(m.amount) }}</strong>
                  @if (records()) {
                    @if (m.amount < 0) { <button type="button" class="ws-btn ws-btn--secondary" (click)="ask(m)">{{ t('dayBook.isExpense') }}</button> }
                    <button type="button" class="ws-btn ws-btn--ghost" [disabled]="busy()" (click)="aside(m)">{{ t('dayBook.isNone') }}</button>
                  }
                </span>
              </div>
            }
          </section>
        }

        <section class="ws-grid">
          <article class="ws-card stat" data-testid="in"><span class="ws-help">{{ t('dayBook.in') }}</span><strong class="num">{{ inr(total().in) }}</strong></article>
          <article class="ws-card stat" data-testid="out"><span class="ws-help">{{ t('dayBook.out') }}</span><strong class="num">{{ inr(total().out) }}</strong></article>
          <article class="ws-card stat" data-testid="trade"><span class="ws-help">{{ t('dayBook.sold') }}</span><strong class="num">{{ inr(v.trade.sold) }}</strong>
            @if (v.trade.onKadan) { <span class="ws-help">{{ t('dayBook.onKadan', { amount: inr(v.trade.onKadan) }) }}</span> }
            @if (v.trade.returned) { <span class="ws-help">{{ t('dayBook.returned', { amount: inr(v.trade.returned) }) }}</span> }
            @if (v.trade.bought) { <span class="ws-help">{{ t('dayBook.bought', { amount: inr(v.trade.bought) }) }}</span> }
          </article>
        </section>

        @if (v.byMode.length) {
          <div class="ws-table-wrap">
            <table class="ws-table" data-testid="modes">
              <thead><tr><th scope="col">{{ t('payment.mode') }}</th><th scope="col" class="is-numeric">{{ t('dayBook.in') }}</th><th scope="col" class="is-numeric">{{ t('dayBook.out') }}</th><th scope="col" class="is-numeric">{{ t('dayBook.left') }}</th></tr></thead>
              <tbody>@for (m of v.byMode; track m.mode) { <tr><td>{{ modeName(m.mode) }}</td><td class="is-numeric num one-line">{{ inr(m.in) }}</td><td class="is-numeric num one-line">{{ inr(m.out) }}</td><td class="is-numeric num one-line">{{ signed(less(m.in, m.out)) }}</td></tr> }</tbody>
            </table>
          </div>
        }

        <h2>{{ t('dayBook.entries') }}</h2>
        <div class="ws-table-wrap">
          <table class="ws-table" data-testid="entries">
            <thead><tr><th scope="col">{{ t('ledger.entry') }}</th><th scope="col" class="hide-sm">{{ t('payment.mode') }}</th><th scope="col" class="is-numeric">{{ t('ledger.amount') }}</th><th scope="col"><span class="visually-hidden">{{ t('dayBook.cancel') }}</span></th></tr></thead>
            <tbody>
              @for (e of v.entries; track $index) {
                <tr data-testid="entry" [class.gone]="e.cancelled !== null">
                  <td class="what"><strong>{{ what(e) }}</strong>@if (e.who) { · {{ e.who }} }@if (e.note) { <div class="ws-help">{{ e.note }}</div> }@if (e.cancelled) { <div class="ws-help">{{ t('dayBook.cancelled', { reason: e.cancelled }) }}</div> }</td>
                  <td class="hide-sm">{{ modeName(e.mode) }}</td>
                  <td class="is-numeric num one-line amount-cell">{{ signed(e.amount) }}</td>
                  <td class="is-numeric">@if (e.id && !e.cancelled && records()) { <button type="button" class="ws-btn ws-btn--ghost" [disabled]="busy()" (click)="cancel(e)">{{ t('dayBook.cancel') }}</button> }</td>
                </tr>
              } @empty { <tr><td colspan="4" class="empty">{{ t('dayBook.empty') }}</td></tr> }
            </tbody>
          </table>
        </div>
        @if (v.elsewhere.count) { <p class="ws-help" data-testid="elsewhere">{{ t('dayBook.elsewhere', { count: v.elsewhere.count, amount: signed(v.elsewhere.amount) }) }}</p> }

        @if (v.month.length) {
          <section class="ws-card ws-stack" data-testid="month">
            <h2>{{ t('dayBook.month') }}</h2>
            <dl>@for (c of v.month; track c.category) { <div><dt>{{ t('dayBook.category.' + c.category) }}</dt><dd class="num">{{ inr(c.amount) }}</dd></div> }<div class="all"><dt>{{ t('dayBook.together') }}</dt><dd class="num">{{ inr(spent()) }}</dd></div></dl>
          </section>
        }
        @if (aside$().length) {
          <details class="ws-card"><summary>{{ t('dayBook.asideTitle', { count: aside$().length }) }}</summary>
            @for (m of aside$(); track m.shiftId + m.line) { <div class="ws-row ws-row--between move"><span>{{ m.reason }} · <span class="num">{{ m.counter }}</span></span><span class="ws-row"><span class="num">{{ signed(m.amount) }}</span>@if (records() && m.amount < 0) { <button type="button" class="ws-btn ws-btn--ghost" (click)="ask(m)">{{ t('dayBook.isExpense') }}</button> }</span></div> }
          </details>
        }
      } @else if (loading()) { <p>{{ t('common.loading') }}</p> }
    </div>
  `,
  styles: `
    h2 { margin: 0; font-size: 18px; line-height: 26px; }
    .fields { align-items: flex-end; }
    .fields .ws-field { min-width: 0; max-width: 100%; }
    .step { flex-wrap: nowrap; }
    .amount { width: 150px; }
    .note { flex: 1 1 220px; }
    .stat { display: grid; align-content: start; gap: var(--space-1); }
    .stat strong { font-size: 24px; line-height: 32px; }
    .move { padding: var(--space-2) 0; border-top: 1px solid var(--border); overflow-wrap: anywhere; }
    .what { overflow-wrap: anywhere; }
    .one-line { white-space: nowrap; }
    .gone .amount-cell, .gone strong { text-decoration: line-through; color: var(--ink-muted); }
    .empty { text-align: center; color: var(--ink-muted); }
    dl { margin: 0; }
    dl > div { display: flex; justify-content: space-between; gap: var(--space-4); padding: var(--space-1) 0; }
    dd { margin: 0; }
    .all { font-weight: 600; border-top: 1px solid var(--border-strong); }
    summary { cursor: pointer; min-height: 44px; display: flex; align-items: center; }
  `,
})
export class DayBookPage {
  private readonly api = inject(ApiService);
  private readonly i18n = inject(I18nService);
  private readonly session = inject(SessionStore);
  private readonly page = inject(DOCUMENT);
  protected readonly branches = inject(BranchStore);
  protected readonly categories = EXPENSE_CATEGORIES;
  protected readonly modes = ['cash', 'upi', 'card', 'bank', 'cheque'];
  protected readonly last = today();
  protected readonly day = signal(this.last);
  protected readonly branch = signal('');
  protected readonly view = signal<DayBook | null>(null);
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly notice = signal<{ error: boolean; text: string } | null>(null);
  protected readonly asking = signal<{ move: DrawerMove | null } | null>(null);
  protected readonly category = signal('');
  protected readonly amount = signal('');
  protected readonly date = signal(this.last);
  protected readonly mode = signal('cash');
  protected readonly at = signal('');
  protected readonly note = signal('');
  protected readonly wrong = signal<Record<string, string>>({});
  protected readonly messages = computed(() => [...new Set(Object.values(this.wrong()))]);
  protected readonly records = computed(() => ['owner', 'manager'].includes(this.session.selected()?.role ?? ''));
  protected readonly exports = computed(() => ['owner', 'accountant'].includes(this.session.selected()?.role ?? ''));
  protected readonly open = computed(() => this.view()?.moves.filter((m) => !m.setAside) ?? []);
  protected readonly aside$ = computed(() => this.view()?.moves.filter((m) => m.setAside) ?? []);
  protected readonly total = computed(() => ({ in: this.sum((this.view()?.byMode ?? []).map((m) => m.in)), out: this.sum((this.view()?.byMode ?? []).map((m) => m.out)) }));
  protected readonly spent = computed(() => this.sum((this.view()?.month ?? []).map((c) => c.amount)));
  /** The entry's own id: sent again after a lost answer it is the same entry. */
  private entryId = '';
  private asked = 0;

  constructor() {
    whenBranchChanges(() => void this.load());
  }

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (n: number) => formatInr(n);
  protected signed = (n: number) => `${n < 0 ? '−' : ''}${formatInr(Math.abs(n))}`;
  protected less = (a: number, b: number) => this.sum([a, -b]);
  private sum(of: number[]): number { return of.reduce((n, x) => n + Math.round(x * 100), 0) / 100; }
  protected value = (e: Event) => (e.target as HTMLInputElement | HTMLSelectElement).value;
  protected modeName = (m: string) => this.t(m === 'other' ? 'payment.mode.other' : `customers.mode.${m}`);
  protected what(e: DayBookEntry): string {
    const name = e.kind === 'expense' ? this.t(`dayBook.category.${e.category}`) : this.t(`dayBook.kind.${e.kind}`, { count: e.count ?? 0 });
    return e.counter ? `${name} · ${this.t('bills.counter')} ${e.counter}` : name;
  }

  protected show(day: string): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
    this.day.set(day > this.last ? this.last : day);
    void this.load();
  }
  protected step(days: number): void {
    this.show(new Date(Date.parse(`${this.day()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10));
  }

  protected async load(): Promise<void> {
    const mine = ++this.asked;
    this.loading.set(true);
    try {
      const view = await this.api.get<DayBook>(`/ledger/day-book?day=${this.day()}${this.branch() ? `&branchId=${this.branch()}` : ''}`);
      if (mine === this.asked) this.view.set(view);
    } catch (e) {
      if (mine !== this.asked) return;
      this.view.set(null);
      this.fail(e);
    } finally {
      if (mine === this.asked) this.loading.set(false);
    }
  }

  protected ask(move: DrawerMove | null): void {
    this.entryId = crypto.randomUUID();
    this.asking.set({ move });
    this.category.set('');
    this.amount.set('');
    this.date.set(this.day());
    this.mode.set('cash');
    this.at.set(this.branch() || (this.branches.currentId() ?? ''));
    this.note.set('');
    this.wrong.set({});
    this.notice.set(null);
    setTimeout(() => this.page.getElementById('x-for')?.focus());
  }

  protected async enter(event: Event): Promise<void> {
    event.preventDefault();
    const a = this.asking();
    if (!a) return;
    await this.run('dayBook.saved', async () => {
      const what = { id: this.entryId, category: this.category(), note: this.note() };
      await this.api.post('/ledger/expenses', a.move ? { ...what, move: { shiftId: a.move.shiftId, line: a.move.line } } : { ...what, amount: Number(this.amount().trim() || NaN), date: this.date(), mode: this.mode(), branchId: this.at() });
      this.asking.set(null);
    });
  }

  protected async aside(m: DrawerMove): Promise<void> {
    await this.run('dayBook.asideDone', () => this.api.post('/ledger/moves/set-aside', { shiftId: m.shiftId, line: m.line }));
  }

  protected async cancel(e: DayBookEntry): Promise<void> {
    const reason = this.page.defaultView?.prompt(this.t('dayBook.cancelWhy'));
    if (reason === null || reason === undefined) return;
    await this.run('dayBook.cancelDone', () => this.api.post(`/ledger/expenses/${e.id}/cancel`, { reason }));
  }

  protected async save(): Promise<void> {
    await this.run(null, async () => saveWorkbook(this.page, await this.api.post(`/ledger/day-book/excel?month=${this.day().slice(0, 7)}${this.branch() ? `&branchId=${this.branch()}` : ''}`)));
  }

  private async run(done: string | null, work: () => Promise<unknown>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.wrong.set({});
    this.notice.set(null);
    try {
      await work();
      if (done) {
        await this.load();
        this.notice.set({ error: false, text: this.t(done) });
      }
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy.set(false);
    }
  }

  private fail(e: unknown): void {
    if (e instanceof ApiError && e.errors.length) {
      this.wrong.set(Object.fromEntries(e.errors.map((x) => [x.field, `${x.message}`])));
      if (!this.asking()) this.notice.set({ error: true, text: e.errors[0].message });
      return;
    }
    const known = e instanceof ApiError ? { MOVE_TAKEN: 'dayBook.taken', EXPENSE_CANCELLED: 'dayBook.taken', ACCOUNT_READ_ONLY: 'account.readOnlyAction' }[e.code ?? ''] : undefined;
    this.notice.set({ error: true, text: this.t(known ?? (e instanceof ApiError && e.status === 403 ? 'errors.forbidden' : e instanceof ApiError && e.status === 0 ? 'errors.network' : 'errors.generic')) });
  }
}
