import { ChangeDetectionStrategy, Component, DOCUMENT, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ProfitFigures, ProfitItem, ProfitReport } from '@webshopify-one/contracts';
import { formatInr } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchStore, whenBranchChanges } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import { saveWorkbook } from './save-workbook';

const thisMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);

/** What the shop earned in a month (WSO-065, ADR-041): sales less what the goods had cost, less what was written off and spent. */
@Component({
  selector: 'ws-profit-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header>
        <h1 class="ws-page-title">{{ t('profit.title') }}</h1>
        <p class="ws-page-subtitle">{{ t('profit.subtitle') }}</p>
      </header>
      <div class="ws-row controls">
        <div class="ws-field"><label class="ws-label" for="p-month">{{ t('gst.month') }}</label><input id="p-month" class="ws-input num" type="month" [max]="last" [value]="month()" (change)="pick(value($event))" /></div>
        @if (branches.branches().length > 1) {
          <div class="ws-field">
            <label class="ws-label" for="p-branch">{{ t('branch.label') }}</label>
            <select id="p-branch" class="ws-select" (change)="branch.set(value($event)); load()">
              <option value="" [selected]="!branch()">{{ t('dayBook.allBranches') }}</option>
              @for (b of branches.branches(); track b.id) { <option [value]="b.id" [selected]="b.id === branch()">{{ branches.nameOf(b) }}</option> }
            </select>
          </div>
        }
        @if (exports()) { <button type="button" class="ws-btn ws-btn--secondary" [disabled]="saving() || !view()" (click)="save()">{{ t('gst.excel') }}</button> }
      </div>
      @if (error(); as e) { <div class="ws-banner ws-banner--error" role="alert">{{ e }}</div> }

      @if (view(); as v) {
        @if (v.testBills) { <div class="ws-banner ws-banner--warn">{{ t('dayBook.tests', { count: v.testBills }) }}</div> }
        @if (v.silent.length) { <div class="ws-banner ws-banner--warn">{{ t('gst.silent', { counters: v.silent.join(', ') }) }}</div> }
        @if (v.unknown.items.length) {
          <div class="ws-banner ws-banner--error" data-testid="unknown">
            <strong>{{ t('profit.unknown', { amount: inr(v.unknown.sales) }) }}</strong>
            <p>{{ names(v.unknown.items) }} · <a routerLink="/app/products">{{ t('nav.products') }}</a></p>
          </div>
        }
        <div class="ws-table-wrap">
          <table class="ws-table" data-testid="figures">
            <thead><tr><th scope="col"><span class="visually-hidden">{{ t('profit.title') }}</span></th><th scope="col" class="is-numeric">{{ monthName(v.month) }}</th><th scope="col" class="is-numeric before">{{ monthName(monthBefore()) }}</th></tr></thead>
            <tbody>
              @for (f of fields; track f) {
                <tr [class.sum]="f === 'gross' || f === 'profit'" [attr.data-testid]="f"><td>{{ t('profit.' + f) }}@if (f === 'gross' && v.now.sales > 0) { <span class="ws-help"> · {{ percent(v.now) }}</span> }</td><td class="is-numeric num one-line" [class.loss]="v.now[f] < 0">{{ shown(f, v.now) }}</td><td class="is-numeric num one-line before">{{ shown(f, v.before) }}</td></tr>
              }
            </tbody>
          </table>
        </div>
        <p class="ws-help">{{ t('profit.notIn') }} @if (v.stockFound) { {{ t(v.stockFound < 0 ? 'profit.foundLess' : 'profit.foundMore', { amount: inr(abs(v.stockFound)) }) }} }</p>

        @if (v.expenses.length) {
          <details class="ws-card"><summary>{{ t('profit.expenses') }}: <strong class="num">{{ inr(v.now.expenses) }}</strong></summary>
            <dl>@for (c of v.expenses; track c.category) { <div><dt>{{ t('dayBook.category.' + c.category) }}</dt><dd class="num">{{ inr(c.amount) }}</dd></div> }</dl>
          </details>
        }
        @for (list of lists(); track list.key) {
          <h2>{{ t(list.key) }}</h2>
          <div class="ws-table-wrap">
            <table class="ws-table" [attr.data-testid]="list.key">
              <thead><tr><th scope="col">{{ t('profit.item') }}</th><th scope="col" class="is-numeric hide-sm">{{ t('gst.qty') }}</th><th scope="col" class="is-numeric hide-sm">{{ t('profit.sales') }}</th><th scope="col" class="is-numeric hide-sm">{{ t('profit.costShort') }}</th><th scope="col" class="is-numeric">{{ t('profit.gross') }}</th></tr></thead>
              <tbody>@for (i of list.items; track i.variantId) { <tr><td class="item">{{ name(i) }}</td><td class="is-numeric num hide-sm one-line">{{ i.qty }} {{ i.unit }}</td><td class="is-numeric num hide-sm one-line">{{ inr(i.sales) }}</td><td class="is-numeric num hide-sm one-line">{{ inr(i.cost) }}</td><td class="is-numeric num one-line" [class.loss]="i.gross < 0">{{ signed(i.gross) }}</td></tr> }</tbody>
            </table>
          </div>
        }
      } @else if (loading()) { <p>{{ t('common.loading') }}</p> }
    </div>
  `,
  styles: `
    h2 { margin: var(--space-2) 0 0; font-size: 18px; line-height: 26px; }
    .controls { align-items: flex-end; }
    .controls .ws-field { min-width: 0; max-width: 100%; }
    .sum td { font-weight: 600; border-top: 2px solid var(--border-strong); }
    .loss { color: var(--red-600); }
    .before { color: var(--ink-muted); }
    .one-line { white-space: nowrap; }
    .item, p { overflow-wrap: anywhere; }
    .ws-banner p { margin: var(--space-1) 0 0; }
    dl { margin: 0; }
    dl > div { display: flex; justify-content: space-between; gap: var(--space-4); padding: var(--space-1) 0; }
    dd { margin: 0; }
    summary { cursor: pointer; min-height: 44px; display: flex; align-items: center; gap: var(--space-2); }
  `,
})
export class ProfitPage {
  private readonly api = inject(ApiService);
  private readonly i18n = inject(I18nService);
  private readonly session = inject(SessionStore);
  private readonly page = inject(DOCUMENT);
  protected readonly branches = inject(BranchStore);
  protected readonly fields = ['sales', 'cost', 'gross', 'writtenOff', 'expenses', 'profit'] as const;
  protected readonly last = thisMonth();
  protected readonly month = signal(this.last);
  protected readonly branch = signal('');
  protected readonly view = signal<ProfitReport | null>(null);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected readonly exports = computed(() => ['owner', 'accountant'].includes(this.session.selected()?.role ?? ''));
  protected readonly lists = computed(() => [{ key: 'profit.losing', items: this.view()?.losing ?? [] }, { key: 'profit.best', items: this.view()?.best ?? [] }].filter((l) => l.items.length));
  protected readonly monthBefore = computed(() => new Date(Date.UTC(Number(this.month().slice(0, 4)), Number(this.month().slice(5)) - 2, 1)).toISOString().slice(0, 7));
  private asked = 0;

  constructor() {
    whenBranchChanges(() => void this.load());
  }

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (n: number) => formatInr(n);
  protected abs = Math.abs;
  protected signed = (n: number) => `${n < 0 ? '−' : ''}${formatInr(Math.abs(n))}`;
  /** What is taken away is shown so. */
  protected shown = (f: keyof ProfitFigures, x: ProfitFigures) => this.signed(['cost', 'writtenOff', 'expenses'].includes(f) ? 0 - x[f] : x[f]);
  protected percent = (x: ProfitFigures) => `${Math.round((x.gross / x.sales) * 1000) / 10}%`;
  protected name = (i: Pick<ProfitItem, 'name' | 'nameTa'>) => (this.i18n.lang() === 'ta' && i.nameTa) || i.name;
  protected names = (of: ProfitReport['unknown']['items']) => of.slice(0, 5).map(this.name).join(', ') + (of.length > 5 ? ` +${of.length - 5}` : '');
  protected monthName = (month: string) => new Intl.DateTimeFormat(this.i18n.lang() === 'ta' ? 'ta-IN' : 'en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
  protected value = (e: Event) => (e.target as HTMLInputElement | HTMLSelectElement).value;

  protected pick(month: string): void {
    if (!month || month > this.last) return;
    this.month.set(month);
    void this.load();
  }

  protected async load(): Promise<void> {
    const mine = ++this.asked;
    this.loading.set(true);
    this.error.set('');
    this.view.set(null);
    try {
      const view = await this.api.get<ProfitReport>(`/ledger/profit?${this.query()}`);
      if (mine === this.asked) this.view.set(view);
    } catch (e) {
      if (mine === this.asked) this.fail(e);
    } finally {
      if (mine === this.asked) this.loading.set(false);
    }
  }

  protected async save(): Promise<void> {
    this.saving.set(true);
    this.error.set('');
    try {
      saveWorkbook(this.page, await this.api.post(`/ledger/profit/excel?${this.query()}`));
    } catch (e) {
      this.fail(e);
    } finally {
      this.saving.set(false);
    }
  }

  private fail(e: unknown): void {
    this.error.set(this.t(e instanceof ApiError && e.status === 403 ? 'errors.forbidden' : e instanceof ApiError && e.status === 0 ? 'errors.network' : 'errors.generic'));
  }
  private query = () => `month=${this.month()}${this.branch() ? `&branchId=${this.branch()}` : ''}`;
}
