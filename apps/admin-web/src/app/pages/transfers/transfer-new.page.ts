import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiError, ApiService, type ApiFieldError } from '../../core/api.service';
import { BranchLineComponent } from '../../core/branch-line.component';
import { BranchStore, whenBranchChanges } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { expiryWords, type BatchRow, type BatchesView, type Level } from '../stock/stock.types';
import type { BranchName, TransferView } from './transfer.types';

/** In the batch chooser of a line: the item as a whole, or its stock that belongs to no batch. */
const WHOLE = '';
const NO_BATCH = 'none';

interface Line {
  key: number;
  item: Level;
  /** The item's batches at this branch, first-expiring first; null when it has none or while they load. */
  batches: BatchRow[] | null;
  /** WHOLE, NO_BATCH or a batch id. */
  part: string;
  qty: string;
}

/**
 * Send stock to another branch (WSO-041, ADR-020). The goods leave this
 * branch's stock when the transfer is sent and enter the other branch's when
 * it says what arrived. The source is the branch being worked in.
 */
@Component({
  selector: 'ws-transfer-new-page',
  imports: [RouterLink, BranchLineComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <p><a routerLink="/app/transfers">← {{ t('transfers.title') }}</a></p>
      <header>
        <h1 class="ws-page-title">{{ t('transfers.send') }}</h1>
        <ws-branch-line />
        <p class="ws-page-subtitle">{{ t('transfers.sendHelp') }}</p>
      </header>

      @if (notice(); as n) {
        <div class="ws-banner ws-banner--error" role="alert">{{ n }}</div>
      }

      @if (loaded() && destinations().length === 0) {
        <p class="ws-banner ws-banner--info">{{ t('transfers.oneBranch') }}</p>
      } @else {
        <form class="ws-stack" (submit)="send($event)">
          <div class="ws-card ws-grid">
            <div class="ws-field">
              <label class="ws-label" for="tr-to">{{ t('transfers.to') }}</label>
              <select id="tr-to" class="ws-select" required (change)="toBranchId.set(value($event)); clear('toBranchId')" [attr.aria-invalid]="error('toBranchId') ? 'true' : null">
                <option value="" [selected]="!toBranchId()">{{ t('transfers.chooseBranch') }}</option>
                @for (b of destinations(); track b.id) {
                  <option [value]="b.id" [selected]="b.id === toBranchId()">{{ branchName(b) }}</option>
                }
              </select>
              @if (error('toBranchId'); as e) {
                <span class="ws-error">{{ e }}</span>
              }
            </div>
            <div class="ws-field">
              <label class="ws-label" for="tr-note">{{ t('transfers.note') }}</label>
              <input id="tr-note" class="ws-input" maxlength="300" [value]="note()" (input)="note.set(value($event))" />
            </div>
          </div>

          <div class="ws-field">
            <label class="ws-label" for="tr-search">{{ t('purchases.addItem') }}</label>
            <input id="tr-search" class="ws-input" type="search" autocomplete="off" [value]="q()" (input)="search(value($event))" />
          </div>
          @if (q().trim()) {
            <ul class="found">
              @for (r of found(); track r.variantId) {
                <li>
                  <span>
                    <strong>{{ itemName(r) }}</strong>
                    <span class="ws-help">{{ t('transfers.here', { qty: r.onHandText, unit: unitName(r) }) }}</span>
                  </span>
                  <button type="button" class="ws-btn ws-btn--secondary" (click)="add(r)" [disabled]="has(r)" [attr.aria-label]="t('purchases.add') + ': ' + itemName(r)">{{ t('purchases.add') }}</button>
                </li>
              } @empty {
                <li class="ws-help">{{ searching() ? t('common.loading') : t('products.noMatch') }}</li>
              }
            </ul>
          }

          <div class="ws-table-wrap">
            <table class="ws-table lines">
              <thead>
                <tr>
                  <th scope="col">{{ t('products.item') }}</th>
                  <th scope="col">{{ t('transfers.col.batch') }}</th>
                  <th scope="col" class="is-numeric">{{ t('purchases.qty') }}</th>
                  <th scope="col"><span class="visually-hidden">{{ t('purchases.remove') }}</span></th>
                </tr>
              </thead>
              <tbody>
                @for (l of lines(); track l.key; let i = $index) {
                  <tr>
                    <td>
                      <strong>{{ itemName(l.item) }}</strong>
                      <div class="ws-help">{{ t('transfers.here', { qty: l.item.onHandText, unit: unitName(l.item) }) }}</div>
                      @if (lineError(i); as e) {
                        <div class="ws-error">{{ e }}</div>
                      }
                    </td>
                    <td>
                      @if (l.batches; as batches) {
                        <select class="ws-select batch" [attr.aria-label]="t('transfers.col.batch') + ': ' + itemName(l.item)" (change)="setPart(l, value($event))" [attr.aria-invalid]="lineInvalid(i, 'batchId') ? 'true' : null">
                          @if (!l.item.trackBatches) {
                            <option [value]="whole" [selected]="l.part === whole">{{ t('transfers.wholeItem') }}</option>
                          } @else {
                            <option [value]="whole" [selected]="l.part === whole" disabled>{{ t('transfers.chooseBatch') }}</option>
                          }
                          @for (b of batches; track b.batchId) {
                            <option [value]="b.batchId" [selected]="l.part === b.batchId">{{ b.batchNo }} · {{ b.onHandText }} · {{ words(b.daysLeft) }}</option>
                          }
                          @if (!l.item.trackBatches) {
                            <option [value]="noBatch" [selected]="l.part === noBatch">{{ t('stock.withoutBatch') }}</option>
                          }
                        </select>
                      } @else {
                        <span class="ws-help">—</span>
                      }
                    </td>
                    <td class="is-numeric">
                      <input [id]="'tr-qty-' + l.key" class="ws-input num small" inputmode="decimal" [attr.aria-label]="t('purchases.qty') + ': ' + itemName(l.item)" [attr.aria-invalid]="lineInvalid(i, 'qty') ? 'true' : null" [value]="l.qty" (input)="setQty(l, value($event))" />
                      <span class="unit">{{ unitName(l.item) }}</span>
                    </td>
                    <td class="is-numeric">
                      <button type="button" class="ws-btn ws-btn--ghost" (click)="remove(l)" [attr.aria-label]="t('purchases.remove') + ': ' + itemName(l.item)">{{ t('purchases.remove') }}</button>
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="4" class="empty">{{ t('purchases.noLines') }}</td></tr>
                }
              </tbody>
            </table>
          </div>

          <div class="ws-row">
            <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy() || !ready()">{{ busy() ? t('common.loading') : t('transfers.sendNow') }}</button>
            <a class="ws-btn ws-btn--ghost" routerLink="/app/transfers">{{ t('common.cancel') }}</a>
          </div>
        </form>
      }
    </div>
  `,
  styles: `
    .found { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); }
    .found li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-2) var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface); }
    .found .ws-help { margin-left: var(--space-2); }
    .small { width: 112px; text-align: right; }
    .batch { min-width: 220px; max-width: 100%; }
    .unit { margin-left: var(--space-2); color: var(--ink-muted); font-size: 14px; }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
  `,
})
export class TransferNewPage {
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly branches = inject(BranchStore);

  protected readonly whole = WHOLE;
  protected readonly noBatch = NO_BATCH;
  protected readonly destinations = signal<BranchName[]>([]);
  protected readonly loaded = signal(false);
  protected readonly toBranchId = signal('');
  protected readonly note = signal('');
  protected readonly q = signal('');
  protected readonly found = signal<Level[]>([]);
  protected readonly searching = signal(false);
  protected readonly lines = signal<Line[]>([]);
  protected readonly busy = signal(false);
  protected readonly notice = signal<string | null>(null);
  protected readonly errors = signal<ApiFieldError[]>([]);
  /** A branch to send to and at least one line: the rest the API says. */
  protected readonly ready = computed(() => Boolean(this.toBranchId()) && this.lines().length > 0 && Boolean(this.branches.current()));
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private nextKey = 1;

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected words = (daysLeft: number | null) => expiryWords(this.t, daysLeft);
  protected branchName = (b: BranchName) => this.branches.nameOf(b);
  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected itemName(r: Level): string {
    return this.i18n.lang() === 'ta' && r.nameTa ? r.nameTa : r.name;
  }
  protected unitName(r: Level): string {
    return this.i18n.lang() === 'ta' && r.unit.nameTa ? r.unit.nameTa : r.unit.name;
  }
  protected has(r: Level): boolean {
    return this.lines().some((l) => l.item.variantId === r.variantId);
  }

  constructor() {
    // The goods leave the branch being worked in: another branch has other stock and other branches to send to.
    whenBranchChanges((branch) => {
      this.lines.set([]);
      this.found.set([]);
      this.q.set('');
      this.toBranchId.set('');
      this.errors.set([]);
      void this.loadDestinations(branch?.id ?? null);
    });
  }

  private async loadDestinations(branchId: string | null): Promise<void> {
    this.loaded.set(false);
    try {
      const destinations = branchId ? await this.api.get<BranchName[]>(`/inventory/transfers/destinations?fromBranchId=${branchId}`) : [];
      this.destinations.set(destinations);
      // One other branch: there is nothing to choose.
      if (destinations.length === 1) this.toBranchId.set(destinations[0].id);
    } catch (error) {
      this.notice.set(this.messageFor(error));
    } finally {
      this.loaded.set(true);
    }
  }

  protected search(q: string): void {
    this.q.set(q);
    clearTimeout(this.searchTimer);
    if (!q.trim()) {
      this.found.set([]);
      return;
    }
    this.searching.set(true);
    this.searchTimer = setTimeout(() => void this.find(q.trim()), 250);
  }

  private async find(q: string): Promise<void> {
    const branchId = this.branches.current()?.id;
    if (!branchId) return;
    try {
      const params = new URLSearchParams({ branchId, q });
      const rows = await this.api.get<Level[]>(`/inventory/levels?${params.toString()}`);
      if (this.q().trim() === q) this.found.set(rows.slice(0, 8));
    } catch (error) {
      this.notice.set(this.messageFor(error));
    } finally {
      this.searching.set(false);
    }
  }

  /** Add an item to the transfer. An item with batches gets them, first-expiring first, and one kept by batch starts at the batch to send first. */
  protected async add(r: Level): Promise<void> {
    if (this.has(r)) return;
    const line: Line = { key: this.nextKey++, item: r, batches: null, part: WHOLE, qty: '' };
    this.lines.update((lines) => [...lines, line]);
    this.q.set('');
    this.found.set([]);
    if (!r.trackBatches && r.batches === 0) return;
    const branchId = this.branches.current()?.id;
    if (!branchId) return;
    try {
      const view = await this.api.get<BatchesView>(`/inventory/batches?variantId=${r.variantId}&branchId=${branchId}`);
      const withStock = view.batches.filter((b) => b.onHand > 0);
      const first = withStock.find((b) => b.state !== 'expired') ?? withStock[0];
      this.change(line.key, { batches: withStock, part: r.trackBatches && first ? first.batchId : WHOLE });
    } catch (error) {
      this.notice.set(this.messageFor(error));
    }
  }

  protected setPart(l: Line, part: string): void {
    this.change(l.key, { part });
    this.clear('lines.');
  }
  protected setQty(l: Line, qty: string): void {
    this.change(l.key, { qty });
    this.clear('lines.');
  }
  protected remove(l: Line): void {
    this.lines.update((lines) => lines.filter((x) => x.key !== l.key));
    this.errors.set([]);
    this.notice.set(null);
  }
  private change(key: number, patch: Partial<Line>): void {
    this.lines.update((lines) => lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  protected async send(event: Event): Promise<void> {
    event.preventDefault();
    const from = this.branches.current();
    if (!from || !this.ready()) return;
    this.busy.set(true);
    this.notice.set(null);
    this.errors.set([]);
    try {
      const sent = await this.api.post<TransferView>('/inventory/transfers', {
        fromBranchId: from.id,
        toBranchId: this.toBranchId(),
        note: this.note().trim() || undefined,
        // An empty or mistyped quantity goes as it is not a number, so that the API says so at the line.
        lines: this.lines().map((l) => ({ variantId: l.item.variantId, qty: l.qty.trim() === '' ? null : Number(l.qty), batchId: l.part === WHOLE ? undefined : l.part })),
      });
      await this.router.navigate(['/app/transfers', sent.id]);
    } catch (error) {
      if (error instanceof ApiError && error.errors.length) this.errors.set(error.errors);
      this.notice.set(this.messageFor(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected error(field: string): string | null {
    const found = this.errors().find((e) => e.field === field);
    return found ? this.said(found) : null;
  }
  protected lineError(index: number): string | null {
    const found = this.errors().find((e) => e.field.startsWith(`lines.${index}.`));
    return found ? this.said(found) : null;
  }
  protected lineInvalid(index: number, field: string): boolean {
    return this.errors().some((e) => e.field === `lines.${index}.${field}`);
  }
  /** What was marked is being put right: its mark goes, and with the last mark the line that pointed at them. */
  protected clear(prefix: string): void {
    if (this.errors().length === 0) return;
    this.errors.update((errors) => errors.filter((e) => !e.field.startsWith(prefix)));
    if (this.errors().length === 0) this.notice.set(null);
  }

  /** A refused field in the reader's language. */
  private said(e: ApiFieldError): string {
    switch (e.code) {
      case 'SAME_BRANCH':
      case 'DESTINATION_NEEDED':
        return this.t('transfers.error.destination');
      case 'NO_LINES':
        return this.t('transfers.error.noLines');
      case 'QTY_NEEDED':
        return this.t('transfers.error.qty');
      case 'QTY_WHOLE':
        return this.t('stock.error.whole');
      case 'QTY_DECIMALS':
        return this.t('transfers.error.decimals');
      case 'BATCH_REQUIRED':
        return this.t('stock.error.batchRequired');
      case 'BATCH_NOT_FOUND':
        return this.t('stock.error.batchNotFound');
      case 'DUPLICATE_LINE':
        return this.t('transfers.error.duplicate');
      case 'PRODUCT_NOT_FOUND':
        return this.t('transfers.error.product');
    }
    return this.t('transfers.error.field');
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
      if (error.code === 'BRANCH_CLOSED') return this.t('errors.branchClosed');
      if (error.code === 'BRANCH_NOT_ALLOWED') return this.t('errors.branchNotAllowed');
      if (error.code === 'NEGATIVE_STOCK') return this.t('stock.error.negative');
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('errors.forbidden');
      if (error.errors.length) return this.t('transfers.error.check');
    }
    return this.t('errors.generic');
  }
}
