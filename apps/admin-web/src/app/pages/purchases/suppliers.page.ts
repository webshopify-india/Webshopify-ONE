import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { formatInr } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchStore } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import { todayInIndia, type GstScheme, type LedgerEntry, type Supplier } from './purchase.types';

const MODES = ['cash', 'upi', 'bank', 'cheque', 'other'] as const;
const SCHEMES: GstScheme[] = ['unregistered', 'regular', 'composition'];

/**
 * Suppliers (WSO-038): who the shop buys from and what it owes each of them.
 * Owners and managers add suppliers and record payments; accountants read.
 * What is owed is the sum of the supplier's ledger, shown as a statement.
 * Its rows are never edited: the owner puts a wrong balance right with a
 * correction that is a row of its own and says why (ADR-015).
 */
@Component({
  selector: 'ws-suppliers-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header class="ws-row ws-row--between">
        <div>
          <h1 class="ws-page-title">{{ t('suppliers.title') }}</h1>
          <p class="ws-page-subtitle">{{ t('suppliers.subtitle') }}</p>
        </div>
        @if (canManage() && !adding()) {
          <button type="button" class="ws-btn ws-btn--primary" (click)="openAdd()">{{ t('suppliers.add') }}</button>
        }
      </header>

      @if (notice(); as n) {
        <div class="ws-banner" role="status" [class.ws-banner--error]="n.kind === 'error'" [class.ws-banner--success]="n.kind === 'success'">{{ n.text }}</div>
      }

      @if (adding()) {
        <form class="ws-card ws-stack" (submit)="save($event)">
          <div class="ws-grid">
            <div class="ws-field">
              <label class="ws-label" for="sup-name">{{ t('suppliers.name') }}</label>
              <input id="sup-name" class="ws-input" maxlength="160" required [value]="form().name" (input)="set('name', value($event))" [attr.aria-invalid]="fieldError('name') ? 'true' : null" />
              @if (fieldError('name'); as e) { <span class="ws-error">{{ e }}</span> }
            </div>
            <div class="ws-field">
              <label class="ws-label" for="sup-name-ta">{{ t('suppliers.nameTa') }}</label>
              <input id="sup-name-ta" class="ws-input" lang="ta" maxlength="160" [value]="form().nameTa" (input)="set('nameTa', value($event))" />
            </div>
            <div class="ws-field">
              <label class="ws-label" for="sup-phone">{{ t('suppliers.phone') }}</label>
              <input id="sup-phone" class="ws-input num" type="tel" maxlength="20" [value]="form().phone" (input)="set('phone', value($event))" [attr.aria-invalid]="fieldError('phone') ? 'true' : null" />
              @if (fieldError('phone'); as e) { <span class="ws-error">{{ e }}</span> }
            </div>
            <div class="ws-field">
              <label class="ws-label" for="sup-scheme">{{ t('suppliers.gstScheme') }}</label>
              <select id="sup-scheme" class="ws-select" (change)="set('gstScheme', value($event))">
                @for (s of schemes; track s) { <option [value]="s" [selected]="s === form().gstScheme">{{ t('setup.gst.' + s) }}</option> }
              </select>
            </div>
            @if (form().gstScheme !== 'unregistered') {
              <div class="ws-field">
                <label class="ws-label" for="sup-gstin">{{ t('setup.gstin') }}</label>
                <input id="sup-gstin" class="ws-input num ws-upper" maxlength="15" [value]="form().gstin" (input)="set('gstin', value($event).toUpperCase())" [attr.aria-invalid]="fieldError('gstin') ? 'true' : null" />
                @if (fieldError('gstin'); as e) { <span class="ws-error">{{ e }}</span> }
              </div>
            } @else {
              <div class="ws-field">
                <label class="ws-label" for="sup-state">{{ t('setup.stateCode') }}</label>
                <input id="sup-state" class="ws-input num" inputmode="numeric" maxlength="2" [value]="form().stateCode" (input)="set('stateCode', value($event).replace(notDigit, ''))" [attr.aria-invalid]="fieldError('stateCode') ? 'true' : null" />
                @if (fieldError('stateCode'); as e) { <span class="ws-error">{{ e }}</span> }
              </div>
            }
            <div class="ws-field">
              <label class="ws-label" for="sup-terms">{{ t('suppliers.terms') }}</label>
              <input id="sup-terms" class="ws-input num" inputmode="numeric" maxlength="3" [value]="form().paymentTermsDays" (input)="set('paymentTermsDays', value($event).replace(notDigit, ''))" />
            </div>
            <div class="ws-field">
              <label class="ws-label" for="sup-opening">{{ t('suppliers.opening') }}</label>
              <input id="sup-opening" class="ws-input num" inputmode="decimal" [value]="form().openingBalance" (input)="set('openingBalance', value($event))" aria-describedby="sup-opening-help" [attr.aria-invalid]="fieldError('openingBalance') ? 'true' : null" />
              <span id="sup-opening-help" class="ws-help">{{ fieldError('openingBalance') ?? t('suppliers.openingHelp') }}</span>
            </div>
          </div>
          <div class="ws-row">
            <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy() || !form().name.trim()">{{ busy() ? t('common.loading') : t('suppliers.save') }}</button>
            <button type="button" class="ws-btn ws-btn--ghost" (click)="adding.set(false)">{{ t('common.cancel') }}</button>
          </div>
        </form>
      }

      <div class="ws-field">
        <label class="ws-label" for="sup-search">{{ t('suppliers.search') }}</label>
        <input id="sup-search" class="ws-input" type="search" [value]="q()" (input)="search(value($event))" />
      </div>

      <div class="ws-table-wrap">
        <table class="ws-table">
          <thead>
            <tr>
              <th scope="col">{{ t('purchases.supplier') }}</th>
              <th scope="col" class="hide-sm">{{ t('suppliers.phone') }}</th>
              <th scope="col" class="hide-sm">{{ t('setup.gstin') }}</th>
              <th scope="col" class="is-numeric">{{ t('suppliers.dues') }}</th>
              <th scope="col"><span class="visually-hidden">{{ t('suppliers.statement') }}</span></th>
            </tr>
          </thead>
          <tbody>
            @for (s of suppliers(); track s.id) {
              <tr>
                <td class="who">
                  <strong>{{ primaryName(s) }}</strong>
                  @if (secondaryName(s); as other) { <div class="ws-help">{{ other }}</div> }
                  @if (s.status !== 'active') { <span class="ws-pill ws-pill--muted">{{ t('suppliers.inactive') }}</span> }
                </td>
                <td class="num hide-sm">{{ s.phone ?? '—' }}</td>
                <td class="num hide-sm">{{ s.gstin ?? t('setup.gst.unregistered') }}</td>
                <td class="is-numeric num">
                  @if (s.dues > 0) {
                    <strong class="dues">{{ inr(s.dues) }}</strong>
                  } @else if (s.dues < 0) {
                    <span class="ws-pill ws-pill--online">{{ t('suppliers.advance') }} {{ inr(-s.dues) }}</span>
                  } @else {
                    <span class="ws-help">{{ t('suppliers.settled') }}</span>
                  }
                </td>
                <td class="is-numeric actions">
                  @if (canManage()) {
                    <button type="button" class="ws-btn ws-btn--ghost" (click)="openPay(s)">{{ t('suppliers.pay') }}</button>
                  }
                  <button type="button" class="ws-btn ws-btn--ghost" (click)="toggleStatement(s)">{{ t('suppliers.statement') }}</button>
                </td>
              </tr>
              @if (paying() === s.id) {
                <tr class="detail">
                  <td colspan="5">
                    <form class="ws-row" (submit)="pay($event, s)">
                      <input class="ws-input num amount" inputmode="decimal" required [attr.aria-label]="t('payment.amount')" [placeholder]="t('payment.amount')" [value]="payAmount()" (input)="payAmount.set(value($event))" />
                      <input class="ws-input num" type="date" [attr.aria-label]="t('payment.date')" [max]="today" [value]="payDate()" (input)="payDate.set(value($event))" />
                      <select class="ws-select" [attr.aria-label]="t('payment.mode')" (change)="payMode.set(value($event))">
                        @for (m of modes; track m) { <option [value]="m" [selected]="m === payMode()">{{ t('payment.mode.' + m) }}</option> }
                      </select>
                      <input class="ws-input reference" maxlength="60" [attr.aria-label]="t('payment.reference')" [placeholder]="t('payment.reference')" [value]="payReference()" (input)="payReference.set(value($event))" />
                      <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy() || !payAmount()">{{ busy() ? t('common.loading') : t('payment.save') }}</button>
                      <button type="button" class="ws-btn ws-btn--ghost" (click)="paying.set(null)">{{ t('common.cancel') }}</button>
                    </form>
                  </td>
                </tr>
              }
              @if (statementFor() === s.id) {
                <tr class="detail">
                  <td colspan="5">
                    @if (entries().length === 0) {
                      <p class="ws-help">{{ t('ledger.empty') }}</p>
                    } @else {
                      <table class="ws-table statement">
                        <thead>
                          <tr><th scope="col">{{ t('ledger.date') }}</th><th scope="col">{{ t('ledger.entry') }}</th><th scope="col" class="is-numeric">{{ t('ledger.amount') }}</th><th scope="col" class="is-numeric">{{ t('ledger.balance') }}</th></tr>
                        </thead>
                        <tbody>
                          @for (e of entries(); track e.id) {
                            <tr>
                              <td class="num">{{ e.date }}</td>
                              <td>{{ t('ledger.type.' + e.type) }}@if (e.note) { <span class="ws-help"> · {{ e.note }}</span> }</td>
                              <td class="is-numeric num">{{ signed(e.amount) }}</td>
                              <td class="is-numeric num">{{ inr(e.balance) }}</td>
                            </tr>
                          }
                        </tbody>
                      </table>
                    }
                    @if (isOwner()) {
                      @if (adjusting()) {
                        <form class="ws-row adjust" (submit)="adjust($event, s)">
                          <select class="ws-select" [attr.aria-label]="t('ledger.adjust.direction')" (change)="adjustSign.set(value($event) === 'more' ? 1 : -1)">
                            <option value="less" [selected]="adjustSign() === -1">{{ t('ledger.adjust.less') }}</option>
                            <option value="more" [selected]="adjustSign() === 1">{{ t('ledger.adjust.more') }}</option>
                          </select>
                          <input class="ws-input num amount" inputmode="decimal" required [attr.aria-label]="t('payment.amount')" [placeholder]="t('payment.amount')" [value]="adjustAmount()" (input)="adjustAmount.set(value($event))" [attr.aria-invalid]="fieldError('amount') ? 'true' : null" />
                          <input class="ws-input reference" maxlength="300" required aria-describedby="adjust-help" [attr.aria-label]="t('ledger.adjust.note')" [placeholder]="t('ledger.adjust.note')" [value]="adjustNote()" (input)="adjustNote.set(value($event))" />
                          <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy() || !adjustAmount().trim() || adjustNote().trim().length < 3">{{ busy() ? t('common.loading') : t('ledger.adjust.save') }}</button>
                          <button type="button" class="ws-btn ws-btn--ghost" (click)="adjusting.set(false)">{{ t('common.cancel') }}</button>
                        </form>
                        <p class="ws-help" id="adjust-help">{{ fieldError('amount') ?? t('ledger.adjust.help') }}</p>
                      } @else {
                        <p class="adjust"><button type="button" class="ws-btn ws-btn--ghost" (click)="openAdjust()">{{ t('ledger.adjust') }}</button></p>
                      }
                    }
                  </td>
                </tr>
              }
            } @empty {
              <tr><td colspan="5" class="empty">{{ loading() ? t('common.loading') : q() ? t('suppliers.noMatch') : t('suppliers.empty') }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    .actions { white-space: nowrap; }
    @media (max-width: 760px) { .actions { white-space: normal; } }
    .dues { font-weight: 600; }
    .who { min-width: 200px; }
    .detail td { background: var(--surface-2); }
    .amount { width: 140px; }
    .reference { flex: 1 1 160px; }
    .statement { font-size: 13px; }
    .adjust { margin: var(--space-3) 0 0; }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
  `,
})
export class SuppliersPage implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly session = inject(SessionStore);
  private readonly api = inject(ApiService);
  private readonly branches = inject(BranchStore);

  protected readonly modes = MODES;
  protected readonly schemes = SCHEMES;
  protected readonly notDigit = /[^0-9]/g;
  protected readonly today = todayInIndia();
  protected readonly suppliers = signal<Supplier[]>([]);
  protected readonly q = signal('');
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly notice = signal<{ kind: 'error' | 'success'; text: string } | null>(null);
  protected readonly adding = signal(false);
  protected readonly form = signal(this.blank());
  protected readonly fieldErrors = signal<Record<string, string>>({});
  protected readonly paying = signal<string | null>(null);
  protected readonly payAmount = signal('');
  protected readonly payDate = signal(this.today);
  protected readonly payMode = signal<string>('cash');
  protected readonly payReference = signal('');
  protected readonly statementFor = signal<string | null>(null);
  protected readonly entries = signal<LedgerEntry[]>([]);
  protected readonly adjusting = signal(false);
  protected readonly adjustSign = signal<1 | -1>(-1);
  protected readonly adjustAmount = signal('');
  protected readonly adjustNote = signal('');
  protected readonly canManage = computed(() => ['owner', 'manager'].includes(this.session.selected()?.role ?? ''));
  /** A correction on a supplier's account is the owner's alone; the API enforces the same rule. */
  protected readonly isOwner = computed(() => this.session.selected()?.role === 'owner');
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (amount: number) => formatInr(amount);
  protected signed = (amount: number) => (amount > 0 ? `+${formatInr(amount)}` : formatInr(amount));
  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected primaryName(s: Supplier): string {
    return this.i18n.lang() === 'ta' && s.nameTa ? s.nameTa : s.name;
  }
  protected secondaryName(s: Supplier): string | null {
    if (!s.nameTa) return null;
    return this.i18n.lang() === 'ta' ? s.name : s.nameTa;
  }
  protected fieldError(field: string): string | null {
    return this.fieldErrors()[field] ?? null;
  }
  protected set(field: keyof ReturnType<SuppliersPage['blank']>, value: string): void {
    this.form.update((f) => ({ ...f, [field]: value }));
  }

  async ngOnInit(): Promise<void> {
    await this.refresh();
  }

  protected search(q: string): void {
    this.q.set(q);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.refresh(), 250);
  }

  protected openAdd(): void {
    this.form.set(this.blank());
    this.fieldErrors.set({});
    this.notice.set(null);
    this.adding.set(true);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const f = this.form();
    this.busy.set(true);
    this.notice.set(null);
    this.fieldErrors.set({});
    try {
      await this.api.post<Supplier>('/purchases/suppliers', {
        name: f.name,
        nameTa: f.nameTa || undefined,
        phone: f.phone || undefined,
        gstScheme: f.gstScheme,
        gstin: f.gstScheme === 'unregistered' ? undefined : f.gstin || undefined,
        stateCode: f.gstScheme === 'unregistered' ? f.stateCode || undefined : undefined,
        paymentTermsDays: f.paymentTermsDays ? Number(f.paymentTermsDays) : undefined,
        openingBalance: f.openingBalance ? Number(f.openingBalance) : undefined,
      });
      this.adding.set(false);
      this.notice.set({ kind: 'success', text: this.t('suppliers.saved') });
      await this.refresh();
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy.set(false);
    }
  }

  protected openPay(s: Supplier): void {
    this.payAmount.set(s.dues > 0 ? String(s.dues) : '');
    this.payDate.set(this.today);
    this.payMode.set('cash');
    this.payReference.set('');
    this.notice.set(null);
    this.paying.set(s.id);
  }

  protected async pay(event: Event, s: Supplier): Promise<void> {
    event.preventDefault();
    this.busy.set(true);
    this.notice.set(null);
    try {
      await this.api.post(`/purchases/suppliers/${s.id}/payments`, { amount: Number(this.payAmount()), paidOn: this.payDate(), mode: this.payMode(), reference: this.payReference() || undefined, branchId: this.branches.currentId() ?? undefined });
      this.paying.set(null);
      this.notice.set({ kind: 'success', text: this.t('payment.saved') });
      await this.refresh();
      if (this.statementFor() === s.id) await this.loadStatement(s.id);
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy.set(false);
    }
  }

  protected async toggleStatement(s: Supplier): Promise<void> {
    this.adjusting.set(false);
    if (this.statementFor() === s.id) {
      this.statementFor.set(null);
      return;
    }
    this.statementFor.set(s.id);
    await this.loadStatement(s.id);
  }

  protected openAdjust(): void {
    this.adjustSign.set(-1);
    this.adjustAmount.set('');
    this.adjustNote.set('');
    this.fieldErrors.set({});
    this.notice.set(null);
    this.adjusting.set(true);
  }

  protected async adjust(event: Event, s: Supplier): Promise<void> {
    event.preventDefault();
    this.busy.set(true);
    this.notice.set(null);
    this.fieldErrors.set({});
    try {
      await this.api.post(`/purchases/suppliers/${s.id}/adjustments`, { amount: this.adjustSign() * Math.abs(Number(this.adjustAmount())), note: this.adjustNote().trim() });
      this.adjusting.set(false);
      this.notice.set({ kind: 'success', text: this.t('ledger.adjust.saved') });
      await this.refresh();
      await this.loadStatement(s.id);
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy.set(false);
    }
  }

  private async loadStatement(id: string): Promise<void> {
    try {
      this.entries.set((await this.api.get<{ entries: LedgerEntry[] }>(`/purchases/suppliers/${id}/ledger`)).entries);
    } catch (error) {
      this.fail(error);
    }
  }

  private async refresh(): Promise<void> {
    this.loading.set(true);
    try {
      const q = this.q().trim();
      this.suppliers.set(await this.api.get<Supplier[]>(`/purchases/suppliers${q ? `?q=${encodeURIComponent(q)}` : ''}`));
    } catch (error) {
      this.fail(error);
    } finally {
      this.loading.set(false);
    }
  }

  private blank() {
    return { name: '', nameTa: '', phone: '', gstScheme: 'unregistered' as GstScheme, gstin: '', stateCode: '', paymentTermsDays: '', openingBalance: '' };
  }

  private fail(error: unknown): void {
    if (error instanceof ApiError && error.errors.length) {
      this.fieldErrors.set(Object.fromEntries(error.errors.map((e) => [e.field, e.message])));
      this.notice.set({ kind: 'error', text: this.t('purchases.error.fix') });
      return;
    }
    this.notice.set({ kind: 'error', text: this.messageFor(error) });
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
      if (error.code === 'SUPPLIER_EXISTS') return this.t('suppliers.error.exists');
      if (error.code === 'GSTIN_EXISTS') return this.t('suppliers.error.gstinExists');
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('errors.forbidden');
    }
    return this.t('errors.generic');
  }
}
