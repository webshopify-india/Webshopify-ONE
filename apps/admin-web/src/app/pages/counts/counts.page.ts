import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { formatWhenInIndia } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchLineComponent } from '../../core/branch-line.component';
import { BranchStore, whenBranchChanges } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import type { Category, CountHeader, CountView } from './count.types';

/** Stock counts (WSO-040): the counts of the shop, newest first, and the way to start one. */
@Component({
  selector: 'ws-counts-page',
  imports: [RouterLink, BranchLineComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header>
        <h1 class="ws-page-title">{{ t('counts.title') }}</h1>
        <p class="ws-page-subtitle">{{ t('counts.subtitle') }}</p>
        <ws-branch-line />
      </header>

      @if (notice(); as n) {
        <div class="ws-banner ws-banner--error" role="status">{{ n }}</div>
      }

      @if (canStart()) {
        @if (openCount(); as o) {
          <div class="ws-banner ws-banner--info" role="status">
            {{ t('counts.openNow', { no: o.countNo }) }} <a [routerLink]="['/app/counts', o.id]">{{ t('counts.goOn') }}</a>
          </div>
        } @else if (!loading()) {
          <form class="ws-card ws-row start" (submit)="start($event)">
            <div class="ws-field name">
              <label class="ws-label" for="c-name">{{ t('counts.name') }}</label>
              <input id="c-name" class="ws-input" maxlength="80" [placeholder]="t('counts.namePlaceholder')" [value]="name()" (input)="name.set(value($event))" />
            </div>
            <div class="ws-field">
              <label class="ws-label" for="c-what">{{ t('counts.what') }}</label>
              <select id="c-what" class="ws-select" (change)="categoryId.set(value($event))">
                <option value="" [selected]="categoryId() === ''">{{ t('counts.everyItem') }}</option>
                @for (c of categories(); track c.id) { <option [value]="c.id" [selected]="categoryId() === c.id">{{ categoryName(c) }}</option> }
              </select>
            </div>
            <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy()">{{ busy() ? t('common.loading') : t('counts.start') }}</button>
          </form>
        }
      }

      <div class="ws-table-wrap">
        <table class="ws-table">
          <thead>
            <tr>
              <th scope="col">{{ t('counts.col.no') }}</th>
              <th scope="col">{{ t('counts.col.what') }}</th>
              <th scope="col">{{ t('stock.status') }}</th>
              <th scope="col" class="hide-sm">{{ t('counts.col.started') }}</th>
              <th scope="col" class="is-numeric">{{ t('counts.col.counted') }}</th>
              @if (reviews()) { <th scope="col" class="is-numeric">{{ t('counts.col.differences') }}</th> }
              <th scope="col"><span class="visually-hidden">{{ t('counts.view') }}</span></th>
            </tr>
          </thead>
          <tbody>
            @for (c of counts(); track c.id) {
              <tr>
                <td class="num"><strong>{{ c.countNo }}</strong></td>
                <td>
                  <strong>{{ c.name ?? (c.category ? categoryName(c.category) : t('counts.everyItem')) }}</strong>
                  @if (c.name) { <div class="ws-help">{{ c.category ? categoryName(c.category) : t('counts.everyItem') }}</div> }
                </td>
                <td>
                  <span class="ws-pill" [class.ws-pill--pending]="c.status === 'open'" [class.ws-pill--online]="c.status === 'posted'" [class.ws-pill--muted]="c.status === 'cancelled'">{{ t('counts.status.' + c.status) }}</span>
                </td>
                <td class="hide-sm">
                  <span class="num">{{ when(c.startedAt) }}</span>
                  @if (c.startedBy) { <div class="ws-help">{{ c.startedBy }}</div> }
                </td>
                <td class="is-numeric num">{{ c.counted }}</td>
                @if (reviews()) { <td class="is-numeric num">{{ c.differences ?? '—' }}</td> }
                <td class="is-numeric"><a class="ws-btn ws-btn--ghost" [routerLink]="['/app/counts', c.id]">{{ t('counts.view') }}</a></td>
              </tr>
            } @empty {
              <tr><td [attr.colspan]="reviews() ? 7 : 6" class="empty">{{ loading() ? t('common.loading') : t('counts.empty') }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    .start { align-items: flex-end; }
    .name { flex: 1 1 260px; }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
  `,
})
export class CountsPage implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly session = inject(SessionStore);
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);

  protected readonly counts = signal<CountHeader[]>([]);
  protected readonly categories = signal<Category[]>([]);
  private readonly branches = inject(BranchStore);
  /** The branch being worked in: its counts are listed, and a new count is of its stock. */
  protected readonly branchId = computed(() => this.branches.current()?.id ?? null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly notice = signal<string | null>(null);
  protected readonly name = signal('');
  protected readonly categoryId = signal('');
  protected readonly canStart = computed(() => ['owner', 'manager'].includes(this.session.selected()?.role ?? ''));
  /** The differences are for those who answer for the books: the API sends them to nobody else. */
  protected readonly reviews = computed(() => this.counts().some((c) => c.differences !== null));
  protected readonly openCount = computed(() => this.counts().find((c) => c.status === 'open') ?? null);

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected when = (iso: string) => formatWhenInIndia(iso);
  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected categoryName(c: Category): string {
    return this.i18n.lang() === 'ta' && c.nameTa ? c.nameTa : c.name;
  }

  constructor() {
    whenBranchChanges(() => void this.refresh());
  }

  async ngOnInit(): Promise<void> {
    try {
      this.categories.set(await this.api.get<Category[]>('/catalogue/categories'));
    } catch (error) {
      this.notice.set(this.messageFor(error));
    }
  }

  private async refresh(): Promise<void> {
    this.loading.set(true);
    try {
      this.counts.set(await this.api.get<CountHeader[]>(`/inventory/counts?branchId=${this.branchId() ?? ''}`));
    } catch (error) {
      this.notice.set(this.messageFor(error));
    } finally {
      this.loading.set(false);
    }
  }

  protected async start(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.branchId()) return;
    this.busy.set(true);
    this.notice.set(null);
    try {
      const count = await this.api.post<CountView>('/inventory/counts', { branchId: this.branchId(), name: this.name().trim() || undefined, categoryId: this.categoryId() || undefined });
      await this.router.navigate(['/app/counts', count.id]);
    } catch (error) {
      this.notice.set(this.messageFor(error));
    } finally {
      this.busy.set(false);
    }
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === 'BRANCH_CLOSED') return this.t('errors.branchClosed');
      if (error.code === 'BRANCH_NOT_ALLOWED') return this.t('errors.branchNotAllowed');
      if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
      if (error.code === 'COUNT_OPEN') return this.t('counts.error.open', { no: Number(error.details['countNo']) });
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('errors.forbidden');
    }
    return this.t('errors.generic');
  }
}
