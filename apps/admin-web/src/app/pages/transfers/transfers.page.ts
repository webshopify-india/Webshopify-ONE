import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatInr, formatWhenInIndia } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchLineComponent } from '../../core/branch-line.component';
import { BranchStore, whenBranchChanges } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import type { BranchName, TransferSummary } from './transfer.types';

/** Transfers (WSO-041, ADR-020): what the working branch has sent to another branch and what is coming to it, newest first. */
@Component({
  selector: 'ws-transfers-page',
  imports: [RouterLink, BranchLineComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header class="ws-row ws-row--between">
        <div class="head">
          <h1 class="ws-page-title">{{ t('transfers.title') }}</h1>
          <p class="ws-page-subtitle">{{ t('transfers.subtitle') }}</p>
          <ws-branch-line />
        </div>
        @if (canSend()) {
          <a class="ws-btn ws-btn--primary" routerLink="/app/transfers/new">{{ t('transfers.send') }}</a>
        }
      </header>

      @if (error(); as e) {
        <div class="ws-banner ws-banner--error" role="status">{{ e }}</div>
      }
      @if (!loading() && destinations().length === 0) {
        <p class="ws-banner ws-banner--info" data-testid="one-branch">{{ t('transfers.oneBranch') }}</p>
      }

      <div class="ws-table-wrap">
        <table class="ws-table">
          <thead>
            <tr>
              <th scope="col">{{ t('transfers.col.number') }}</th>
              <th scope="col">{{ t('transfers.col.branch') }}</th>
              <th scope="col" class="hide-sm">{{ t('transfers.col.sent') }}</th>
              <th scope="col" class="is-numeric hide-md">{{ t('transfers.col.items') }}</th>
              @if (seesCost()) {
                <th scope="col" class="is-numeric hide-md">{{ t('transfers.col.value') }}</th>
              }
              <th scope="col">{{ t('transfers.col.status') }}</th>
            </tr>
          </thead>
          <tbody>
            @for (r of transfers(); track r.id) {
              <tr>
                <td><a class="num" [routerLink]="['/app/transfers', r.id]">{{ r.docNo }}</a></td>
                <td>{{ r.direction === 'in' ? t('transfers.fromBranch', { name: branchName(r.from) }) : t('transfers.toBranch', { name: branchName(r.to) }) }}</td>
                <td class="hide-sm">
                  <span class="num">{{ when(r.sentAt) }}</span>
                  @if (r.sentBy) {
                    <div class="ws-help">{{ r.sentBy }}</div>
                  }
                </td>
                <td class="is-numeric num hide-md">{{ r.lines }}</td>
                @if (seesCost()) {
                  <td class="is-numeric num hide-md">{{ inr(r.value) }}</td>
                }
                <td>
                  <span class="ws-pill" [class.ws-pill--pending]="r.status === 'in_transit'" [class.ws-pill--online]="r.status === 'received'" [class.ws-pill--muted]="r.status === 'cancelled'">{{ t('transfers.status.' + r.status) }}</span>
                </td>
              </tr>
            } @empty {
              <tr><td colspan="6" class="empty">{{ loading() ? t('common.loading') : t('transfers.empty') }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    .head { flex: 1 1 320px; min-width: 0; }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
  `,
})
export class TransfersPage {
  protected readonly i18n = inject(I18nService);
  private readonly session = inject(SessionStore);
  private readonly branches = inject(BranchStore);
  private readonly api = inject(ApiService);

  protected readonly transfers = signal<TransferSummary[]>([]);
  /** The shop's other open branches: where the working branch can send goods. */
  protected readonly destinations = signal<BranchName[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  /** Sending changes stock: owners and managers, when there is another branch to send to. The API enforces the same. */
  protected readonly seesCost = this.session.seesCost;
  protected readonly canSend = computed(() => ['owner', 'manager'].includes(this.session.selected()?.role ?? '') && this.destinations().length > 0);

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected when = (iso: string) => formatWhenInIndia(iso);
  protected inr = (amount: number) => formatInr(amount);
  protected branchName = (b: BranchName) => this.branches.nameOf(b);

  constructor() {
    // A transfer is listed at both its ends: the working branch sees what it sent and what is coming to it.
    whenBranchChanges((branch) => void this.load(branch?.id ?? null));
  }

  private async load(branchId: string | null): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const [transfers, destinations] = await Promise.all([
        this.api.get<TransferSummary[]>(`/inventory/transfers${branchId ? `?branchId=${branchId}` : ''}`),
        branchId ? this.api.get<BranchName[]>(`/inventory/transfers/destinations?fromBranchId=${branchId}`) : Promise.resolve([]),
      ]);
      this.transfers.set(transfers);
      this.destinations.set(destinations);
    } catch (error) {
      this.error.set(error instanceof ApiError && error.status === 0 ? this.t('errors.network') : error instanceof ApiError && error.code === 'BRANCH_NOT_ALLOWED' ? this.t('errors.branchNotAllowed') : this.t('errors.generic'));
    } finally {
      this.loading.set(false);
    }
  }
}
