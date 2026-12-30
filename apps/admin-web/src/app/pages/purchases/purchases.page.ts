import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatInr } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchLineComponent } from '../../core/branch-line.component';
import { whenBranchChanges } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import type { BillSummary } from './purchase.types';

/** Purchases (WSO-038): the supplier bills that were entered, newest first, and the way to a new one. */
@Component({
  selector: 'ws-purchases-page',
  imports: [RouterLink, BranchLineComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header class="ws-row ws-row--between">
        <div>
          <h1 class="ws-page-title">{{ t('purchases.title') }}</h1>
          <p class="ws-page-subtitle">{{ t('purchases.subtitle') }}</p>
          <ws-branch-line />
        </div>
        @if (canCreate()) {
          <a class="ws-btn ws-btn--primary" routerLink="/app/purchases/new">{{ t('purchases.new') }}</a>
        }
      </header>

      @if (error(); as e) {
        <div class="ws-banner ws-banner--error" role="status">{{ e }}</div>
      }

      <div class="ws-table-wrap">
        <table class="ws-table">
          <thead>
            <tr>
              <th scope="col">{{ t('purchases.date') }}</th>
              <th scope="col">{{ t('purchases.supplier') }}</th>
              <th scope="col">{{ t('purchases.invoiceNo') }}</th>
              <th scope="col" class="is-numeric hide-sm">{{ t('purchases.items') }}</th>
              <th scope="col" class="is-numeric">{{ t('purchases.total') }}</th>
              <th scope="col"><span class="visually-hidden">{{ t('purchases.open') }}</span></th>
            </tr>
          </thead>
          <tbody>
            @for (b of bills(); track b.id) {
              <tr>
                <td class="num">{{ b.billDate }}</td>
                <td><strong>{{ supplierName(b) }}</strong></td>
                <td class="num">
                  {{ b.supplierInvoiceNo }}
                  @if (b.cancelledAt) { <div><span class="ws-pill ws-pill--muted">{{ t('purchases.cancelled') }}</span></div> }
                </td>
                <td class="is-numeric num hide-sm">{{ b.lineCount }}</td>
                <td class="is-numeric num">
                  <span [class.struck]="b.cancelledAt">{{ inr(b.grandTotal) }}</span>
                  @if (b.returnedTotal > 0) { <div class="ws-help">{{ t('purchases.returned') }} {{ inr(b.returnedTotal) }}</div> }
                </td>
                <td class="is-numeric"><a class="ws-btn ws-btn--ghost" [routerLink]="['/app/purchases', b.id]">{{ t('purchases.open') }}</a></td>
              </tr>
            } @empty {
              <tr><td colspan="6" class="empty">{{ loading() ? t('common.loading') : t('purchases.empty') }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
    .struck { text-decoration: line-through; color: var(--ink-subtle); }
  `,
})
export class PurchasesPage {
  protected readonly i18n = inject(I18nService);
  private readonly session = inject(SessionStore);
  private readonly api = inject(ApiService);

  protected readonly bills = signal<BillSummary[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly canCreate = computed(() => ['owner', 'manager'].includes(this.session.selected()?.role ?? ''));

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (amount: number) => formatInr(amount);
  protected supplierName(b: BillSummary): string {
    return this.i18n.lang() === 'ta' && b.supplierNameTa ? b.supplierNameTa : b.supplierName;
  }

  constructor() {
    // A purchase bill belongs to the branch that received its goods: the list is the working branch's.
    whenBranchChanges((branch) => void this.load(branch?.id ?? null));
  }

  private async load(branchId: string | null): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.bills.set(await this.api.get<BillSummary[]>(`/purchases/bills${branchId ? `?branchId=${branchId}` : ''}`));
    } catch (error) {
      this.error.set(error instanceof ApiError && error.status === 403 ? this.t('errors.forbidden') : error instanceof ApiError && error.status === 0 ? this.t('errors.network') : this.t('errors.generic'));
    } finally {
      this.loading.set(false);
    }
  }
}
