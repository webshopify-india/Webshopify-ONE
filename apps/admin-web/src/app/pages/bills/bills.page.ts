import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { SaleRow, SalesDay } from '@webshopify-one/contracts';
import { formatInr } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchLineComponent } from '../../core/branch-line.component';
import { BranchStore, whenBranchChanges } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';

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
  imports: [RouterLink, BranchLineComponent],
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
            </article>
            <article class="ws-card stat">
              <span class="stat__label">{{ t('bills.tax') }}</span>
              <span class="stat__value num">{{ inr(sum.tax + sum.cess) }}</span>
              <span class="stat__note">{{ t('bills.onValue', { amount: inr(sum.taxableValue) }) }}</span>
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
        } @else {
          <p class="ws-row"><strong>{{ t('bills.foundFor', { number: asked() }) }}</strong> <button type="button" class="ws-btn ws-btn--ghost" (click)="show(day())">{{ t('bills.backToDay') }}</button></p>
        }
      }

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
                <td class="num hide-sm">{{ b.counter }}</td>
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
    .one-line { white-space: nowrap; }
    td .ws-pill { margin-inline-start: var(--space-2); }
    .buyer { overflow-wrap: anywhere; }
    ul { margin: var(--space-2) 0 0; padding-inline-start: var(--space-5); }
    li { overflow-wrap: anywhere; }
    .more { align-self: center; }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
  `,
})
export class BillsPage {
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly branches = inject(BranchStore);

  protected readonly last = today();
  protected readonly day = signal(this.last);
  protected readonly number = signal('');
  /** The number searched for; empty while a day is shown. */
  protected readonly asked = signal('');
  protected readonly view = signal<SalesDay | null>(null);
  protected readonly bills = signal<SaleRow[]>([]);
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

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (amount: number) => formatInr(amount);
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
      const view = await this.api.get<SalesDay>(`/sales/bills?${new URLSearchParams({ ...(branch ? { branchId: branch.id } : {}), ...(this.asked() ? { number: this.asked() } : { day: this.day() }), ...(before ? { before } : {}) })}`);
      if (mine !== this.asking) return;
      this.view.set(view);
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
