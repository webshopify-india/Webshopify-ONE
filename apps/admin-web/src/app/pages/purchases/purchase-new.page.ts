import { ChangeDetectionStrategy, Component, DOCUMENT, OnInit, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { formatInr } from '@webshopify-one/i18n';
import { ApiError, ApiService, type ApiFieldError } from '../../core/api.service';
import { BranchLineComponent } from '../../core/branch-line.component';
import { BranchStore } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import type { ProductView } from '../products/catalogue.types';
import { todayInIndia, type Bill, type Supplier } from './purchase.types';

interface Line {
  key: number;
  variantId: string;
  name: string;
  nameTa: string | null;
  unitName: string;
  unitNameTa: string | null;
  qty: string;
  unitCost: string;
  discount: string;
  batchNo: string;
  expiryDate: string;
}
type LineField = 'qty' | 'unitCost' | 'discount' | 'batchNo' | 'expiryDate';

/**
 * Enter a supplier's bill (WSO-038). Saving it receives the goods into stock in
 * the same step. The amounts on screen are worked out by the API as the person
 * types (`/purchases/bills/preview`), with the tax rate in force on the bill's
 * date, so what is shown is what will be saved.
 */
@Component({
  selector: 'ws-purchase-new-page',
  imports: [RouterLink, BranchLineComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <p><a routerLink="/app/purchases">{{ t('purchases.back') }}</a></p>
      <header>
        <h1 class="ws-page-title">{{ t('purchases.new') }}</h1>
        <ws-branch-line />
        <p class="ws-page-subtitle">{{ t('purchases.subtitle') }}</p>
      </header>

      @if (notice(); as n) {
        <div class="ws-banner ws-banner--error" role="alert">{{ n }}</div>
      }

      @if (loaded() && suppliers().length === 0) {
        <p class="ws-banner ws-banner--info">{{ t('purchases.needSupplier') }} <a routerLink="/app/suppliers">{{ t('nav.suppliers') }}</a></p>
      } @else {
        <form class="ws-stack" (submit)="save($event)">
          <div class="ws-card ws-grid">
            <div class="ws-field">
              <label class="ws-label" for="pb-supplier">{{ t('purchases.supplier') }}</label>
              <select id="pb-supplier" class="ws-select" required (change)="chooseSupplier(value($event))" [attr.aria-invalid]="error('supplierId') ? 'true' : null">
                <option value="" [selected]="!supplierId()">{{ t('purchases.chooseSupplier') }}</option>
                @for (s of suppliers(); track s.id) { <option [value]="s.id" [selected]="s.id === supplierId()">{{ supplierName(s) }}</option> }
              </select>
              @if (error('supplierId'); as e) { <span class="ws-error">{{ e }}</span> }
            </div>
            <div class="ws-field">
              <label class="ws-label" for="pb-invoice">{{ t('purchases.invoiceNo') }}</label>
              <input id="pb-invoice" class="ws-input num" maxlength="40" required [value]="invoiceNo()" (input)="invoiceNo.set(value($event))" [attr.aria-invalid]="error('supplierInvoiceNo') ? 'true' : null" />
              @if (error('supplierInvoiceNo'); as e) { <span class="ws-error">{{ e }}</span> }
            </div>
            <div class="ws-field">
              <label class="ws-label" for="pb-date">{{ t('purchases.date') }}</label>
              <input id="pb-date" class="ws-input num" type="date" required [max]="today" [value]="billDate()" (input)="billDate.set(value($event)); changed()" [attr.aria-invalid]="error('billDate') ? 'true' : null" />
              @if (error('billDate'); as e) { <span class="ws-error">{{ e }}</span> }
            </div>
            <div class="ws-field">
              <label class="ws-label" for="pb-treatment">{{ t('purchases.treatment') }}</label>
              <select id="pb-treatment" class="ws-select" (change)="treatment.set(value($event) === 'gst' ? 'gst' : 'none'); changed()" [attr.aria-invalid]="error('taxTreatment') ? 'true' : null">
                <option value="gst" [selected]="treatment() === 'gst'">{{ t('purchases.treatment.gst') }}</option>
                <option value="none" [selected]="treatment() === 'none'">{{ t('purchases.treatment.none') }}</option>
              </select>
              @if (error('taxTreatment'); as e) { <span class="ws-error">{{ e }}</span> }
              @if (preview()?.interState) { <span class="ws-help">{{ t('purchases.interState') }}</span> }
            </div>
            @if (treatment() === 'gst') {
              <label class="check"><input type="checkbox" [checked]="inclusive()" (change)="inclusive.set(checked($event)); changed()" /> {{ t('purchases.inclusive') }}</label>
            }
          </div>

          <div class="ws-field">
            <label class="ws-label" for="pb-search">{{ t('purchases.addItem') }}</label>
            <input id="pb-search" class="ws-input" type="search" autocomplete="off" [value]="q()" (input)="search(value($event))" />
          </div>
          @if (q().trim()) {
            <ul class="found">
              @for (p of found(); track p.id) {
                <li>
                  <span><strong>{{ productName(p) }}</strong> <span class="ws-help">{{ p.variant.sku }} · {{ unitOf(p) }}</span></span>
                  <button type="button" class="ws-btn ws-btn--secondary" (click)="add(p)" [attr.aria-label]="t('purchases.add') + ': ' + productName(p)">{{ t('purchases.add') }}</button>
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
                  <th scope="col" class="is-numeric">{{ t('purchases.qty') }}</th>
                  <th scope="col" class="is-numeric">{{ t('purchases.rate') }}</th>
                  <th scope="col" class="is-numeric hide-sm">{{ t('purchases.discount') }}</th>
                  <th scope="col" class="hide-sm">{{ t('purchases.batch') }}</th>
                  <th scope="col" class="hide-sm">{{ t('purchases.expiry') }}</th>
                  <th scope="col" class="is-numeric">{{ t('purchases.lineTotal') }}</th>
                  <th scope="col"><span class="visually-hidden">{{ t('purchases.remove') }}</span></th>
                </tr>
              </thead>
              <tbody>
                @for (l of lines(); track l.key; let i = $index) {
                  <tr>
                    <td>
                      <strong>{{ lineName(l) }}</strong>
                      <div class="ws-help">{{ lineUnit(l) }}</div>
                      @if (lineError(i); as e) { <div class="ws-error">{{ e }}</div> }
                    </td>
                    <td class="is-numeric"><input [id]="'qty-' + l.key" class="ws-input num small" inputmode="decimal" [attr.aria-label]="t('purchases.qty') + ': ' + lineName(l)" [attr.aria-invalid]="lineInvalid(i, 'qty') ? 'true' : null" [value]="l.qty" (input)="edit(l, 'qty', value($event))" /></td>
                    <td class="is-numeric"><input class="ws-input num small" inputmode="decimal" [attr.aria-label]="t('purchases.rate') + ': ' + lineName(l)" [attr.aria-invalid]="lineInvalid(i, 'unitCost') ? 'true' : null" [value]="l.unitCost" (input)="edit(l, 'unitCost', value($event))" /></td>
                    <td class="is-numeric hide-sm"><input class="ws-input num small" inputmode="decimal" [attr.aria-label]="t('purchases.discount') + ': ' + lineName(l)" [attr.aria-invalid]="lineInvalid(i, 'discount') ? 'true' : null" [value]="l.discount" (input)="edit(l, 'discount', value($event))" /></td>
                    <td class="hide-sm"><input class="ws-input num small" maxlength="40" [attr.aria-label]="t('purchases.batch') + ': ' + lineName(l)" [attr.aria-invalid]="lineInvalid(i, 'batchNo') ? 'true' : null" [value]="l.batchNo" (input)="edit(l, 'batchNo', value($event))" /></td>
                    <td class="hide-sm"><input class="ws-input num date" type="date" [attr.aria-label]="t('purchases.expiry') + ': ' + lineName(l)" [attr.aria-invalid]="lineInvalid(i, 'expiryDate') ? 'true' : null" [value]="l.expiryDate" (input)="edit(l, 'expiryDate', value($event))" /></td>
                    <td class="is-numeric num">{{ lineTotal(i) }}</td>
                    <td class="is-numeric"><button type="button" class="ws-btn ws-btn--ghost remove" (click)="remove(l)" [attr.aria-label]="t('purchases.remove') + ': ' + lineName(l)" [title]="t('purchases.remove')"><span aria-hidden="true">×</span></button></td>
                  </tr>
                } @empty {
                  <tr><td colspan="8" class="empty">{{ t('purchases.noLines') }}</td></tr>
                }
              </tbody>
            </table>
          </div>

          <dl class="totals" aria-live="polite">
            @if (preview(); as p) {
              <div><dt>{{ t('purchases.gross') }}</dt><dd class="num">{{ inr(p.grossValue) }}</dd></div>
              @if (p.discountTotal > 0) { <div><dt>{{ t('purchases.discountTotal') }}</dt><dd class="num">−{{ inr(p.discountTotal) }}</dd></div> }
              <div><dt>{{ t('purchases.taxable') }}</dt><dd class="num">{{ inr(p.taxableValue) }}</dd></div>
              @if (p.cgst > 0) { <div><dt>{{ t('purchases.cgst') }}</dt><dd class="num">{{ inr(p.cgst) }}</dd></div> }
              @if (p.sgst > 0) { <div><dt>{{ t('purchases.sgst') }}</dt><dd class="num">{{ inr(p.sgst) }}</dd></div> }
              @if (p.igst > 0) { <div><dt>{{ t('purchases.igst') }}</dt><dd class="num">{{ inr(p.igst) }}</dd></div> }
              @if (p.cess > 0) { <div><dt>{{ t('purchases.cess') }}</dt><dd class="num">{{ inr(p.cess) }}</dd></div> }
            }
            <div>
              <dt><label for="pb-round">{{ t('purchases.roundOff') }}</label></dt>
              <dd><input id="pb-round" class="ws-input num small" inputmode="decimal" [value]="roundOff()" (input)="roundOff.set(value($event)); changed()" [attr.aria-invalid]="error('roundOff') ? 'true' : null" /></dd>
            </div>
            <div class="totals__grand"><dt>{{ t('purchases.grandTotal') }}</dt><dd class="num" data-testid="grand-total">{{ inr(preview()?.grandTotal ?? 0) }}</dd></div>
          </dl>

          <div class="ws-row">
            <button type="submit" class="ws-btn ws-btn--primary ws-btn--lg" [disabled]="busy() || !canSave()">{{ busy() ? t('common.loading') : t('purchases.save') }}</button>
            <a class="ws-btn ws-btn--ghost" routerLink="/app/purchases">{{ t('common.cancel') }}</a>
          </div>
        </form>
      }
    </div>
  `,
  styles: `
    .check { display: flex; align-items: center; gap: var(--space-2); min-height: var(--control); grid-column: 1 / -1; }
    .check input { width: 20px; height: 20px; }
    .found { margin: 0; padding: 0; list-style: none; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface); }
    .found li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--border); }
    .found li:last-child { border-bottom: 0; }
    .small { width: 88px; text-align: right; }
    .date { width: 142px; padding: 0 var(--space-2); }
    .lines th { white-space: normal; vertical-align: bottom; }
    .lines th, .lines td { padding-left: var(--space-2); padding-right: var(--space-2); }
    .lines td:first-child, .lines th:first-child { padding-left: var(--space-3); }
    .remove { min-width: var(--control); padding: 0; font-size: 22px; line-height: 1; }
    .totals { display: grid; gap: var(--space-2); max-width: 380px; margin: 0 0 0 auto; }
    .totals div { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); }
    .totals dt { color: var(--ink-muted); }
    .totals dd { margin: 0; }
    .totals__grand { padding-top: var(--space-2); border-top: 1px solid var(--border); font-weight: 600; font-size: 18px; line-height: 26px; }
    .totals__grand dt { color: var(--ink); }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
  `,
})
export class PurchaseNewPage implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);

  protected readonly today = todayInIndia();
  private readonly branches = inject(BranchStore);
  /** The branch that receives the goods: the one being worked in. */
  protected readonly branch = this.branches.current;
  protected readonly suppliers = signal<Supplier[]>([]);
  protected readonly loaded = signal(false);
  protected readonly supplierId = signal('');
  protected readonly invoiceNo = signal('');
  protected readonly billDate = signal(this.today);
  protected readonly treatment = signal<'gst' | 'none'>('none');
  protected readonly inclusive = signal(false);
  protected readonly roundOff = signal('');
  protected readonly q = signal('');
  protected readonly found = signal<ProductView[]>([]);
  protected readonly searching = signal(false);
  protected readonly lines = signal<Line[]>([]);
  protected readonly preview = signal<Bill | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly busy = signal(false);
  protected readonly notice = signal<string | null>(null);
  protected readonly canSave = computed(() => Boolean(this.supplierId() && this.invoiceNo().trim() && this.lines().length));
  /** Which lines went to the API last, in order: its errors and amounts name a line by its place in that list. */
  private sent: number[] = [];
  private nextKey = 1;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private previewTimer: ReturnType<typeof setTimeout> | undefined;
  private previewRun = 0;

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (amount: number) => formatInr(amount);
  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }
  protected supplierName(s: Supplier): string {
    return this.i18n.lang() === 'ta' && s.nameTa ? s.nameTa : s.name;
  }
  protected productName(p: ProductView): string {
    return this.i18n.lang() === 'ta' && p.nameTa ? p.nameTa : p.name;
  }
  protected unitOf(p: ProductView): string {
    return this.i18n.lang() === 'ta' && p.unit.nameTa ? p.unit.nameTa : p.unit.name;
  }
  protected lineName(l: Line): string {
    return this.i18n.lang() === 'ta' && l.nameTa ? l.nameTa : l.name;
  }
  protected lineUnit(l: Line): string {
    return this.i18n.lang() === 'ta' && l.unitNameTa ? l.unitNameTa : l.unitName;
  }
  protected error(field: string): string | null {
    return this.errors()[field] ?? null;
  }
  /** The API's message for the line at this place on screen, whichever of its fields it concerns. */
  protected lineError(index: number): string | null {
    const at = this.sent.indexOf(this.lines()[index]?.key ?? -1);
    if (at < 0) return null;
    const hit = Object.entries(this.errors()).find(([field]) => field.startsWith(`lines.${at}.`));
    return hit ? hit[1] : null;
  }
  protected lineInvalid(index: number, field: LineField): boolean {
    const at = this.sent.indexOf(this.lines()[index]?.key ?? -1);
    return at >= 0 && `lines.${at}.${field}` in this.errors();
  }
  protected lineTotal(index: number): string {
    const at = this.sent.indexOf(this.lines()[index]?.key ?? -1);
    const line = at >= 0 ? this.preview()?.lines[at] : undefined;
    return line ? formatInr(line.lineTotal) : '—';
  }

  async ngOnInit(): Promise<void> {
    try {
      const suppliers = await this.api.get<Supplier[]>('/purchases/suppliers');
      this.suppliers.set(suppliers.filter((s) => s.status === 'active'));
    } catch (error) {
      this.notice.set(this.messageFor(error));
    } finally {
      this.loaded.set(true);
    }
  }

  protected chooseSupplier(id: string): void {
    this.supplierId.set(id);
    const supplier = this.suppliers().find((s) => s.id === id);
    // A regular GST supplier's bill carries tax lines; a composition or unregistered supplier's does not.
    this.treatment.set(supplier?.gstScheme === 'regular' ? 'gst' : 'none');
    if (this.treatment() === 'none') this.inclusive.set(false);
    this.changed();
  }

  protected search(q: string): void {
    this.q.set(q);
    clearTimeout(this.searchTimer);
    if (!q.trim()) {
      this.found.set([]);
      return;
    }
    this.searching.set(true);
    this.searchTimer = setTimeout(async () => {
      try {
        this.found.set(await this.api.get<ProductView[]>(`/catalogue/products?q=${encodeURIComponent(q.trim())}&limit=8`));
      } catch {
        this.found.set([]);
      } finally {
        this.searching.set(false);
      }
    }, 250);
  }

  protected add(p: ProductView): void {
    const key = this.nextKey++;
    this.lines.update((lines) => [
      ...lines,
      { key, variantId: p.variant.id, name: p.name, nameTa: p.nameTa, unitName: p.unit.name, unitNameTa: p.unit.nameTa, qty: '', unitCost: p.variant.costPrice === null ? '' : String(p.variant.costPrice), discount: '', batchNo: '', expiryDate: '' },
    ]);
    this.q.set('');
    this.found.set([]);
    // The person goes on typing where the new line starts.
    setTimeout(() => this.document.getElementById(`qty-${key}`)?.focus(), 0);
  }

  protected edit(line: Line, field: LineField, value: string): void {
    this.lines.update((lines) => lines.map((l) => (l.key === line.key ? { ...l, [field]: value } : l)));
    this.changed();
  }

  protected remove(line: Line): void {
    this.lines.update((lines) => lines.filter((l) => l.key !== line.key));
    this.changed();
  }

  /** Something that changes the amounts was typed: ask the API again, once the typing pauses. */
  protected changed(): void {
    clearTimeout(this.previewTimer);
    this.previewTimer = setTimeout(() => void this.refreshPreview(), 300);
  }

  private body(lines: Line[]) {
    return {
      branchId: this.branch()?.id,
      supplierId: this.supplierId(),
      supplierInvoiceNo: this.invoiceNo().trim(),
      billDate: this.billDate(),
      taxTreatment: this.treatment(),
      pricesIncludeTax: this.inclusive(),
      roundOff: this.roundOff().trim() ? Number(this.roundOff()) : undefined,
      lines: lines.map((l) => ({
        variantId: l.variantId,
        qty: Number(l.qty),
        unitCost: Number(l.unitCost),
        discount: l.discount.trim() ? Number(l.discount) : undefined,
        batchNo: l.batchNo.trim() || undefined,
        expiryDate: l.expiryDate || undefined,
      })),
    };
  }

  private async refreshPreview(): Promise<void> {
    if (!this.supplierId() || !this.branch()) return;
    // Lines still being typed are left out, so a half-filled row does not shout.
    const ready = this.lines().filter((l) => l.qty.trim() !== '' && l.unitCost.trim() !== '');
    const run = ++this.previewRun;
    try {
      const preview = await this.api.post<Bill>('/purchases/bills/preview', this.body(ready));
      if (run !== this.previewRun) return;
      this.sent = ready.map((l) => l.key);
      this.preview.set(preview);
      this.errors.set({});
    } catch (error) {
      if (run !== this.previewRun) return;
      this.sent = ready.map((l) => l.key);
      if (error instanceof ApiError && error.errors.length) this.errors.set(Object.fromEntries(error.errors.map((e) => [e.field, this.said(e)])));
    }
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.canSave()) return;
    clearTimeout(this.previewTimer);
    this.previewRun += 1;
    this.busy.set(true);
    this.notice.set(null);
    const all = this.lines();
    try {
      const bill = await this.api.post<Bill>('/purchases/bills', this.body(all));
      await this.router.navigate(['/app/purchases', bill.id], { state: { saved: true } });
    } catch (error) {
      this.sent = all.map((l) => l.key);
      if (error instanceof ApiError && error.errors.length) {
        this.errors.set(Object.fromEntries(error.errors.map((e) => [e.field, this.said(e)])));
        this.notice.set(this.t('purchases.error.fix'));
      } else {
        this.notice.set(this.messageFor(error));
      }
    } finally {
      this.busy.set(false);
    }
  }

  /** What a field error says to this reader: our own words for the ones we know, the API's otherwise. */
  private said(e: ApiFieldError): string {
    return e.code === 'BATCH_REQUIRED' ? this.t('purchases.error.batchRequired') : e.message;
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === 'BRANCH_CLOSED') return this.t('errors.branchClosed');
      if (error.code === 'BRANCH_NOT_ALLOWED') return this.t('errors.branchNotAllowed');
      if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
      if (error.code === 'DUPLICATE_BILL') return this.t('purchases.error.duplicate');
      if (error.code === 'BATCH_MISMATCH') return this.t('purchases.error.batch');
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('errors.forbidden');
    }
    return this.t('errors.generic');
  }
}
