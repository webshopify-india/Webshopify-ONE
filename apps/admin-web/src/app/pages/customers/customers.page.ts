import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { Customer, CustomerList } from '@webshopify-one/contracts';
import { formatInr } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import { CustomerFormComponent } from './customer-form.component';

/** Who buys here, and who owes how much (WSO-058, ADR-035). */
@Component({
  selector: 'ws-customers-page',
  imports: [RouterLink, CustomerFormComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header class="ws-row ws-row--between">
        <div>
          <h1 class="ws-page-title">{{ t('customers.title') }}</h1>
          <p class="ws-page-subtitle">{{ t('customers.subtitle') }}</p>
        </div>
        @if (canManage() && !adding()) { <button type="button" class="ws-btn ws-btn--primary" (click)="adding.set(true)">{{ t('customers.add') }}</button> }
      </header>
      @if (adding()) { <ws-customer-form (saved)="open($event)" (closed)="adding.set(false)" /> }
      @if (error(); as e) { <div class="ws-banner ws-banner--error" role="alert">{{ e }}</div> }

      @if (owing(); as o) {
        <section class="ws-card stat" data-testid="owing">
          <span class="stat__label">{{ t('customers.owing') }}</span>
          <span class="stat__value num">{{ inr(o.amount) }}</span>
          <span class="stat__note">{{ t(o.customers === 1 ? 'customers.countOne' : 'customers.count', { count: o.customers }) }}</span>
        </section>
      }

      <div class="ws-row controls">
        <div class="ws-field find"><label class="ws-label" for="c-find">{{ t('customers.find') }}</label><input id="c-find" class="ws-input" type="search" autocomplete="off" [value]="q()" (input)="search(value($event))" /></div>
        <label class="ws-row only"><input type="checkbox" [checked]="onlyOwing()" (change)="onlyOwing.set($any($event.target).checked); load()" /> <span>{{ t('customers.onlyOwing') }}</span></label>
      </div>

      <div class="ws-table-wrap">
        <table class="ws-table">
          <thead><tr><th scope="col">{{ t('customers.name') }}</th><th scope="col" class="hide-sm">{{ t('customers.phone') }}</th><th scope="col" class="hide-sm">{{ t('customers.lastPaid') }}</th><th scope="col" class="is-numeric">{{ t('customers.owes') }}</th></tr></thead>
          <tbody>
            @for (c of customers(); track c.id) {
              <tr data-testid="customer">
                <td class="name"><a [routerLink]="['/app/customers', c.id]"><strong>{{ lang() === 'ta' && c.nameTa ? c.nameTa : c.name }}</strong></a>@if (c.nameTa) { <div class="ws-help">{{ lang() === 'ta' ? c.name : c.nameTa }}</div> }</td>
                <td class="num hide-sm">{{ c.phone ?? '—' }}</td>
                <td class="num hide-sm">{{ c.lastPaidOn ? day(c.lastPaidOn) : '—' }}</td>
                <td class="is-numeric num">
                  @if (c.balance > 0) { <strong>{{ inr(c.balance) }}</strong>@if (c.limit !== null && c.balance > c.limit) { <div><span class="ws-pill ws-pill--danger">{{ t('customers.over') }}</span></div> } }
                  @else if (c.balance < 0) { <span class="ws-pill ws-pill--online">{{ t('customers.advance', { amount: inr(-c.balance) }) }}</span> }
                  @else { <span class="ws-help">{{ t('customers.nothing') }}</span> }
                </td>
              </tr>
            } @empty { <tr><td colspan="4" class="empty">{{ loading() ? t('common.loading') : t(q() || onlyOwing() ? 'customers.noMatch' : 'customers.empty') }}</td></tr> }
          </tbody>
        </table>
      </div>
      @if (next() !== null) { <button type="button" class="ws-btn ws-btn--secondary more" [disabled]="loading()" (click)="load(next()!)">{{ t('bills.more') }}</button> }
    </div>
  `,
  styles: `
    .stat { display: flex; flex-direction: column; gap: var(--space-1); max-width: 360px; }
    .stat__label { font-size: 13px; line-height: 18px; font-weight: 500; color: var(--ink-muted); }
    .stat__value { font-size: 32px; line-height: 40px; font-weight: 600; overflow-wrap: anywhere; }
    .stat__note { font-size: 13px; line-height: 18px; color: var(--ink-subtle); }
    .controls { align-items: flex-end; }
    .find { flex: 1 1 260px; max-width: 420px; }
    .only { min-height: 44px; cursor: pointer; }
    .only input { width: 20px; height: 20px; accent-color: var(--brand-600); }
    .name { overflow-wrap: anywhere; }
    .name a { display: inline-block; padding-block: var(--space-2); }
    .more { align-self: center; }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
  `,
})
export class CustomersPage implements OnInit {
  private readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly session = inject(SessionStore);
  protected readonly lang = this.i18n.lang;
  protected readonly canManage = computed(() => ['owner', 'manager'].includes(this.session.selected()?.role ?? ''));
  protected readonly customers = signal<Customer[]>([]);
  protected readonly owing = signal<CustomerList['owing'] | null>(null);
  protected readonly next = signal<number | null>(null);
  protected readonly q = signal('');
  protected readonly onlyOwing = signal(false);
  protected readonly adding = signal(false);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  private asking = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (amount: number) => formatInr(amount);
  protected day = (iso: string) => iso.split('-').reverse().join('-');
  protected value = (event: Event) => (event.target as HTMLInputElement).value;

  ngOnInit(): void {
    void this.load();
  }

  protected search(text: string): void {
    this.q.set(text);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.load(), 200);
  }

  protected open(c: Customer): void {
    void this.router.navigate(['/app/customers', c.id]);
  }

  protected async load(from = 0): Promise<void> {
    const mine = ++this.asking;
    this.loading.set(true);
    this.error.set(null);
    try {
      const list = await this.api.get<CustomerList>(`/customers?${new URLSearchParams({ q: this.q().trim(), owing: this.onlyOwing() ? '1' : '', from: String(from) })}`);
      if (mine !== this.asking) return;
      this.customers.update((all) => (from ? [...all, ...list.customers] : list.customers));
      this.next.set(list.next);
      this.owing.set(list.owing);
    } catch (error) {
      if (mine !== this.asking) return;
      const status = error instanceof ApiError ? error.status : -1;
      this.error.set(this.t(status === 403 ? 'errors.forbidden' : status === 0 ? 'errors.network' : 'errors.generic'));
    } finally {
      if (mine === this.asking) this.loading.set(false);
    }
  }
}
