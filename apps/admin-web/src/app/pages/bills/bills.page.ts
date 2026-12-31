import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { BroughtIn, SaleRow, SalesDay, ShiftsDay } from '@webshopify-one/contracts';
import { formatInr } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchLineComponent } from '../../core/branch-line.component';
import { BranchStore, whenBranchChanges } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { CreditsComponent } from './credits.component';
import { SessionStore } from '../../core/session.store';

const inIndia = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hourCycle: 'h23', ...options });
const clock = inIndia({ hour: '2-digit', minute: '2-digit' });
const dayAndClock = inIndia({ day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
/** Longer than this without a word from a counter, and the day's figures may lack bills. It calls every half minute. */
const SILENT_MS = 15 * 60_000;

/**
 * Bills (WSO-052, ADR-027): what the counters of a branch sold on a day, how it was paid, and what is not in these
 * figures: bills the cloud did not take, and counters that have not been heard of. Bills are made at the counter; here
 * they are only read.
 */
@Component({
  selector: 'ws-bills-page',
  imports: [RouterLink, BranchLineComponent, CreditsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header class="ws-row ws-row--between">
        <div>
          <h1 class="ws-page-title">{{ t('bills.title') }}</h1>
          <p class="ws-page-subtitle">{{ t('bills.subtitle') }}</p>
          <ws-branch-line />
        </div>
        <div class="ws-row controls">
          <div class="ws-field">
            <label class="ws-label" for="b-day">{{ t('bills.day') }}</label>
            <div class="ws-row day">
              <button type="button" class="ws-btn ws-btn--ghost" [attr.aria-label]="t('bills.dayBefore')" (click)="step(-1)">‹</button>
              <input id="b-day" class="ws-input num" type="date" [max]="last" [value]="day()" (change)="show(value($event))" />
              <button type="button" class="ws-btn ws-btn--ghost" [attr.aria-label]="t('bills.dayAfter')" [disabled]="day() >= last" (click)="step(1)">›</button>
            </div>
          </div>
          <form class="ws-field" role="search" (submit)="search($event)">
            <label class="ws-label" for="b-number">{{ t('bills.find') }}</label>
            <div class="ws-row day">
              <input id="b-number" class="ws-input num ws-upper number" maxlength="16" autocomplete="off" spellcheck="false" [value]="number()" (input)="number.set(value($event))" />
              <button type="submit" class="ws-btn ws-btn--ghost">{{ t('bills.search') }}</button>
            </div>
          </form>
        </div>
      </header>

      @if (error(); as e) { <div class="ws-banner ws-banner--error" role="status">{{ e }}</div> }

      @if (view(); as v) {
        @if (v.refused.length) {
          <section class="ws-banner ws-banner--error" data-testid="refused">
            <strong>{{ t('bills.refused', { count: v.refused.length }) }}</strong>
            <p class="ws-help">{{ t('bills.refusedHelp') }}</p>
            <ul>
              @for (r of v.refused; track r.key) {
                <li><span class="num">{{ r.number ?? r.key }}</span>@if (r.grandTotal !== null) { · {{ inr(r.grandTotal) }} } · {{ t('bills.counter') }} {{ r.counter }} · {{ when(r.receivedAt) }}: {{ t('bills.reason.' + r.reason) }}</li>
              }
            </ul>
          </section>
        }
        @for (c of silent(); track c.code) {
          <div class="ws-banner ws-banner--warn" data-testid="silent">{{ c.lastHeardAt ? t('bills.silent', { counter: c.code + ' · ' + c.name, when: when(c.lastHeardAt) }) : t('bills.neverHeard', { counter: c.code + ' · ' + c.name }) }}</div>
        }

        @if (v.totals; as sum) {
          <section class="ws-grid" [attr.aria-label]="t('bills.sum')" data-testid="totals">
            <article class="ws-card stat">
              <span class="stat__label">{{ t('bills.takings') }}</span>
              <span class="stat__value num">{{ inr(sum.grandTotal) }}</span>
              <span class="stat__note">{{ t(sum.bills === 1 ? 'bills.countOne' : 'bills.count', { count: sum.bills }) }}</span>
              @if (sum.returned.notes) { <span class="stat__note" data-testid="returned">{{ t('credits.returned', { amount: inr(sum.returned.amount), left: inr(sum.grandTotal - sum.returned.amount) }) }}</span> }
            </article>
            <article class="ws-card stat">
              <span class="stat__label">{{ t('bills.tax') }}</span>
              <span class="stat__value num">{{ inr(sum.tax + sum.cess) }}</span>
              <span class="stat__note">{{ t('bills.onValue', { amount: inr(sum.taxableValue) }) }}</span>
              @if (sum.returned.tax + sum.returned.cess > 0) { <span class="stat__note">{{ t('credits.tax', { amount: inr(sum.returned.tax + sum.returned.cess) }) }}</span> }
            </article>
            <article class="ws-card stat">
              <span class="stat__label">{{ t('bills.paidBy') }}</span>
              <dl class="modes">
                @for (m of sum.byMode; track m.mode) {
                  <div><dt>{{ t('bills.mode.' + m.mode) }}</dt><dd class="num">{{ inr(m.amount) }}</dd></div>
                  @if (m.unverified > 0) { <div class="modes__note"><dt>{{ t('bills.unverified') }}</dt><dd class="num">{{ inr(m.unverified) }}</dd></div> }
                } @empty { <div><dt>—</dt></div> }
              </dl>
            </article>
          </section>
          @if (shifts(); as day) {
            @if (day.shifts.length) {
              <section class="ws-card ws-stack" data-testid="shifts">
                <h2 class="shifts__title">{{ t('shifts.title') }}</h2>
                @for (s of day.shifts; track s.id) {
                  <details class="shift" data-testid="shift">
                    <summary>
                      <span><strong class="num">{{ s.counter }}</strong> · <span class="num">{{ when(s.openedAt) }} – {{ when(s.closedAt) }}</span>@if (s.closedBy) { · {{ s.closedBy }} }</span>
                      <span class="ws-pill" [class.ws-pill--danger]="s.counted < s.expected" [class.ws-pill--pending]="s.counted > s.expected" [class.ws-pill--online]="s.counted === s.expected">{{ s.counted === s.expected ? t('shifts.right') : t(s.counted < s.expected ? 'shifts.short' : 'shifts.over', { amount: inr(diff(s.counted, s.expected)) }) }}</span>
                    </summary>
                    @if (s.reason) { <p><strong>{{ t('shifts.reason') }}:</strong> {{ s.reason }}</p> }
                    @if (s.firstCount !== s.counted) { <p class="ws-help" data-testid="first-count">{{ t('shifts.firstCount', { amount: inr(s.firstCount) }) }}</p> }
                    @if (s.arrived < s.bills) { <p class="ws-help">{{ t('shifts.arrived', { arrived: s.arrived, bills: s.bills }) }}</p> }
                    <dl class="modes">
                      <div><dt>{{ t('shifts.opening') }}@if (s.openedBy) { ({{ s.openedBy }}) }</dt><dd class="num">{{ inr(s.opening) }}</dd></div>
                      <div><dt>{{ t('shifts.cashSales') }}</dt><dd class="num">{{ inr(s.cashSales) }}</dd></div>
                      @for (m of s.moves; track $index) { <div data-testid="move"><dt>{{ m.reason }} <span class="ws-help">{{ time(m.at) }}@if (m.by) { · {{ m.by }} }</span></dt><dd class="num">{{ m.amount < 0 ? '−' : '+' }}{{ inr(diff(m.amount, 0)) }}</dd></div> }
                      @if (s.returns) { <div><dt>{{ t('shifts.cashReturns') }}</dt><dd class="num">−{{ inr(s.cashReturns) }}</dd></div> }
                      @if (s.received) { <div><dt>{{ t('shifts.cashReceived') }}</dt><dd class="num">+{{ inr(s.cashReceived) }}</dd></div> }
                      <div><dt>{{ t('shifts.expected') }}</dt><dd class="num">{{ inr(s.expected) }}</dd></div>
                      <div><dt>{{ t('shifts.counted') }}</dt><dd class="num">{{ inr(s.counted) }}</dd></div>
                      <div class="shift__all"><dt>{{ t('bills.takings') }} ({{ t(s.bills === 1 ? 'bills.countOne' : 'bills.count', { count: s.bills }) }})</dt><dd class="num">{{ inr(s.sales) }}</dd></div>
                      @for (m of s.byMode; track m.mode) {
                        @if (m.mode !== 'cash') { <div><dt>{{ t('bills.mode.' + m.mode) }}@if (m.unverified > 0) { <span class="ws-help"> · {{ t('bills.unverified') }}: {{ inr(m.unverified) }}</span> }</dt><dd class="num">{{ inr(m.amount) }}</dd></div> }
                      }
                    </dl>
                  </details>
                }
                @if (day.outside.bills) { <p class="ws-banner ws-banner--warn" data-testid="outside">{{ t('shifts.outside', { count: day.outside.bills, amount: inr(day.outside.cash) }) }}</p> }
              </section>
            }
          }
        } @else {
          <p class="ws-row"><strong>{{ t('bills.foundFor', { number: asked() }) }}</strong> <button type="button" class="ws-btn ws-btn--ghost" (click)="show(day())">{{ t('bills.backToDay') }}</button></p>
        }
      }

      @if (view()?.returns?.length) { <ws-credits [credits]="view()!.returns" /> }

      <div class="ws-table-wrap">
        <table class="ws-table">
          <thead>
            <tr>
              <th scope="col">{{ t('bills.number') }}</th>
              <th scope="col">{{ t(asked() ? 'bills.day' : 'bills.time') }}</th>
              <th scope="col" class="hide-sm">{{ t('bills.counter') }}</th>
              <th scope="col" class="is-numeric hide-sm">{{ t('bills.items') }}</th>
              <th scope="col" class="hide-sm">{{ t('bills.paidBy') }}</th>
              <th scope="col" class="is-numeric">{{ t('bills.amount') }}</th>
              <th scope="col"><span class="visually-hidden">{{ t('bills.open') }}</span></th>
            </tr>
          </thead>
          <tbody>
            @for (b of bills(); track b.id) {
              <tr data-testid="bill">
                <td>
                  <strong class="num one-line">{{ b.number }}</strong>
                  @if (b.test) { <span class="ws-pill ws-pill--muted">{{ t('bills.test') }}</span> }
                  @if (b.buyer) { <div class="ws-help buyer">{{ b.buyer }}</div> }
                </td>
                <td class="num one-line">{{ asked() ? when(b.madeAt) : time(b.madeAt) }}</td>
                <td class="hide-sm"><span class="num">{{ b.counter }}</span>@if (b.by) { <div class="ws-help buyer">{{ b.by }}</div> }</td>
                <td class="is-numeric num hide-sm">{{ b.items }}</td>
                <td class="hide-sm">{{ modes(b) }}</td>
                <td class="is-numeric num one-line">{{ inr(b.grandTotal) }}</td>
                <td class="is-numeric"><a class="ws-btn ws-btn--ghost" [routerLink]="['/app/bills', b.id]" [attr.aria-label]="t('bills.open') + ' ' + b.number">{{ t('bills.open') }}</a></td>
              </tr>
            } @empty {
              <tr><td colspan="7" class="empty">{{ loading() ? t('common.loading') : t(asked() ? 'bills.notFound' : 'bills.empty') }}</td></tr>
            }
          </tbody>
        </table>
      </div>
      @if (canBringIn()) {
        <details class="ws-card bring">
          <summary>{{ t('bring.title') }}</summary>
          <p class="ws-help">{{ t('bring.how') }}</p>
          <div class="ws-field">
            <label class="ws-label" for="b-file">{{ t('bring.file') }}</label>
            <input #f id="b-file" class="ws-input" type="file" accept=".bills" [disabled]="bringing()" (change)="bringIn(f)" />
          </div>
          <div role="status">
            @if (bringing()) { <p>{{ t('common.loading') }}</p> }
            @if (brought(); as r) {
              <div class="ws-banner" [class.ws-banner--error]="'error' in r" [class.ws-banner--success]="!('error' in r)" data-testid="brought">
                @if ('error' in r) { {{ r.error }} } @else {
                  {{ t('bring.taken', { count: r.taken }) }}
                  @if (r.known) { {{ t('bring.known', { count: r.known }) }} }
                  @if (r.refused) { {{ t('bring.refused', { count: r.refused }) }} }
                  @if (r.unreadable) { {{ t('bring.unreadable', { count: r.unreadable }) }} }
                  @if (r.notOurs) { {{ t('bring.notOurs', { count: r.notOurs }) }} }
                }
              </div>
            }
          </div>
        </details>
      }
      @if (view()?.before) { <button type="button" class="ws-btn ws-btn--secondary more" [disabled]="loading()" (click)="more()">{{ t('bills.more') }}</button> }
    </div>
  `,
  styles: `
    .controls { align-items: flex-end; }
    .day { flex-wrap: nowrap; gap: var(--space-1); }
    .number { width: 190px; }
    .stat { display: flex; flex-direction: column; gap: var(--space-1); }
    .stat__label { font-size: 13px; line-height: 18px; font-weight: 500; color: var(--ink-muted); }
    .stat__value { font-size: 32px; line-height: 40px; font-weight: 600; overflow-wrap: anywhere; }
    .stat__note { font-size: 13px; line-height: 18px; color: var(--ink-subtle); }
    .modes { margin: 0; display: grid; gap: var(--space-1); }
    .modes div { display: flex; justify-content: space-between; gap: var(--space-3); }
    .modes dd { margin: 0; font-weight: 600; }
    .modes__note { font-size: 13px; line-height: 18px; color: var(--ink-muted); }
    .shifts__title { margin: 0; font-size: 18px; line-height: 26px; font-weight: 600; }
    .shift { border-top: 1px solid var(--border); overflow-wrap: anywhere; }
    .shift summary { cursor: pointer; min-height: 44px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-1) var(--space-3); padding-block: var(--space-2); }
    .shift .modes { max-width: 560px; padding-block-end: var(--space-4); }
    .shift dd { white-space: nowrap; }
    .shift__all { margin-block-start: var(--space-2); padding-block-start: var(--space-2); border-top: 1px solid var(--border); }
    .one-line { white-space: nowrap; }
    td .ws-pill { margin-inline-start: var(--space-2); }
    .buyer { overflow-wrap: anywhere; }
    ul { margin: var(--space-2) 0 0; padding-inline-start: var(--space-5); }
    li { overflow-wrap: anywhere; }
    .more { align-self: center; }
    .bring summary { cursor: pointer; font-weight: 600; min-height: 44px; display: flex; align-items: center; }
    .bring .ws-field { max-width: 480px; margin-block: var(--space-3); }
    .bring input { padding-block: var(--space-2); height: auto; }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
  `,
})
export class BillsPage {
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly branches = inject(BranchStore);
  private readonly session = inject(SessionStore);

  protected readonly last = today();
  protected readonly day = signal(this.last);
  protected readonly number = signal('');
  /** The number searched for; empty while a day is shown. */
  protected readonly asked = signal('');
  protected readonly view = signal<SalesDay | null>(null);
  protected readonly bills = signal<SaleRow[]>([]);
  protected readonly shifts = signal<ShiftsDay | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  /** Only today's figures can still grow: of a day long past a silent counter says nothing new. */
  protected readonly silent = computed(() => {
    const v = this.view();
    if (!v?.totals) return [];
    const end = v.day >= this.last ? Date.now() - SILENT_MS : Date.parse(`${v.day}T23:59:59+05:30`);
    return v.counters.filter((c) => (c.lastHeardAt === null ? v.day >= this.last : Date.parse(c.lastHeardAt) < end));
  });
  private asking = 0;
  /** The owner, and managers for their branches; the API enforces the same rule. */
  protected readonly canBringIn = computed(() => ['owner', 'manager'].includes(this.session.selected()?.role ?? ''));
  protected readonly bringing = signal(false);
  protected readonly brought = signal<BroughtIn | { error: string } | null>(null);

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (amount: number) => formatInr(amount);
  protected diff = (a: number, b: number) => Math.abs(a - b);
  protected time = (iso: string) => clock.format(new Date(iso));
  protected when = (iso: string) => dayAndClock.format(new Date(iso)).replace(/\//g, '-');
  protected modes = (b: SaleRow) => b.modes.map((m) => this.t(`bills.mode.${m}`)).join(' + ');
  protected value = (event: Event) => (event.target as HTMLInputElement).value;

  constructor() {
    whenBranchChanges(() => void this.load());
  }

  protected show(day: string): void {
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) this.day.set(day > this.last ? this.last : day);
    this.asked.set('');
    this.number.set('');
    void this.load();
  }

  protected step(days: number): void {
    this.show(new Date(Date.parse(`${this.day()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10));
  }

  protected search(event: Event): void {
    event.preventDefault();
    const number = this.number().trim().toUpperCase();
    if (!number) return this.show(this.day());
    this.asked.set(number);
    void this.load();
  }

  /** The second copy of a counter, a line for each bill; a few at a time, as the API takes them. */
  protected async bringIn(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file) return;
    this.bringing.set(true);
    this.brought.set(null);
    const sum: BroughtIn = { taken: 0, known: 0, refused: 0, unreadable: 0, notOurs: 0 };
    try {
      let lines: string[] = [];
      let size = 0;
      const send = async () => {
        if (lines.length === 0) return;
        const part = await this.api.post<BroughtIn>('/sales/bills/bring-in', { lines });
        for (const k of Object.keys(sum) as Array<keyof BroughtIn>) sum[k] += part[k];
        [lines, size] = [[], 0];
      };
      for (const line of (await file.text()).split('\n')) {
        if (!line.trim()) continue;
        if (lines.length >= 50 || size + line.length > 500_000) await send();
        lines.push(line.slice(0, 900_000));
        size += line.length;
      }
      await send();
      this.brought.set(sum);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : -1;
      // What went through stays; the same file can be brought again and counts nothing twice.
      this.brought.set({ error: this.t(status === 403 ? 'errors.forbidden' : 'bring.stopped', { count: sum.taken }) });
    } finally {
      input.value = '';
      this.bringing.set(false);
      await this.load();
    }
  }

  protected more(): Promise<void> {
    return this.load(this.view()?.before ?? undefined);
  }

  private async load(before?: string): Promise<void> {
    // Of two questions under way, only the answer to the later one is shown.
    const mine = ++this.asking;
    this.loading.set(true);
    this.error.set(null);
    if (!before) this.bills.set([]);
    try {
      const branch = this.branches.current();
      const of: Record<string, string> = branch ? { branchId: branch.id } : {};
      const [view, shifts] = await Promise.all([
        this.api.get<SalesDay>(`/sales/bills?${new URLSearchParams({ ...of, ...((this.asked() ? { number: this.asked() } : { day: this.day() }) as Record<string, string>), ...(before ? { before } : {}) })}`),
        this.asked() || before ? null : this.api.get<ShiftsDay>(`/sales/shifts?${new URLSearchParams({ ...of, day: this.day() })}`),
      ]);
      if (mine !== this.asking) return;
      this.view.set(before ? { ...view, returns: this.view()?.returns ?? [] } : view);
      if (!before) this.shifts.set(shifts);
      this.bills.update((all) => [...all, ...view.bills]);
    } catch (error) {
      if (mine !== this.asking) return;
      this.view.set(null);
      const e = error instanceof ApiError ? error : null;
      this.error.set(this.t(e?.code === 'BILL_NUMBER' ? 'bills.numberWrong' : e?.status === 403 ? 'errors.forbidden' : e?.status === 0 ? 'errors.network' : 'errors.generic'));
    } finally {
      if (mine === this.asking) this.loading.set(false);
    }
  }
}
