import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { formatWhenInIndia } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchLineComponent } from '../../core/branch-line.component';
import { BranchStore, whenBranchChanges } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import { expiryWords, type BatchesView, type Branch, type Level, type Movement } from './stock.types';

type Reason = 'opening' | 'adjustment' | 'wastage' | 'count';
const REASONS: Reason[] = ['opening', 'adjustment', 'wastage', 'count'];
/** In the batch chooser: the item as a whole, the stock that belongs to no batch, a batch typed now. */
const WHOLE = '';
const NO_BATCH = 'none';
const NEW_BATCH = 'new';

interface AdjustResult {
  warned: boolean;
  negative: boolean;
  batch: { batchNo: string; onHandText: string; negative: boolean } | null;
}

/** Stock (WSO-026, WSO-039): what is on hand, its batches first-expiring first, entries by hand and the history of each item. */
@Component({
  selector: 'ws-stock-page',
  imports: [BranchLineComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header class="ws-row ws-row--between">
        <div>
          <h1 class="ws-page-title">{{ t('stock.title') }}</h1>
          <p class="ws-page-subtitle">{{ t('stock.subtitle') }}</p>
          <ws-branch-line />
        </div>
        @if (isOwner()) {
          <div class="ws-field">
            <label class="ws-label" for="negative-mode">{{ t('stock.negativeMode') }}</label>
            <select id="negative-mode" class="ws-select" (change)="setMode(value($event))" [disabled]="busy()">
              @for (m of modes; track m) { <option [value]="m" [selected]="m === mode()">{{ t('stock.negativeMode.' + m) }}</option> }
            </select>
          </div>
        }
      </header>

      @if (notice(); as n) {
        <div class="ws-banner" role="status" [class.ws-banner--error]="n.kind === 'error'" [class.ws-banner--success]="n.kind === 'success'" [class.ws-banner--warn]="n.kind === 'warn'">{{ n.text }}</div>
      }

      <div class="ws-field">
        <label class="ws-label" for="s-search">{{ t('stock.search') }}</label>
        <input id="s-search" class="ws-input" type="search" [value]="q()" (input)="search(value($event))" />
      </div>

      <div class="ws-table-wrap">
        <table class="ws-table">
          <thead>
            <tr>
              <th scope="col">{{ t('products.item') }}</th>
              <th scope="col" class="hide-md">{{ t('products.sku') }}</th>
              <th scope="col" class="is-numeric">{{ t('stock.onHand') }}</th>
              <th scope="col" class="is-numeric hide-md">{{ t('stock.reorder') }}</th>
              <th scope="col">{{ t('stock.status') }}</th>
              <th scope="col"><span class="visually-hidden">{{ t('stock.adjust') }}</span></th>
            </tr>
          </thead>
          <tbody>
            @for (r of levels(); track r.variantId) {
              <tr>
                <td>
                  <strong>{{ primaryName(r) }}</strong>
                  @if (secondaryName(r); as s) { <div class="ws-help">{{ s }}</div> }
                </td>
                <td class="num hide-md">{{ r.sku }}</td>
                <td class="is-numeric quantity">
                  <span class="on-hand num" [class.on-hand--negative]="r.negative">{{ r.onHandText }}</span> <span class="unit">{{ unitName(r) }}</span>
                  @if (r.reorderLevel !== null) { <div class="ws-help reorder-note">{{ t('stock.reorder') }}: <span class="num">{{ r.reorderLevel }}</span></div> }
                  @if (r.incoming > 0) { <div class="ws-help incoming" data-testid="incoming">{{ t('stock.incoming', { qty: r.incomingText }) }}</div> }
                </td>
                <td class="is-numeric num hide-md">{{ r.reorderLevel === null ? '—' : r.reorderLevel }}</td>
                <td>
                  <div class="pills">
                    @if (r.negative) {
                      <span class="ws-pill ws-pill--pending">{{ t('stock.negative') }}</span>
                    } @else if (r.low) {
                      <span class="ws-pill ws-pill--pending">{{ t('stock.low') }}</span>
                    } @else {
                      <span class="ws-pill ws-pill--online">{{ t('stock.ok') }}</span>
                    }
                    @if (r.expiredOnHand > 0) { <span class="ws-pill ws-pill--danger">{{ t('stock.expiredQty', { qty: plain(r.expiredOnHand, r) }) }}</span> }
                    @if (r.expiringOnHand > 0) { <span class="ws-pill ws-pill--pending">{{ t('stock.expiringQty', { qty: plain(r.expiringOnHand, r) }) }}</span> }
                  </div>
                </td>
                <td class="is-numeric actions">
                  @if (canAdjust()) {
                    <button type="button" class="ws-btn ws-btn--ghost" (click)="openAdjust(r)">{{ t('stock.adjust') }}</button>
                  }
                  @if (hasBatches(r)) {
                    <button type="button" class="ws-btn ws-btn--ghost" [attr.aria-expanded]="batchesFor() === r.variantId" (click)="toggleBatches(r)">{{ t('stock.batches') }}</button>
                  }
                  <button type="button" class="ws-btn ws-btn--ghost" [attr.aria-expanded]="historyFor() === r.variantId" (click)="toggleHistory(r)">{{ t('stock.history') }}</button>
                </td>
              </tr>
              @if (adjusting() === r.variantId) {
                <tr class="detail">
                  <td colspan="6">
                    <form class="ws-row" (submit)="record($event, r)">
                      <select class="ws-select" [attr.aria-label]="t('stock.reason')" (change)="reason.set(asReason(value($event)))">
                        @for (x of reasonsOffered(); track x) { <option [value]="x" [selected]="x === reason()">{{ t('stock.reason.' + x) }}</option> }
                      </select>
                      @if (hasBatches(r)) {
                        <select class="ws-select" [attr.aria-label]="t('stock.batch')" (change)="choosePart(value($event))" [disabled]="!parts()">
                          @if (!r.trackBatches) { <option [value]="whole" [selected]="part() === whole">{{ t('stock.wholeItem') }}</option> }
                          @for (b of parts()?.batches ?? []; track b.batchId) {
                            <option [value]="b.batchId" [selected]="part() === b.batchId">{{ b.batchNo }} · {{ b.expiryDate ?? t('expiry.noDate') }} · {{ b.onHandText }}</option>
                          }
                          @if (parts() && parts()?.withoutBatch !== 0) {
                            <option [value]="noBatch" [selected]="part() === noBatch">{{ t('stock.withoutBatch') }} · {{ parts()?.withoutBatchText }}</option>
                          }
                          <option [value]="newBatch" [selected]="part() === newBatch">{{ t('stock.newBatch') }}</option>
                        </select>
                      }
                      @if (part() === newBatch) {
                        <input class="ws-input num batch-no" [attr.aria-label]="t('stock.batchNo')" [placeholder]="t('stock.batchNo')" [value]="batchNo()" (input)="batchNo.set(value($event))" maxlength="40" required />
                        <input class="ws-input num" type="date" [attr.aria-label]="t('stock.expiry')" [value]="batchExpiry()" (input)="batchExpiry.set(value($event))" />
                      }
                      <input class="ws-input num qty" inputmode="decimal" [attr.aria-label]="t('stock.quantity')" [placeholder]="t('stock.quantity')" [value]="quantity()" (input)="quantity.set(value($event))" required />
                      <input class="ws-input note" [attr.aria-label]="t('stock.note')" [placeholder]="t('stock.note')" [value]="note()" (input)="note.set(value($event))" maxlength="300" />
                      <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy() || !quantity()">{{ busy() ? t('common.loading') : t('stock.save') }}</button>
                      <button type="button" class="ws-btn ws-btn--ghost" (click)="adjusting.set(null)">{{ t('common.cancel') }}</button>
                    </form>
                    @if (part() === newBatch) { <p class="ws-help">{{ t('stock.monthYearHint') }}</p> }
                  </td>
                </tr>
              }
              @if (batchesFor() === r.variantId) {
                <tr class="detail">
                  <td colspan="6">
                    @if (parts(); as p) {
                      @if (p.batches.length === 0 && p.withoutBatch === 0) {
                        <p class="ws-help">{{ t('stock.noBatches') }}</p>
                      } @else {
                        <p class="ws-help">{{ t('stock.firstExpiring') }}</p>
                        <table class="ws-table history">
                          <thead>
                            <tr>
                              <th scope="col">{{ t('stock.batch') }}</th>
                              <th scope="col">{{ t('stock.expiry') }}</th>
                              <th scope="col">{{ t('expiry.left') }}</th>
                              <th scope="col" class="is-numeric">{{ t('stock.onHand') }}</th>
                            </tr>
                          </thead>
                          <tbody>
                            @for (b of p.batches; track b.batchId) {
                              <tr>
                                <td class="num batch-id"><strong>{{ b.batchNo }}</strong></td>
                                <td class="num batch-id">{{ b.expiryDate ?? '—' }}</td>
                                <td>
                                  <span class="ws-pill" [class.ws-pill--danger]="b.state === 'expired'" [class.ws-pill--pending]="b.state === 'expiring'" [class.ws-pill--online]="b.state === 'fresh'" [class.ws-pill--muted]="b.state === 'no_date'">{{ words(b.daysLeft) }}</span>
                                  @if (b.onHand < 0) { <div class="ws-help">{{ t('stock.batchBelowZero') }}</div> }
                                </td>
                                <td class="is-numeric num"><span class="on-hand" [class.on-hand--negative]="b.onHand < 0">{{ b.onHandText }}</span></td>
                              </tr>
                            }
                            @if (p.withoutBatch !== 0) {
                              <tr>
                                <td colspan="3">
                                  {{ t('stock.withoutBatch') }}
                                  @if (p.withoutBatch < 0) { <div class="ws-help">{{ t('stock.withoutBatchBelowZero') }}</div> }
                                </td>
                                <td class="is-numeric num"><span class="on-hand" [class.on-hand--negative]="p.withoutBatch < 0">{{ p.withoutBatchText }}</span></td>
                              </tr>
                            }
                          </tbody>
                        </table>
                      }
                    } @else {
                      <p class="ws-help">{{ t('common.loading') }}</p>
                    }
                  </td>
                </tr>
              }
              @if (historyFor() === r.variantId) {
                <tr class="detail">
                  <td colspan="6">
                    @if (history().length === 0) {
                      <p class="ws-help">{{ t('stock.noMovements') }}</p>
                    } @else {
                      <table class="ws-table history">
                        <thead>
                          <tr>
                            <th scope="col">{{ t('stock.when') }}</th>
                            <th scope="col">{{ t('stock.reason') }}</th>
                            <th scope="col">{{ t('stock.batch') }}</th>
                            <th scope="col" class="is-numeric">{{ t('stock.change') }}</th>
                            <th scope="col">{{ t('stock.note') }}</th>
                            <th scope="col">{{ t('stock.by') }}</th>
                          </tr>
                        </thead>
                        <tbody>
                          @for (m of history(); track m.id) {
                            <tr>
                              <td class="num">{{ when(m.createdAt) }}</td>
                              <td>{{ reasonLabel(m) }}@if (m.countNo) { <div class="ws-help">{{ t('counts.no', { no: m.countNo }) }}</div> }@if (m.transferNo) { <div class="ws-help num">{{ m.transferNo }}</div> }</td>
                              <td class="num batch-id">{{ m.batchNo ?? '' }}</td>
                              <td class="is-numeric num">{{ m.qtyText }}</td>
                              <td>{{ m.note ?? '' }}</td>
                              <td>{{ m.by ?? '' }}</td>
                            </tr>
                          }
                        </tbody>
                      </table>
                    }
                  </td>
                </tr>
              }
            } @empty {
              <tr><td colspan="6" class="empty">{{ loading() ? t('common.loading') : q() ? t('products.noMatch') : t('stock.empty') }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    .actions { white-space: nowrap; }
    /* Three actions beside an item: closer together than buttons that stand alone. */
    .actions .ws-btn { padding-inline: var(--space-2); }
    @media (max-width: 760px) { .actions { white-space: normal; } }
    .quantity { white-space: nowrap; }
    .on-hand { font-weight: 600; }
    .on-hand--negative { color: var(--red-600); }
    .unit { margin-inline-start: var(--space-1); color: var(--ink-muted); }
    /* Where the reorder column has stepped aside (laptop widths), the level is said under the quantity instead. */
    .reorder-note { display: none; }
    @media (max-width: 1535px) { .reorder-note { display: block; } }
    .pills { display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-1); }
    .batch-id { white-space: nowrap; }
    .detail td { background: var(--surface-2); }
    .qty { width: 120px; }
    .batch-no { width: 160px; }
    .note { flex: 1 1 200px; }
    .history { font-size: 13px; }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
  `,
})
export class StockPage implements OnInit {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(SessionStore);
  private readonly api = inject(ApiService);

  protected readonly modes = ['warn', 'block', 'allow'];
  protected readonly whole = WHOLE;
  protected readonly noBatch = NO_BATCH;
  protected readonly newBatch = NEW_BATCH;
  protected readonly levels = signal<Level[]>([]);
  private readonly branches = inject(BranchStore);
  /** The branch being worked in (chosen in the top bar when there is more than one). */
  protected readonly branch = this.branches.current;
  protected readonly q = signal('');
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly notice = signal<{ kind: 'error' | 'success' | 'warn'; text: string } | null>(null);
  protected readonly mode = signal('warn');
  protected readonly adjusting = signal<string | null>(null);
  protected readonly historyFor = signal<string | null>(null);
  protected readonly history = signal<Movement[]>([]);
  protected readonly batchesFor = signal<string | null>(null);
  /** The batches of the item whose entry form or batch list is open; null while they load. */
  protected readonly parts = signal<BatchesView | null>(null);
  protected readonly reason = signal<Reason>('opening');
  /** Which part of the item the entry is about: the whole item, one of its batches, stock without a batch, or a new batch. */
  protected readonly part = signal<string>(WHOLE);
  protected readonly batchNo = signal('');
  protected readonly batchExpiry = signal('');
  protected readonly quantity = signal('');
  protected readonly note = signal('');
  protected readonly isOwner = computed(() => this.session.selected()?.role === 'owner');
  protected readonly canAdjust = computed(() => ['owner', 'manager'].includes(this.session.selected()?.role ?? ''));
  /** A batch that is first heard of in an entry is coming in or being counted; nothing can be thrown away from it. */
  protected readonly reasonsOffered = computed<Reason[]>(() => (this.part() === NEW_BATCH ? REASONS.filter((r) => r !== 'wastage') : REASONS));
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected when = (iso: string) => formatWhenInIndia(iso);
  protected words = (daysLeft: number | null) => expiryWords(this.t, daysLeft);
  /** A purchase that takes stock out is the cancellation of a bill entered by mistake. */
  protected reasonLabel(m: Movement): string {
    if (m.reason === 'purchase' && m.qtyDelta < 0) return this.t('stock.reason.purchase_cancelled');
    // A transfer that was taken back while on its way: the goods are in this branch's stock again.
    if (m.reason === 'transfer_out' && m.qtyDelta > 0) return this.t('stock.reason.transfer_cancelled');
    // What was short of a transfer on arrival is written off by the receipt.
    if (m.reason === 'wastage' && m.transferNo) return this.t('stock.reason.transfer_short');
    return this.t(`stock.reason.${m.reason}`);
  }
  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected asReason(v: string): Reason {
    return (REASONS as string[]).includes(v) ? (v as Reason) : 'adjustment';
  }
  protected primaryName(r: Level): string {
    return this.i18n.lang() === 'ta' && r.nameTa ? r.nameTa : r.name;
  }
  protected secondaryName(r: Level): string | null {
    if (!r.nameTa) return null;
    return this.i18n.lang() === 'ta' ? r.name : r.nameTa;
  }
  protected unitName(r: Level): string {
    return this.i18n.lang() === 'ta' && r.unit.nameTa ? r.unit.nameTa : r.unit.name;
  }
  /** An item shows its batches when the shop keeps it by batch, or when a purchase gave it one. */
  protected hasBatches(r: Level): boolean {
    return r.trackBatches || r.batches > 0;
  }
  /** A quantity as the unit writes it: "6", "2.5". */
  protected plain(n: number, r: Level): string {
    const fixed = n.toFixed(r.unit.decimals);
    return r.unit.decimals > 0 ? fixed.replace(/\.?0+$/, '') : fixed;
  }

  constructor() {
    // Another branch has other stock: whatever is open on screen belongs to the branch before.
    whenBranchChanges(() => {
      this.adjusting.set(null);
      this.historyFor.set(null);
      this.batchesFor.set(null);
      this.parts.set(null);
      void this.refresh();
    });
  }

  async ngOnInit(): Promise<void> {
    try {
      const settings = await this.api.get<Record<string, unknown>>('/settings');
      this.mode.set(String(settings['inventory.negative_stock'] ?? 'warn'));
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    }
  }

  protected search(q: string): void {
    this.q.set(q);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.refresh(), 250);
  }

  private async refresh(): Promise<void> {
    this.loading.set(true);
    try {
      const params = new URLSearchParams();
      if (this.branch()) params.set('branchId', (this.branch() as Branch).id);
      if (this.q().trim()) params.set('q', this.q().trim());
      this.levels.set(await this.api.get<Level[]>(`/inventory/levels?${params.toString()}`));
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.loading.set(false);
    }
  }

  protected async openAdjust(r: Level): Promise<void> {
    this.reason.set(r.onHand === 0 ? 'opening' : 'adjustment');
    this.quantity.set('');
    this.note.set('');
    this.batchNo.set('');
    this.batchExpiry.set('');
    this.part.set(r.trackBatches ? NEW_BATCH : WHOLE);
    // The batch list and the entry form share what they know of one item: another item's list is closed.
    if (this.batchesFor() !== r.variantId) this.batchesFor.set(null);
    this.adjusting.set(r.variantId);
    if (!this.hasBatches(r)) return;
    const parts = await this.loadParts(r.variantId);
    // Kept by batch: start on the batch that expires first, or on a new one when there is none yet.
    if (parts && r.trackBatches && this.adjusting() === r.variantId) this.choosePart(parts.batches[0]?.batchId ?? NEW_BATCH);
  }

  protected choosePart(part: string): void {
    this.part.set(part);
    if (part === NEW_BATCH && this.reason() === 'wastage') this.reason.set('opening');
  }

  protected async record(event: Event, r: Level): Promise<void> {
    event.preventDefault();
    if (!this.branch()) return;
    const part = this.part();
    if (part === NEW_BATCH && !this.batchNo().trim()) {
      this.notice.set({ kind: 'error', text: this.t('stock.error.batchNoNeeded') });
      return;
    }
    this.busy.set(true);
    this.notice.set(null);
    try {
      const result = await this.api.post<AdjustResult>('/inventory/adjustments', {
        branchId: (this.branch() as Branch).id,
        variantId: r.variantId,
        reason: this.reason(),
        quantity: Number(this.quantity()),
        note: this.note() || undefined,
        batchId: part !== WHOLE && part !== NEW_BATCH ? part : undefined,
        batch: part === NEW_BATCH ? { batchNo: this.batchNo().trim(), expiryDate: this.batchExpiry() || undefined } : undefined,
      });
      this.adjusting.set(null);
      const saved = result.batch ? this.t('stock.savedBatch', { batch: result.batch.batchNo, qty: result.batch.onHandText }) : this.t('stock.saved');
      if (result.warned) this.notice.set({ kind: 'warn', text: `${saved} ${this.t('stock.negative')}.` });
      else if (result.batch?.negative) this.notice.set({ kind: 'warn', text: `${saved} ${this.t('stock.batchBelowZero')}` });
      else this.notice.set({ kind: 'success', text: saved });
      await this.refresh();
      if (this.historyFor() === r.variantId) await this.loadHistory(r.variantId);
      if (this.batchesFor() === r.variantId) await this.loadParts(r.variantId);
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  protected async toggleBatches(r: Level): Promise<void> {
    if (this.batchesFor() === r.variantId) {
      this.batchesFor.set(null);
      return;
    }
    if (this.adjusting() !== r.variantId) this.adjusting.set(null);
    this.batchesFor.set(r.variantId);
    await this.loadParts(r.variantId);
  }

  private async loadParts(variantId: string): Promise<BatchesView | null> {
    this.parts.set(null);
    try {
      const params = new URLSearchParams({ variantId });
      if (this.branch()) params.set('branchId', (this.branch() as Branch).id);
      const parts = await this.api.get<BatchesView>(`/inventory/batches?${params.toString()}`);
      this.parts.set(parts);
      return parts;
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
      return null;
    }
  }

  protected async toggleHistory(r: Level): Promise<void> {
    if (this.historyFor() === r.variantId) {
      this.historyFor.set(null);
      return;
    }
    this.historyFor.set(r.variantId);
    await this.loadHistory(r.variantId);
  }

  private async loadHistory(variantId: string): Promise<void> {
    try {
      const params = new URLSearchParams({ variantId });
      if (this.branch()) params.set('branchId', (this.branch() as Branch).id);
      this.history.set(await this.api.get<Movement[]>(`/inventory/movements?${params.toString()}`));
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    }
  }

  protected async setMode(value: string): Promise<void> {
    this.busy.set(true);
    try {
      const saved = await this.api.put<{ value: string }>('/settings/inventory.negative_stock', { value });
      this.mode.set(saved.value);
    } catch (error) {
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
      if (error.code === 'ADJUSTMENT_DECIMALS') return Number(error.details['decimals']) === 0 ? this.t('stock.error.whole') : this.t('stock.error.decimals', { decimals: Number(error.details['decimals']) });
      if (error.code === 'ADJUSTMENT_ZERO') return this.t('stock.error.zero');
      if (error.code === 'BATCH_REQUIRED') return this.t('stock.error.batchRequired');
      if (error.code === 'BATCH_MISMATCH') return this.t('stock.error.batchMismatch');
      if (error.code === 'BATCH_NOT_FOUND') return this.t('stock.error.batchNotFound');
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('errors.forbidden');
      if (error.errors.some((e) => e.field === 'batch.batchNo')) return this.t('stock.error.batchNoNeeded');
      if (error.errors.some((e) => e.field === 'batch')) return this.t('stock.error.newBatchOut');
      if (error.errors.length) return error.errors.map((e) => `${e.field}: ${e.message}`).join(' · ');
    }
    return this.t('errors.generic');
  }
}
