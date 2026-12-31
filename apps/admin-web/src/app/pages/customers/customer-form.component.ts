import { ChangeDetectionStrategy, Component, OnInit, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Customer } from '@webshopify-one/contracts';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';

/** A customer's details: a new one, or those of one that is there. */
@Component({
  selector: 'ws-customer-form',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="ws-card ws-stack" (submit)="save($event)" data-testid="customer-form">
      <div role="alert">
        @if (error(); as e) { <div class="ws-banner ws-banner--error">{{ e.text }} @if (e.id) { <a [routerLink]="['/app/customers', e.id]">{{ e.name }}</a> }</div> }
      </div>
      <div class="ws-grid">
        @for (f of fields; track f.key) {
          <div class="ws-field">
            <label class="ws-label" [for]="'c-' + f.key">{{ t('customers.' + f.key) }}</label>
            <input class="ws-input" [id]="'c-' + f.key" [class.num]="f.figures" [attr.inputmode]="f.mode ?? null" [attr.lang]="f.key === 'nameTa' ? 'ta' : null" [maxLength]="f.most" autocomplete="off" [value]="form()[f.key]" (input)="set(f.key, value($event))" [attr.aria-invalid]="wrong()[f.key] ? 'true' : null" [attr.aria-describedby]="'c-' + f.key + '-help'" />
            <span [id]="'c-' + f.key + '-help'" [class]="wrong()[f.key] ? 'ws-error' : 'ws-help'">{{ wrong()[f.key] ?? (f.help ? t('customers.' + f.key + 'Help') : '') }}</span>
          </div>
        }
        @if (!customer()) {
          <div class="ws-field">
            <label class="ws-label" for="c-opening">{{ t('customers.opening') }}</label>
            <input id="c-opening" class="ws-input num" inputmode="decimal" maxlength="12" autocomplete="off" [value]="opening()" (input)="opening.set(value($event))" aria-describedby="c-opening-help" [attr.aria-invalid]="wrong()['openingBalance'] ? 'true' : null" />
            <span id="c-opening-help" [class]="wrong()['openingBalance'] ? 'ws-error' : 'ws-help'">{{ wrong()['openingBalance'] ?? t('customers.openingHelp') }}</span>
          </div>
        }
        <div class="ws-field">
          <label class="ws-label" for="c-language">{{ t('customers.language') }}</label>
          <select id="c-language" class="ws-select" (change)="language.set($any($event.target).value)"><option value="ta" [selected]="language() === 'ta'">தமிழ்</option><option value="en" [selected]="language() === 'en'">English</option></select>
        </div>
      </div>
      <label class="ws-row consent"><input type="checkbox" [checked]="consent()" (change)="consent.set($any($event.target).checked)" /> <span>{{ t('customers.consent') }}</span></label>
      <p class="ws-help">{{ t('customers.privacy') }}</p>
      <div class="ws-row">
        <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy()">{{ busy() ? t('common.loading') : t('customers.save') }}</button>
        <button type="button" class="ws-btn ws-btn--ghost" (click)="closed.emit()">{{ t('common.cancel') }}</button>
      </div>
    </form>
  `,
  styles: `.consent { min-height: 44px; cursor: pointer; } .consent input { width: 20px; height: 20px; accent-color: var(--brand-600); }`,
})
export class CustomerFormComponent implements OnInit {
  private readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  readonly customer = input<Customer | null>(null);
  readonly saved = output<Customer>();
  readonly closed = output<void>();
  protected readonly fields: ReadonlyArray<{ key: Key; most: number; help?: boolean; figures?: boolean; mode?: string }> = [
    { key: 'name', most: 160 }, { key: 'nameTa', most: 160 }, { key: 'phone', most: 20, figures: true, mode: 'tel' }, { key: 'address', most: 300 }, { key: 'limit', most: 12, help: true, figures: true, mode: 'decimal' }, { key: 'gstin', most: 15, figures: true },
  ];
  protected readonly form = signal<Record<Key, string>>({ name: '', nameTa: '', phone: '', address: '', limit: '', gstin: '' });
  protected readonly opening = signal('');
  protected readonly language = signal<'ta' | 'en'>('ta');
  protected readonly consent = signal(false);
  protected readonly busy = signal(false);
  protected readonly wrong = signal<Record<string, string>>({});
  protected readonly error = signal<{ text: string; id?: string; name?: string } | null>(null);
  /** The new customer's own id: a second click, or a second try after a lost answer, is the same customer. */
  private readonly id = crypto.randomUUID();

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected value = (event: Event) => (event.target as HTMLInputElement).value;
  protected set(key: Key, text: string): void {
    this.form.update((f) => ({ ...f, [key]: text }));
  }

  ngOnInit(): void {
    const c = this.customer();
    if (!c) return this.language.set(this.i18n.lang());
    this.form.set({ name: c.name, nameTa: c.nameTa ?? '', phone: c.phone ?? '', address: c.address ?? '', limit: c.limit === null ? '' : String(c.limit), gstin: c.gstin ?? '' });
    this.language.set(c.language);
    this.consent.set(c.marketingConsentAt !== null);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    this.wrong.set({});
    const c = this.customer();
    const body = { ...this.form(), language: this.language(), marketingConsent: this.consent() };
    try {
      this.saved.emit(c ? await this.api.patch<Customer>(`/customers/${c.id}`, body) : await this.api.post<Customer>('/customers', { ...body, id: this.id, openingBalance: this.opening() }));
    } catch (error) {
      const e = error instanceof ApiError ? error : null;
      if (e?.errors.length) this.wrong.set(Object.fromEntries(e.errors.map((x) => [x.field, this.t(`customers.error.${x.code ?? 'WORDS'}`)])));
      const other = e?.code === 'CUSTOMER_PHONE' ? (e.details['customer'] as { id: string; name: string } | undefined) : undefined;
      this.error.set({ text: this.t(e?.errors.length ? 'purchases.error.fix' : e?.code === 'CUSTOMER_PHONE' ? 'customers.error.taken' : e?.code === 'ACCOUNT_READ_ONLY' ? 'account.readOnlyAction' : e?.status === 0 ? 'errors.network' : e?.status === 403 ? 'errors.forbidden' : 'errors.generic'), ...other });
    } finally {
      this.busy.set(false);
    }
  }
}
type Key = 'name' | 'nameTa' | 'phone' | 'address' | 'limit' | 'gstin';
