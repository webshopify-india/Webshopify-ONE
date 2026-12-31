import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { GstReport, GstSums } from '@webshopify-one/contracts';
import { formatInr } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';

const thisMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);

/**
 * GST for the accountant (ADR-038, ADR-039): what was sold and bought in a month or a quarter in the tables of GSTR-1
 * and GSTR-3B, what is missing from it, and the same as an Excel file with registers of sales and purchases.
 */
@Component({
  selector: 'ws-gst-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header>
        <h1 class="ws-page-title">{{ t('gst.title') }}</h1>
        <p class="ws-page-subtitle">{{ t('gst.subtitle') }}</p>
      </header>
      <div class="ws-row controls">
        <div class="ws-field">
          <label class="ws-label" for="g-month">{{ t('gst.month') }}</label>
          <input id="g-month" class="ws-input num" type="month" [max]="last" [value]="month()" (change)="pick(value($event))" />
        </div>
        <div class="ws-field">
          <label class="ws-label" for="g-span">{{ t('gst.span') }}</label>
          <select id="g-span" class="ws-select" (change)="quarter.set(value($event) === '3'); load()">
            <option value="1" [selected]="!quarter()">{{ t('gst.oneMonth') }}</option>
            <option value="3" [selected]="quarter()">{{ t('gst.quarter') }}</option>
          </select>
        </div>
        @if ((view()?.gstins?.length ?? 0) > 1) {
          <div class="ws-field">
            <label class="ws-label" for="g-gstin">GSTIN</label>
            <select id="g-gstin" class="ws-select num" (change)="gstin.set(value($event)); load()">
              @for (g of view()!.gstins; track g) { <option [value]="g" [selected]="g === view()!.gstin">{{ g }}</option> }
            </select>
          </div>
        }
        @if (exports()) { <button type="button" class="ws-btn ws-btn--primary" [disabled]="saving() || !view()" (click)="save()">{{ t('gst.excel') }}</button> }
      </div>

      @if (error(); as e) { <div class="ws-banner ws-banner--error" role="alert">{{ e }}</div> }
      @if (view(); as v) {
        <p><strong class="num">{{ day(v.from) }} – {{ day(v.to) }}</strong>@if (v.gstin) { · GSTIN <span class="num">{{ v.gstin }}</span> }</p>
        @if (v.test.documents) {
          <div class="ws-banner ws-banner--warn" data-testid="test">
            {{ t(v.test.included ? 'gst.testIn' : 'gst.testOut', { count: v.test.documents }) }}
            <button type="button" class="ws-btn ws-btn--ghost" (click)="test.set(!v.test.included); load()">{{ t(v.test.included ? 'gst.testHide' : 'gst.testShow') }}</button>
          </div>
        }
        @if (v.outside) { <div class="ws-banner ws-banner--warn" data-testid="outside">{{ t('gst.outside', { count: v.outside }) }}</div> }
        @if (v.partial) { <div class="ws-banner ws-banner--warn">{{ t('gst.partial') }}</div> }
        @if (missing(); as n) { <div class="ws-banner ws-banner--error" data-testid="missing">{{ t('gst.missing', { count: n }) }}</div> }
        @if (v.silent.length) { <div class="ws-banner ws-banner--warn">{{ t('gst.silent', { counters: v.silent.join(', ') }) }}</div> }
        @if (v.refused) { <div class="ws-banner ws-banner--error">{{ t('bills.refused', { count: v.refused }) }}</div> }
        @if (v.purchases.taxWithoutGstin) { <div class="ws-banner ws-banner--warn">{{ t('gst.taxNoGstin', { amount: inr(v.purchases.taxWithoutGstin) }) }}</div> }
        @if (v.withoutHsn) { <div class="ws-banner ws-banner--warn" data-testid="no-hsn">{{ t('gst.withoutHsn', { amount: inr(v.withoutHsn) }) }}</div> }

        @if (!v.bills.count && !v.notes.count && !v.purchases.count && !v.purchases.returns.count) {
          <p class="ws-card">{{ t('gst.empty') }}</p>
        } @else {
          <section class="ws-grid" data-testid="sold">
            <article class="ws-card stat"><span class="ws-help">{{ t('gst.sold', { count: v.bills.count }) }}</span><strong class="num">{{ inr(v.bills.amount) }}</strong></article>
            <article class="ws-card stat"><span class="ws-help">{{ t('gst.back', { count: v.notes.count }) }}</span><strong class="num">{{ inr(v.notes.amount) }}</strong></article>
            <article class="ws-card stat"><span class="ws-help">{{ t('gst.bought', { count: v.purchases.count }) }}</span><strong class="num">{{ inr(v.purchases.amount) }}</strong>@if (v.purchases.returns.count) { <span class="ws-help">{{ t('gst.sentBack', { amount: inr(v.purchases.returns.amount) }) }}</span> }</article>
          </section>
          @if (!v.files) {
            <p class="ws-banner">{{ t('gst.noReturn') }}</p>
          } @else {
            <h2>{{ t('gst.tables') }}</h2>
            <div class="ws-table-wrap" tabindex="0" role="region" [attr.aria-label]="t('gst.tables')">
              <table class="ws-table" data-testid="tables">
                <thead><tr><th scope="col">{{ t('gst.table') }}</th><th scope="col" class="is-numeric">{{ t('gst.count') }}</th><th scope="col" class="is-numeric">{{ t('gst.taxable') }}</th><th scope="col" class="is-numeric">IGST</th><th scope="col" class="is-numeric">CGST</th><th scope="col" class="is-numeric">SGST</th>@if (cess()) { <th scope="col" class="is-numeric">{{ t('gst.cess') }}</th> }</tr></thead>
                <tbody>
                  @for (r of v.tables; track r.table) {
                    <tr [attr.data-testid]="r.table"><th scope="row">{{ t('gst.' + r.table) }}</th><td class="is-numeric num">{{ r.count }}</td>@for (n of figures(r); track $index) { <td class="is-numeric num one-line">{{ inr(n) }}</td> }</tr>
                  }
                  <tr data-testid="nil"><th scope="row">{{ t('gst.nil') }}</th><td></td><td class="is-numeric num one-line">{{ inr(v.nil.nilRated + v.nil.exempt) }}</td><td></td><td></td><td></td>@if (cess()) { <td></td> }</tr>
                </tbody>
              </table>
            </div>
            <h2>{{ t('gst.hsn') }}</h2>
            <div class="ws-table-wrap" tabindex="0" role="region" [attr.aria-label]="t('gst.hsn')">
              <table class="ws-table" data-testid="hsn">
                <thead><tr><th scope="col">HSN</th><th scope="col">{{ t('gst.buyers') }}</th><th scope="col" class="is-numeric">GST</th><th scope="col" class="is-numeric">{{ t('gst.qty') }}</th><th scope="col" class="is-numeric">{{ t('gst.taxable') }}</th><th scope="col" class="is-numeric">{{ t('gst.tax') }}</th></tr></thead>
                <tbody>
                  @for (h of v.hsn; track $index) {
                    <tr><th scope="row" class="num">{{ h.hsnCode ?? '—' }}</th><td>{{ t(h.registered ? 'gst.registered' : 'gst.unregistered') }}</td><td class="is-numeric num">{{ h.ratePercent }}%</td><td class="is-numeric num one-line">{{ h.qty }} {{ h.uqc }}</td><td class="is-numeric num one-line">{{ inr(h.taxableValue) }}</td><td class="is-numeric num one-line">{{ inr(taxOf(h)) }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
          }
          @if (v.summary; as s) {
            <h2>{{ t('gst.summary') }}</h2>
            <p class="ws-help">{{ t('gst.summaryHelp') }}</p>
            <div class="ws-table-wrap" tabindex="0" role="region" [attr.aria-label]="t('gst.summary')">
              <table class="ws-table" data-testid="summary">
                <thead><tr><th scope="col">{{ t('gst.table') }}</th><th scope="col" class="is-numeric">{{ t('gst.taxable') }}</th><th scope="col" class="is-numeric">IGST</th><th scope="col" class="is-numeric">CGST</th><th scope="col" class="is-numeric">SGST</th>@if (cess()) { <th scope="col" class="is-numeric">{{ t('gst.cess') }}</th> }</tr></thead>
                <tbody>
                  <tr data-testid="outward"><th scope="row">{{ t('gst.outward') }}</th>@for (n of figures(s.outward); track $index) { <td class="is-numeric num one-line">{{ inr(n) }}</td> }</tr>
                  <tr><th scope="row">{{ t('gst.outwardNil') }}</th><td class="is-numeric num one-line">{{ inr(s.untaxed) }}</td><td [attr.colspan]="cess() ? 4 : 3"></td></tr>
                  @for (p of s.interState; track p.stateCode) { <tr><th scope="row">{{ t('gst.toState', { state: p.state }) }}</th><td class="is-numeric num one-line">{{ inr(p.taxableValue) }}</td><td class="is-numeric num one-line">{{ inr(p.igst) }}</td><td [attr.colspan]="cess() ? 3 : 2"></td></tr> }
                  @if (s.credit; as c) { <tr data-testid="credit"><th scope="row">{{ t('gst.credit') }}</th>@for (n of figures(c); track $index) { <td class="is-numeric num one-line">{{ inr(n) }}</td> }</tr> }
                  <tr><th scope="row">{{ t('gst.inwardNil') }}</th><td class="is-numeric num one-line">{{ inr(s.inwardUntaxed.interState + s.inwardUntaxed.intraState) }}</td><td [attr.colspan]="cess() ? 4 : 3"></td></tr>
                </tbody>
              </table>
            </div>
          }
          <h2>{{ t('gst.series') }}</h2>
          <div class="ws-table-wrap" tabindex="0" role="region" [attr.aria-label]="t('gst.series')">
            <table class="ws-table" data-testid="series">
              <thead><tr><th scope="col">{{ t('gst.first') }}</th><th scope="col">{{ t('gst.last') }}</th><th scope="col" class="is-numeric">{{ t('gst.count') }}</th><th scope="col" class="is-numeric">{{ t('gst.notHere') }}</th></tr></thead>
              <tbody>
                @for (s of v.series; track s.first) { <tr><th scope="row" class="num one-line">{{ s.first }}</th><td class="num one-line">{{ s.last }}</td><td class="is-numeric num">{{ s.count }}</td><td class="is-numeric num">{{ s.missing || '—' }}</td></tr> }
              </tbody>
            </table>
          </div>
          <p class="ws-help">{{ t('gst.check') }}</p>
        }
      } @else if (loading()) { <p>{{ t('common.loading') }}</p> }
    </div>
  `,
  styles: `
    .controls { align-items: flex-end; }
    .stat { display: grid; gap: var(--space-1); }
    .stat strong { font-size: 24px; line-height: 32px; }
    h2 { margin: var(--space-4) 0 var(--space-2); font-size: 18px; line-height: 28px; }
    tbody th { font-size: inherit; font-weight: 500; text-align: left; color: var(--ink); background: none; }
    tbody th:not(.one-line) { white-space: normal; }
    .one-line { white-space: nowrap; }
  `,
})
export class GstPage {
  private readonly api = inject(ApiService);
  private readonly i18n = inject(I18nService);
  private readonly session = inject(SessionStore);
  protected readonly last = thisMonth();
  protected readonly month = signal(this.last);
  protected readonly quarter = signal(false);
  protected readonly gstin = signal('');
  protected readonly test = signal(false);
  protected readonly view = signal<GstReport | null>(null);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected readonly exports = computed(() => ['owner', 'accountant'].includes(this.session.selected()?.role ?? ''));
  protected readonly missing = computed(() => this.view()?.series.reduce((n, s) => n + s.missing, 0) ?? 0);
  protected readonly cess = computed(() => { const v = this.view(); return v ? [...v.tables, v.summary?.credit].some((r) => (r?.cess ?? 0) !== 0) : false; });
  private asked = 0;

  constructor() { void this.load(); }

  protected readonly t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr(n: number): string { return n < 0 ? `−${formatInr(-n)}` : formatInr(n); }
  protected day(d: string): string { return d.split('-').reverse().join('-'); }
  protected value(e: Event): string { return (e.target as HTMLInputElement | HTMLSelectElement).value; }
  protected taxOf(s: GstSums): number { return Math.round((s.igst + s.cgst + s.sgst + s.cess) * 100) / 100; }
  protected figures(s: GstSums): number[] { return [s.taxableValue, s.igst, s.cgst, s.sgst, ...(this.cess() ? [s.cess] : [])]; }

  protected pick(month: string): void {
    if (!month || month > this.last) return;
    this.month.set(month);
    this.gstin.set('');
    void this.load();
  }

  protected async load(): Promise<void> {
    const mine = ++this.asked;
    this.loading.set(true);
    this.error.set('');
    this.view.set(null);
    try {
      const view = await this.api.get<GstReport>(`/reports/gst?${this.query()}`);
      if (mine === this.asked) this.view.set(view);
    } catch (e) {
      if (mine === this.asked) this.error.set(e instanceof ApiError ? e.message : this.t('errors.generic'));
    } finally {
      if (mine === this.asked) this.loading.set(false);
    }
  }

  protected async save(): Promise<void> {
    this.saving.set(true);
    this.error.set('');
    try {
      const { name, base64 } = await this.api.post<{ name: string; base64: string }>(`/reports/gst/excel?${this.query()}`);
      const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const link = Object.assign(document.createElement('a'), { href: url, download: name });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      this.error.set(e instanceof ApiError ? e.message : this.t('errors.generic'));
    } finally {
      this.saving.set(false);
    }
  }

  /** A quarter is asked for by its first month, whichever of the three is picked. */
  private query(): string {
    const [year, m] = this.month().split('-').map(Number);
    const first = this.quarter() ? m - ((m - 1) % 3) : m;
    return new URLSearchParams({ month: `${year}-${String(first).padStart(2, '0')}`, months: this.quarter() ? '3' : '1', ...(this.gstin() ? { gstin: this.gstin() } : {}), ...(this.test() ? { test: '1' } : {}) }).toString();
  }
}
