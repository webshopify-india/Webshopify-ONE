import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { formatWhenInIndia } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';

interface Branch {
  id: string;
  name: string;
  nameTa: string | null;
}
interface Level {
  variantId: string;
  productId: string;
  name: string;
  nameTa: string | null;
  sku: string;
  unit: { code: string; name: string; nameTa: string | null; decimals: number };
  onHand: number;
  onHandText: string;
  reorderLevel: number | null;
  low: boolean;
  negative: boolean;
}
interface Movement {
  id: string;
  reason: string;
  qtyDelta: number;
  qtyText: string;
  note: string | null;
  by: string | null;
  createdAt: string;
}
type Reason = 'opening' | 'adjustment' | 'wastage' | 'count';
const REASONS: Reason[] = ['opening', 'adjustment', 'wastage', 'count'];

@Component({
  selector: 'ws-stock-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header class="ws-row" style="justify-content: space-between">
        <div>
          <h1 class="ws-page-title">{{ t('stock.title') }}</h1>
          <p class="ws-page-subtitle">{{ t('stock.subtitle') }}</p>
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
        <div class="ws-banner" [class.ws-banner--error]="n.kind === 'error'" [class.ws-banner--success]="n.kind === 'success'" [class.ws-banner--warn]="n.kind === 'warn'">{{ n.text }}</div>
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
              <th scope="col" class="hide-sm">{{ t('products.sku') }}</th>
              <th scope="col" class="is-numeric">{{ t('stock.onHand') }}</th>
              <th scope="col">{{ t('products.unit') }}</th>
              <th scope="col" class="is-numeric hide-sm">{{ t('stock.reorder') }}</th>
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
                <td class="num hide-sm">{{ r.sku }}</td>
                <td class="is-numeric num"><span class="on-hand" [class.on-hand--negative]="r.negative">{{ r.onHandText }}</span></td>
                <td>{{ unitName(r) }}</td>
                <td class="is-numeric num hide-sm">{{ r.reorderLevel === null ? '—' : r.reorderLevel }}</td>
                <td>
                  @if (r.negative) {
                    <span class="ws-pill ws-pill--pending">{{ t('stock.negative') }}</span>
                  } @else if (r.low) {
                    <span class="ws-pill ws-pill--pending">{{ t('stock.low') }}</span>
                  } @else {
                    <span class="ws-pill ws-pill--online">{{ t('stock.ok') }}</span>
                  }
                </td>
                <td class="is-numeric actions">
                  @if (canAdjust()) {
                    <button type="button" class="ws-btn ws-btn--ghost" (click)="openAdjust(r)">{{ t('stock.adjust') }}</button>
                  }
                  <button type="button" class="ws-btn ws-btn--ghost" (click)="toggleHistory(r)">{{ t('stock.history') }}</button>
                </td>
              </tr>
              @if (adjusting() === r.variantId) {
                <tr class="detail">
                  <td colspan="7">
                    <form class="ws-row" (submit)="record($event, r)">
                      <select class="ws-select" [attr.aria-label]="t('stock.reason')" (change)="reason.set(asReason(value($event)))">
                        @for (x of reasons; track x) { <option [value]="x" [selected]="x === reason()">{{ t('stock.reason.' + x) }}</option> }
                      </select>
                      <input class="ws-input num qty" inputmode="decimal" [attr.aria-label]="t('stock.quantity')" [placeholder]="t('stock.quantity')" [value]="quantity()" (input)="quantity.set(value($event))" required />
                      <input class="ws-input note" [attr.aria-label]="t('stock.note')" [placeholder]="t('stock.note')" [value]="note()" (input)="note.set(value($event))" maxlength="300" />
                      <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy() || !quantity()">{{ busy() ? t('common.loading') : t('stock.save') }}</button>
                      <button type="button" class="ws-btn ws-btn--ghost" (click)="adjusting.set(null)">{{ t('common.cancel') }}</button>
                    </form>
                  </td>
                </tr>
              }
              @if (historyFor() === r.variantId) {
                <tr class="detail">
                  <td colspan="7">
                    @if (history().length === 0) {
                      <p class="ws-help">{{ t('stock.noMovements') }}</p>
                    } @else {
                      <table class="ws-table history">
                        <thead><tr><th scope="col">{{ t('stock.when') }}</th><th scope="col">{{ t('stock.reason') }}</th><th scope="col" class="is-numeric">{{ t('stock.change') }}</th><th scope="col">{{ t('stock.note') }}</th><th scope="col">{{ t('stock.by') }}</th></tr></thead>
                        <tbody>
                          @for (m of history(); track m.id) {
                            <tr><td class="num">{{ when(m.createdAt) }}</td><td>{{ reasonLabel(m) }}</td><td class="is-numeric num">{{ m.qtyText }}</td><td>{{ m.note ?? '' }}</td><td>{{ m.by ?? '' }}</td></tr>
                          }
                        </tbody>
                      </table>
                    }
                  </td>
                </tr>
              }
            } @empty {
              <tr><td colspan="7" class="empty">{{ loading() ? t('common.loading') : q() ? t('products.noMatch') : t('stock.empty') }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    .actions { white-space: nowrap; }
    @media (max-width: 760px) { .actions { white-space: normal; } }
    .on-hand { font-weight: 600; }
    .on-hand--negative { color: var(--red-600); }
    .detail td { background: var(--surface-2); }
    .qty { width: 120px; }
    .note { flex: 1 1 200px; }
    .history { font-size: 13px; }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
  `,
})
export class StockPage implements OnInit {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(SessionStore);
  private readonly api = inject(ApiService);

  protected readonly reasons = REASONS;
  protected readonly modes = ['warn', 'block', 'allow'];
  protected readonly levels = signal<Level[]>([]);
  protected readonly branch = signal<Branch | null>(null);
  protected readonly q = signal('');
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly notice = signal<{ kind: 'error' | 'success' | 'warn'; text: string } | null>(null);
  protected readonly mode = signal('warn');
  protected readonly adjusting = signal<string | null>(null);
  protected readonly historyFor = signal<string | null>(null);
  protected readonly history = signal<Movement[]>([]);
  protected readonly reason = signal<Reason>('opening');
  protected readonly quantity = signal('');
  protected readonly note = signal('');
  protected readonly isOwner = computed(() => this.session.selected()?.role === 'owner');
  protected readonly canAdjust = computed(() => ['owner', 'manager'].includes(this.session.selected()?.role ?? ''));
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected when = (iso: string) => formatWhenInIndia(iso);
  /** A purchase that takes stock out is the cancellation of a bill entered by mistake. */
  protected reasonLabel(m: Movement): string {
    return this.t(m.reason === 'purchase' && m.qtyDelta < 0 ? 'stock.reason.purchase_cancelled' : `stock.reason.${m.reason}`);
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

  async ngOnInit(): Promise<void> {
    try {
      const [current, settings] = await Promise.all([this.api.get<{ branches: Branch[] }>('/organisations/current'), this.api.get<Record<string, unknown>>('/settings')]);
      this.branch.set(current.branches[0] ?? null);
      this.mode.set(String(settings['inventory.negative_stock'] ?? 'warn'));
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    }
    await this.refresh();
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

  protected openAdjust(r: Level): void {
    this.reason.set(r.onHand === 0 ? 'opening' : 'adjustment');
    this.quantity.set('');
    this.note.set('');
    this.adjusting.set(r.variantId);
  }

  protected async record(event: Event, r: Level): Promise<void> {
    event.preventDefault();
    if (!this.branch()) return;
    this.busy.set(true);
    this.notice.set(null);
    try {
      const result = await this.api.post<{ warned: boolean; negative: boolean }>('/inventory/adjustments', {
        branchId: (this.branch() as Branch).id,
        variantId: r.variantId,
        reason: this.reason(),
        quantity: Number(this.quantity()),
        note: this.note() || undefined,
      });
      this.adjusting.set(null);
      this.notice.set(result.warned ? { kind: 'warn', text: `${this.t('stock.saved')} ${this.t('stock.negative')}.` } : { kind: 'success', text: this.t('stock.saved') });
      await this.refresh();
      if (this.historyFor() === r.variantId) await this.loadHistory(r.variantId);
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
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
      if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
      if (error.code === 'NEGATIVE_STOCK') return this.t('stock.error.negative');
      if (error.code === 'ADJUSTMENT_DECIMALS') return Number(error.details['decimals']) === 0 ? this.t('stock.error.whole') : this.t('stock.error.decimals', { decimals: Number(error.details['decimals']) });
      if (error.code === 'ADJUSTMENT_ZERO') return this.t('stock.error.zero');
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('errors.forbidden');
      if (error.errors.length) return error.errors.map((e) => `${e.field}: ${e.message}`).join(' · ');
    }
    return this.t('errors.generic');
  }
}
