import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { formatInr } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchLineComponent } from '../../core/branch-line.component';
import { BranchStore, whenBranchChanges } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import { daysWords, expiryWords, type Branch, type ExpiryRow, type ExpiryView } from './stock.types';

/** How far ahead the list can look, in days; 0 is "expired only". The shop's own setting is added when it is not one of these. */
const WINDOWS = [0, 7, 30, 60, 90];

/**
 * Expiry (WSO-039, F-INV-005): the batches that still show stock and are past
 * their date or near it, the earliest first, with what they cost. An expired
 * batch is written off here in one entry that names it.
 */
@Component({
  selector: 'ws-expiry-page',
  imports: [BranchLineComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header class="ws-row ws-row--between">
        <div>
          <h1 class="ws-page-title">{{ t('expiry.title') }}</h1>
          <p class="ws-page-subtitle">{{ t('expiry.subtitle') }}</p>
          <ws-branch-line />
        </div>
        <div class="ws-row controls">
          <div class="ws-field">
            <label class="ws-label" for="e-window">{{ t('expiry.window') }}</label>
            <select id="e-window" class="ws-select" (change)="look(value($event))" [disabled]="loading()">
              @for (w of windows(); track w) { <option [value]="w" [selected]="w === withinDays()">{{ w === 0 ? t('expiry.onlyExpired') : days(w) }}</option> }
            </select>
          </div>
          @if (isOwner()) {
            <form class="ws-field" (submit)="saveAlert($event)">
              <label class="ws-label" for="e-alert">{{ t('expiry.alertDays') }}</label>
              <div class="ws-row">
                <input id="e-alert" class="ws-input num alert" inputmode="numeric" maxlength="3" [value]="alertInput()" (input)="alertInput.set(value($event))" required />
                <button type="submit" class="ws-btn ws-btn--ghost" [disabled]="busy()">{{ t('expiry.alertSave') }}</button>
              </div>
            </form>
          }
        </div>
      </header>

      @if (notice(); as n) {
        <div class="ws-banner" role="status" [class.ws-banner--error]="n.kind === 'error'" [class.ws-banner--success]="n.kind === 'success'">{{ n.text }}</div>
      }

      @if (view(); as v) {
        <section class="ws-grid" [attr.aria-label]="t('expiry.title')">
          <article class="ws-card stat">
            <span class="stat__label">{{ t('expiry.summary.expired') }}</span>
            <span class="stat__value num" [class.stat__value--alarm]="v.expired.batches > 0">{{ v.expired.batches }}</span>
            <span class="stat__note">
              @if (seesCost()) {
                {{ t('expiry.atCost', { amount: inr(v.expired.value) }) }}
                @if (v.expired.unvalued > 0) { · {{ t('expiry.unvalued', { count: v.expired.unvalued }) }} }
              }
            </span>
          </article>
          <article class="ws-card stat">
            <span class="stat__label">{{ t('expiry.summary.expiring') }}</span>
            <span class="stat__value num">{{ v.expiring.batches }}</span>
            <span class="stat__note">
              @if (seesCost()) {
                {{ t('expiry.atCost', { amount: inr(v.expiring.value) }) }}
                @if (v.expiring.unvalued > 0) { · {{ t('expiry.unvalued', { count: v.expiring.unvalued }) }} }
              }
            </span>
          </article>
        </section>
      }

      <p class="ws-help">{{ t('expiry.howCounted') }}</p>

      <div class="ws-table-wrap">
        <table class="ws-table">
          <thead>
            <tr>
              <th scope="col">{{ t('products.item') }}</th>
              <th scope="col">{{ t('stock.batch') }}</th>
              <th scope="col">{{ t('stock.expiry') }}</th>
              <th scope="col" class="is-numeric">{{ t('stock.onHand') }}</th>
              @if (seesCost()) {
                <th scope="col" class="is-numeric hide-md">{{ t('expiry.value') }}</th>
              }
              <th scope="col"><span class="visually-hidden">{{ t('expiry.writeOff') }}</span></th>
            </tr>
          </thead>
          <tbody>
            @for (r of view()?.rows ?? []; track r.batchId) {
              <tr>
                <td class="item">
                  <strong>{{ primaryName(r) }}</strong>
                  @if (secondaryName(r); as s) { <div class="ws-help">{{ s }}</div> }
                </td>
                <td class="num one-line"><strong>{{ r.batchNo }}</strong></td>
                <td>
                  <div class="num one-line">{{ r.expiryDate }}</div>
                  <span class="ws-pill" [class.ws-pill--danger]="r.state === 'expired'" [class.ws-pill--pending]="r.state === 'expiring'">{{ words(r.daysLeft) }}</span>
                </td>
                <td class="is-numeric one-line"><strong class="num">{{ r.onHandText }}</strong> <span class="unit">{{ unitName(r) }}</span></td>
                @if (seesCost()) {
                  <td class="is-numeric num hide-md">{{ r.value === null ? '—' : inr(r.value) }}</td>
                }
                <td class="is-numeric act">
                  @if (canAdjust() && r.state === 'expired') {
                    <button type="button" class="ws-btn ws-btn--ghost" (click)="ask(r)">{{ t('expiry.writeOff') }}</button>
                  }
                </td>
              </tr>
              @if (asking() === r.batchId) {
                <tr class="detail">
                  <td colspan="6">
                    <form class="ws-row" (submit)="writeOff($event, r)">
                      <span class="question">{{ t('expiry.writeOffAsk', { batch: r.batchNo, qty: r.onHandText + ' ' + unitName(r) }) }}</span>
                      <input class="ws-input note" [attr.aria-label]="t('stock.note')" [placeholder]="t('stock.note')" [value]="note()" (input)="note.set(value($event))" maxlength="300" />
                      <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy()">{{ busy() ? t('common.loading') : t('expiry.writeOffConfirm') }}</button>
                      <button type="button" class="ws-btn ws-btn--ghost" (click)="asking.set(null)">{{ t('common.cancel') }}</button>
                    </form>
                  </td>
                </tr>
              }
            } @empty {
              <tr>
                <td colspan="6" class="empty">
                  @if (loading()) {
                    {{ t('common.loading') }}
                  } @else {
                    <strong>{{ t('expiry.empty') }}</strong>
                    <div class="ws-help">{{ t('expiry.emptyHelp') }}</div>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    .controls { align-items: flex-end; }
    .alert { width: 88px; }
    .stat { display: flex; flex-direction: column; gap: var(--space-1); }
    .stat__label { font-size: 13px; line-height: 18px; font-weight: 500; color: var(--ink-muted); }
    .stat__value { font-size: 32px; line-height: 40px; font-weight: 600; }
    .stat__value--alarm { color: var(--red-600); }
    .stat__note { font-size: 13px; line-height: 18px; color: var(--ink-subtle); }
    .detail td { background: var(--surface-2); }
    .one-line { white-space: nowrap; }
    .unit { margin-inline-start: var(--space-1); color: var(--ink-muted); }
    .item { min-width: 180px; }
    .act .ws-btn { padding-inline: var(--space-2); white-space: nowrap; }
    .question { flex: 1 1 320px; }
    .note { flex: 1 1 200px; }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
  `,
})
export class ExpiryPage {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(SessionStore);
  private readonly api = inject(ApiService);

  protected readonly view = signal<ExpiryView | null>(null);
  private readonly branches = inject(BranchStore);
  /** The branch being worked in (chosen in the top bar when there is more than one). */
  protected readonly branch = this.branches.current;
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly notice = signal<{ kind: 'error' | 'success'; text: string } | null>(null);
  /** How far ahead the list looks; null until the shop's own setting is known. */
  protected readonly withinDays = signal<number | null>(null);
  protected readonly alertInput = signal('');
  /** The batch whose write-off is being confirmed. */
  protected readonly asking = signal<string | null>(null);
  protected readonly note = signal('');
  protected readonly seesCost = this.session.seesCost;
  protected readonly isOwner = computed(() => this.session.selected()?.role === 'owner');
  protected readonly canAdjust = computed(() => ['owner', 'manager'].includes(this.session.selected()?.role ?? ''));
  protected readonly windows = computed(() => {
    const own = this.view()?.alertDays;
    return [...new Set(own === undefined ? WINDOWS : [...WINDOWS, own])].sort((a, b) => a - b);
  });

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected words = (daysLeft: number) => expiryWords(this.t, daysLeft);
  protected days = (n: number) => daysWords(this.t, n);
  protected inr = (amount: number) => formatInr(amount);
  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected primaryName(r: ExpiryRow): string {
    return this.i18n.lang() === 'ta' && r.nameTa ? r.nameTa : r.name;
  }
  protected secondaryName(r: ExpiryRow): string | null {
    if (!r.nameTa) return null;
    return this.i18n.lang() === 'ta' ? r.name : r.nameTa;
  }
  protected unitName(r: ExpiryRow): string {
    return this.i18n.lang() === 'ta' && r.unit.nameTa ? r.unit.nameTa : r.unit.name;
  }

  constructor() {
    // Another branch has other batches: a write-off being confirmed belongs to the branch before.
    whenBranchChanges(() => {
      this.asking.set(null);
      void this.refresh();
    });
  }

  private async refresh(): Promise<void> {
    this.loading.set(true);
    try {
      const params = new URLSearchParams();
      if (this.branch()) params.set('branchId', (this.branch() as Branch).id);
      const within = this.withinDays();
      if (within !== null) params.set('withinDays', String(within));
      const view = await this.api.get<ExpiryView>(`/inventory/expiry?${params.toString()}`);
      this.view.set(view);
      this.withinDays.set(view.withinDays);
      if (!this.alertInput()) this.alertInput.set(String(view.alertDays));
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.loading.set(false);
    }
  }

  protected async look(value: string): Promise<void> {
    this.withinDays.set(Number(value));
    this.asking.set(null);
    await this.refresh();
  }

  /** The owner's setting: how many days ahead a batch counts as near its expiry, here and on the stock page. */
  protected async saveAlert(event: Event): Promise<void> {
    event.preventDefault();
    const days = Number(this.alertInput());
    if (!/^\d{1,3}$/.test(this.alertInput().trim()) || days < 1 || days > 365) {
      this.notice.set({ kind: 'error', text: this.t('expiry.alertInvalid') });
      return;
    }
    this.busy.set(true);
    this.notice.set(null);
    try {
      await this.api.put('/settings/inventory.expiry_alert_days', { value: days });
      this.alertInput.set(String(days));
      this.withinDays.set(days);
      await this.refresh();
      this.notice.set({ kind: 'success', text: this.t('expiry.alertSaved', { period: this.days(days) }) });
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  protected ask(r: ExpiryRow): void {
    this.note.set('');
    this.notice.set(null);
    this.asking.set(r.batchId);
  }

  /** One wastage entry for everything the batch still shows. */
  protected async writeOff(event: Event, r: ExpiryRow): Promise<void> {
    event.preventDefault();
    if (!this.branch()) return;
    this.busy.set(true);
    this.notice.set(null);
    try {
      await this.api.post('/inventory/adjustments', {
        branchId: (this.branch() as Branch).id,
        variantId: r.variantId,
        reason: 'wastage',
        quantity: r.onHand,
        batchId: r.batchId,
        // What this row showed: if someone else has written the batch off meanwhile, it is not done twice.
        expectedOnHand: r.onHand,
        note: this.note() || undefined,
      });
      this.asking.set(null);
      await this.refresh();
      this.notice.set({ kind: 'success', text: this.t('expiry.writtenOff', { batch: r.batchNo, qty: `${r.onHandText} ${this.unitName(r)}` }) });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'STOCK_CHANGED') {
        // The list was out of date: show what is true now, and say why nothing was written.
        this.asking.set(null);
        await this.refresh();
      }
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === 'BRANCH_CLOSED') return this.t('errors.branchClosed');
      if (error.code === 'BRANCH_NOT_ALLOWED') return this.t('errors.branchNotAllowed');
      if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
      if (error.code === 'NEGATIVE_STOCK') return this.t('stock.error.negative');
      if (error.code === 'STOCK_CHANGED') return this.t('expiry.changed');
      if (error.code === 'INVALID_SETTING') return this.t('expiry.alertInvalid');
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('errors.forbidden');
      if (error.errors.length) return error.errors.map((e) => `${e.label}: ${e.message}`).join(' · ');
    }
    return this.t('errors.generic');
  }
}
