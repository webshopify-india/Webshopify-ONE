import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatInr } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import type { ProductView, TaxClassView, Unit } from './catalogue.types';

/** The add/edit form, in the import file's column names so the API validates both the same way. */
interface ProductForm {
  name: string;
  name_ta: string;
  unit: string;
  tax_class: string;
  hsn: string;
  category: string;
  mrp: string;
  selling_price: string;
  cost_price: string;
  barcode: string;
  sku: string;
  is_loose: string;
  track_batches: string;
}

@Component({
  selector: 'ws-products-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header class="ws-row ws-row--between">
        <div>
          <h1 class="ws-page-title">{{ t('products.title') }}</h1>
          <p class="ws-page-subtitle">{{ t('products.subtitle') }}</p>
        </div>
        @if (manages()) {
          <div class="ws-row">
            <a class="ws-btn ws-btn--secondary" routerLink="/app/products/import">{{ t('products.import') }}</a>
            <button type="button" class="ws-btn ws-btn--primary" (click)="startNew()" [disabled]="editing() === 'new'">{{ t('products.add') }}</button>
          </div>
        }
      </header>

      @if (notice(); as n) {
        <div class="ws-banner" [class.ws-banner--error]="n.kind === 'error'" [class.ws-banner--success]="n.kind === 'success'">{{ n.text }}</div>
      }

      @if (editing()) {
        <form class="ws-card ws-stack" (submit)="save($event)">
          <div class="ws-grid">
            <div class="ws-field">
              <label class="ws-label" for="p-name">{{ t('products.name') }}</label>
              <input id="p-name" class="ws-input" [value]="form().name" (input)="set('name', value($event))" maxlength="120" required />
              @if (fieldError('name'); as e) { <span class="ws-error">{{ e }}</span> }
            </div>
            <div class="ws-field">
              <label class="ws-label" for="p-name-ta">{{ t('products.nameTa') }}</label>
              <input id="p-name-ta" class="ws-input" lang="ta" [value]="form().name_ta" (input)="set('name_ta', value($event))" maxlength="120" />
            </div>
            <div class="ws-field">
              <label class="ws-label" for="p-unit">{{ t('products.unit') }}</label>
              <select id="p-unit" class="ws-select" (change)="set('unit', value($event))">
                @for (u of units(); track u.id) { <option [value]="u.code" [selected]="u.code === form().unit">{{ unitName(u) }} ({{ u.code }})</option> }
              </select>
            </div>
            <div class="ws-field">
              <label class="ws-label" for="p-tax">{{ t('products.taxClass') }}</label>
              <select id="p-tax" class="ws-select" (change)="set('tax_class', value($event))">
                @for (c of taxClasses(); track c.id) { <option [value]="c.code" [selected]="c.code === form().tax_class">{{ taxName(c) }}</option> }
              </select>
            </div>
            <div class="ws-field">
              <label class="ws-label" for="p-hsn">{{ t('products.hsn') }}</label>
              <input id="p-hsn" class="ws-input num" inputmode="numeric" maxlength="8" [value]="form().hsn" (input)="set('hsn', value($event).replace(/[^0-9]/g, ''))" />
              @if (fieldError('hsn'); as e) { <span class="ws-error">{{ e }}</span> }
            </div>
            <div class="ws-field">
              <label class="ws-label" for="p-category">{{ t('products.category') }}</label>
              <input id="p-category" class="ws-input" [value]="form().category" (input)="set('category', value($event))" maxlength="80" />
            </div>
            <div class="ws-field">
              <label class="ws-label" for="p-mrp">{{ t('products.mrp') }}</label>
              <input id="p-mrp" class="ws-input num" inputmode="decimal" [value]="form().mrp" (input)="set('mrp', value($event))" />
              @if (fieldError('mrp'); as e) { <span class="ws-error">{{ e }}</span> }
            </div>
            <div class="ws-field">
              <label class="ws-label" for="p-price">{{ t('products.price') }}</label>
              <input id="p-price" class="ws-input num" inputmode="decimal" [value]="form().selling_price" (input)="set('selling_price', value($event))" required />
              @if (fieldError('selling_price'); as e) { <span class="ws-error">{{ e }}</span> }
            </div>
            <div class="ws-field">
              <label class="ws-label" for="p-cost">{{ t('products.cost') }}</label>
              <input id="p-cost" class="ws-input num" inputmode="decimal" [value]="form().cost_price" (input)="set('cost_price', value($event))" />
              @if (fieldError('cost_price'); as e) { <span class="ws-error">{{ e }}</span> }
            </div>
            <div class="ws-field">
              <label class="ws-label" for="p-barcode">{{ t('products.barcode') }}</label>
              <input id="p-barcode" class="ws-input num" [value]="form().barcode" (input)="set('barcode', value($event))" maxlength="32" />
              @if (fieldError('barcode'); as e) { <span class="ws-error">{{ e }}</span> }
            </div>
            <div class="ws-field">
              <label class="ws-label" for="p-sku">{{ t('products.sku') }}</label>
              <input id="p-sku" class="ws-input num" [value]="form().sku" (input)="set('sku', value($event))" maxlength="40" />
              @if (fieldError('sku'); as e) { <span class="ws-error">{{ e }}</span> }
            </div>
          </div>
          <label class="loose"><input type="checkbox" [checked]="form().is_loose === 'yes'" (change)="set('is_loose', form().is_loose === 'yes' ? 'no' : 'yes')" /> {{ t('products.loose') }}</label>
          <div>
            <label class="loose"><input type="checkbox" [checked]="form().track_batches === 'yes'" (change)="set('track_batches', form().track_batches === 'yes' ? 'no' : 'yes')" /> {{ t('products.trackBatches') }}</label>
            <p class="ws-help">{{ t('products.trackBatchesHelp') }}</p>
          </div>
          <div class="ws-row">
            <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy() || !form().name || !form().selling_price">{{ busy() ? t('common.loading') : t('products.save') }}</button>
            <button type="button" class="ws-btn ws-btn--ghost" (click)="editing.set(null)">{{ t('common.cancel') }}</button>
          </div>
        </form>
      }

      <div class="ws-field">
        <label class="ws-label" for="p-search">{{ t('products.search') }}</label>
        <input id="p-search" class="ws-input" type="search" [value]="q()" (input)="search(value($event))" />
      </div>

      <div class="ws-table-wrap">
        <table class="ws-table">
          <thead>
            <tr>
              <th scope="col">{{ t('products.item') }}</th>
              <th scope="col" class="hide-md">{{ t('products.sku') }}</th>
              <th scope="col" class="hide-sm">{{ t('products.barcode') }}</th>
              <th scope="col">{{ t('products.unit') }}</th>
              <th scope="col" class="hide-sm">GST</th>
              <th scope="col" class="is-numeric hide-sm">{{ t('products.mrp') }}</th>
              <th scope="col" class="is-numeric">{{ t('products.price') }}</th>
              <th scope="col"><span class="visually-hidden">{{ t('products.edit') }}</span></th>
            </tr>
          </thead>
          <tbody>
            @for (p of products(); track p.id) {
              <tr>
                <td>
                  <strong>{{ primaryName(p) }}</strong>
                  @if (secondaryName(p); as s) { <div class="ws-help">{{ s }}</div> }
                  @if (p.trackBatches) { <div class="ws-help by-batch">{{ t('products.byBatch') }}</div> }
                </td>
                <td class="num hide-md">{{ p.variant.sku }}</td>
                <td class="num hide-sm">
                  {{ p.barcodes[0] ?? '—' }}
                  <a class="label-link" routerLink="/app/labels" [queryParams]="{ item: p.id }" [attr.aria-label]="t('products.label') + ': ' + (i18n.lang() === 'ta' && p.nameTa ? p.nameTa : p.name)">{{ t('products.label') }}</a>
                </td>
                <td>{{ unitName(p.unit) }}@if (p.isLoose) { <span class="ws-pill ws-pill--brand loose-pill">⚖</span> }</td>
                <td class="hide-sm">{{ taxName(p.taxClass) }}</td>
                <td class="is-numeric hide-sm">{{ p.variant.mrp === null ? '—' : inr(p.variant.mrp) }}</td>
                <td class="is-numeric">{{ inr(p.variant.sellingPrice) }}</td>
                <td class="is-numeric">
                  @if (manages()) { <button type="button" class="ws-btn ws-btn--ghost" (click)="startEdit(p)">{{ t('products.edit') }}</button> }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="8" class="empty">{{ loading() ? t('common.loading') : q() ? t('products.noMatch') : t('products.empty') }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    .loose { display: inline-flex; align-items: center; gap: var(--space-2); min-height: 32px; }
    .loose-pill { margin-left: var(--space-2); padding: 0 8px; }
    /* A line of text, not a pill: it may wrap, so it never makes the item column wider than the names do. */
    .by-batch { color: var(--brand-800); font-weight: 600; }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
    /* Under the barcode it prints, so that the row keeps one button and the names keep their room. */
    .label-link { display: block; width: fit-content; font-family: var(--font-sans); font-size: 0.875rem; }
  `,
})
export class ProductsPage implements OnInit {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(SessionStore);
  private readonly api = inject(ApiService);

  protected readonly products = signal<ProductView[]>([]);
  protected readonly units = signal<Unit[]>([]);
  protected readonly taxClasses = signal<TaxClassView[]>([]);
  protected readonly q = signal('');
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly notice = signal<{ kind: 'error' | 'success'; text: string } | null>(null);
  protected readonly fieldErrors = signal<Record<string, string>>({});
  /** 'new', a product id, or null. */
  protected readonly editing = signal<string | null>(null);
  protected readonly form = signal<ProductForm>(this.blank());
  protected readonly manages = computed(() => ['owner', 'manager'].includes(this.session.selected()?.role ?? ''));
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (n: number) => formatInr(n);
  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected unitName(u: Unit): string {
    return this.i18n.lang() === 'ta' && u.nameTa ? u.nameTa : u.name;
  }
  protected taxName(c: TaxClassView): string {
    return this.i18n.lang() === 'ta' && c.nameTa ? c.nameTa : c.name;
  }
  protected primaryName(p: ProductView): string {
    return this.i18n.lang() === 'ta' && p.nameTa ? p.nameTa : p.name;
  }
  protected secondaryName(p: ProductView): string | null {
    if (!p.nameTa) return null;
    return this.i18n.lang() === 'ta' ? p.name : p.nameTa;
  }
  protected fieldError(field: string): string | null {
    return this.fieldErrors()[field] ?? null;
  }
  protected set(field: keyof ProductForm, v: string): void {
    this.form.update((f) => ({ ...f, [field]: v }));
  }

  async ngOnInit(): Promise<void> {
    try {
      const [units, classes] = await Promise.all([this.api.get<Unit[]>('/catalogue/units'), this.api.get<TaxClassView[]>('/catalogue/tax-classes')]);
      this.units.set(units);
      this.taxClasses.set(classes.filter((c) => c.ratePercent !== null));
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
      const q = this.q().trim();
      this.products.set(await this.api.get<ProductView[]>(`/catalogue/products${q ? `?q=${encodeURIComponent(q)}` : ''}`));
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.loading.set(false);
    }
  }

  protected startNew(): void {
    this.fieldErrors.set({});
    this.form.set(this.blank());
    this.editing.set('new');
  }

  protected startEdit(p: ProductView): void {
    this.fieldErrors.set({});
    this.form.set({
      name: p.name,
      name_ta: p.nameTa ?? '',
      unit: p.unit.code,
      tax_class: p.taxClass.code,
      hsn: p.hsnCode ?? '',
      category: p.categoryName ?? '',
      mrp: p.variant.mrp === null ? '' : String(p.variant.mrp),
      selling_price: String(p.variant.sellingPrice),
      cost_price: p.variant.costPrice === null ? '' : String(p.variant.costPrice),
      barcode: p.barcodes[0] ?? '',
      sku: p.variant.sku,
      is_loose: p.isLoose ? 'yes' : 'no',
      track_batches: p.trackBatches ? 'yes' : 'no',
    });
    this.editing.set(p.id);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const id = this.editing();
    if (!id) return;
    this.busy.set(true);
    this.notice.set(null);
    this.fieldErrors.set({});
    try {
      const body = Object.fromEntries(Object.entries(this.form()).filter(([, v]) => v !== ''));
      if (id === 'new') {
        await this.api.post('/catalogue/products', body);
        this.notice.set({ kind: 'success', text: this.t('products.created') });
      } else {
        await this.api.patch(`/catalogue/products/${id}`, body);
        this.notice.set({ kind: 'success', text: this.t('products.saved') });
      }
      this.editing.set(null);
      await this.refresh();
    } catch (error) {
      if (error instanceof ApiError && error.errors.length) this.fieldErrors.set(Object.fromEntries(error.errors.map((e) => [e.field, this.said(e)])));
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  private blank(): ProductForm {
    return { name: '', name_ta: '', unit: 'PCS', tax_class: 'GST5', hsn: '', category: '', mrp: '', selling_price: '', cost_price: '', barcode: '', sku: '', is_loose: 'no', track_batches: 'no' };
  }

  /** A field error in the reader's language where it is known by its code. */
  private said(e: { message: string; code?: string }): string {
    return e.code === 'ABOVE_MRP' ? this.t('products.error.ABOVE_MRP') : e.message;
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
      if (error.code === 'SKU_IN_USE') return this.t('products.error.skuInUse');
      if (error.code === 'BARCODE_IN_USE') return this.t('products.error.barcodeInUse', { sku: String(error.details['sku'] ?? '') });
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('errors.forbidden');
      if (error.errors.length) return error.errors.map((e) => (e.code === 'ABOVE_MRP' ? this.said(e) : `${e.label}: ${e.message}`)).join(' · ');
    }
    return this.t('errors.generic');
  }
}
