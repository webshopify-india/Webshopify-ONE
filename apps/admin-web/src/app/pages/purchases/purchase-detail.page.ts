import { ChangeDetectionStrategy, Component, DOCUMENT, OnInit, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatInr, formatWhenInIndia } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchLineComponent } from '../../core/branch-line.component';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import { todayInIndia, type Bill, type BillLine } from './purchase.types';

/**
 * One purchase bill (WSO-038): what was bought, what it came to, what has gone
 * back, and the forms that send goods back or cancel the bill. A bill is final
 * once saved, so there is nothing to edit here: goods that go back are a
 * return, and a bill entered wrongly is cancelled and entered again (ADR-015).
 */
@Component({
  selector: 'ws-purchase-detail-page',
  imports: [RouterLink, BranchLineComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <p><a routerLink="/app/purchases">{{ t('purchases.back') }}</a></p>

      @if (notice(); as n) {
        <div class="ws-banner" role="status" [class.ws-banner--error]="n.kind === 'error'" [class.ws-banner--success]="n.kind === 'success'">{{ n.text }}</div>
      }

      @if (bill(); as b) {
        <header>
          <h1 class="ws-page-title">{{ supplierName(b) }} · {{ b.supplierInvoiceNo }}</h1>
          <p class="ws-page-subtitle">
            {{ t('purchases.date') }}: <span class="num">{{ b.billDate }}</span> · {{ t('purchases.treatment.' + b.taxTreatment) }}
            @if (b.interState) { · {{ t('purchases.interState') }} }
            @if (b.createdBy) { · {{ t('purchases.receivedBy', { name: b.createdBy }) }} }
          </p>
          <ws-branch-line [branchId]="b.branchId" />
          @if (b.cancelledAt) {
            <p class="ws-banner ws-banner--warn" data-testid="cancelled">
              <strong>{{ t('purchases.cancelled') }}.</strong>
              {{ t('purchases.cancelledOn', { when: when(b.cancelledAt), name: b.cancelledBy ?? '—', reason: b.cancelReason ?? '' }) }}
            </p>
          }
        </header>

        <div class="ws-table-wrap">
          <table class="ws-table">
            <thead>
              <tr>
                <th scope="col">{{ t('products.item') }}</th>
                <th scope="col" class="is-numeric">{{ t('purchases.qty') }}</th>
                <th scope="col" class="is-numeric hide-sm">{{ t('purchases.rate') }}</th>
                @if (!returning()) { <th scope="col" class="is-numeric hide-sm">{{ t('purchases.taxable') }}</th> }
                <th scope="col" class="is-numeric hide-sm">GST</th>
                <th scope="col" class="is-numeric">{{ t('purchases.lineTotal') }}</th>
                @if (returning()) { <th scope="col" class="is-numeric">{{ t('returns.qty') }}</th> }
              </tr>
            </thead>
            <tbody>
              @for (l of b.lines; track l.id) {
                <tr>
                  <td>
                    <strong>{{ itemName(l) }}</strong>
                    <div class="ws-help">
                      @if (l.batchNo) { {{ t('purchases.batch') }} {{ l.batchNo }}@if (l.expiryDate) { · {{ t('purchases.expiry') }} {{ l.expiryDate }} } · }
                      {{ t('purchases.cost') }} {{ inr(l.stockUnitCost) }}
                    </div>
                  </td>
                  <td class="is-numeric num">
                    {{ l.qtyText }} {{ unitName(l) }}
                    @if (l.returnedQty > 0) { <div class="ws-help">{{ t('purchases.returned') }} {{ l.returnedQty }}</div> }
                  </td>
                  <td class="is-numeric num hide-sm">{{ inr(l.unitCost) }}</td>
                  @if (!returning()) { <td class="is-numeric num hide-sm">{{ inr(l.taxableValue) }}</td> }
                  <td class="is-numeric num hide-sm">{{ l.taxRatePercent }}%</td>
                  <td class="is-numeric num">{{ inr(l.lineTotal) }}</td>
                  @if (returning()) {
                    <td class="is-numeric">
                      @if (l.returnableQty > 0) {
                        <input
                          class="ws-input num back"
                          inputmode="decimal"
                          [attr.aria-label]="t('returns.qty') + ': ' + itemName(l)"
                          [attr.aria-describedby]="'left-' + l.id"
                          [attr.aria-invalid]="lineError(l) ? 'true' : null"
                          [value]="backQty()[l.id ?? ''] ?? ''"
                          (input)="setBack(l, value($event))"
                        />
                        <div class="ws-help" [id]="'left-' + l.id">{{ lineError(l) ?? t('returns.left') + ' ' + l.returnableQty }}</div>
                      } @else {
                        —
                      }
                    </td>
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>

        <dl class="totals">
          <div><dt>{{ t('purchases.taxable') }}</dt><dd class="num">{{ inr(b.taxableValue) }}</dd></div>
          @if (b.cgst > 0) { <div><dt>{{ t('purchases.cgst') }}</dt><dd class="num">{{ inr(b.cgst) }}</dd></div> }
          @if (b.sgst > 0) { <div><dt>{{ t('purchases.sgst') }}</dt><dd class="num">{{ inr(b.sgst) }}</dd></div> }
          @if (b.igst > 0) { <div><dt>{{ t('purchases.igst') }}</dt><dd class="num">{{ inr(b.igst) }}</dd></div> }
          @if (b.cess > 0) { <div><dt>{{ t('purchases.cess') }}</dt><dd class="num">{{ inr(b.cess) }}</dd></div> }
          @if (b.roundOff !== 0) { <div><dt>{{ t('purchases.roundOff') }}</dt><dd class="num">{{ b.roundOff }}</dd></div> }
          <div class="totals__grand"><dt>{{ t('purchases.grandTotal') }}</dt><dd class="num">{{ inr(b.grandTotal) }}</dd></div>
          @if (b.returnedTotal > 0) { <div><dt>{{ t('purchases.returned') }}</dt><dd class="num">−{{ inr(b.returnedTotal) }}</dd></div> }
        </dl>

        @if (returning()) {
          <form class="ws-card ws-stack" (submit)="saveReturn($event, b)">
            <div class="ws-grid">
              <div class="ws-field">
                <label class="ws-label" for="ret-date">{{ t('payment.date') }}</label>
                <input id="ret-date" class="ws-input num" type="date" [min]="b.billDate" [max]="today" [value]="returnDate()" (input)="returnDate.set(value($event))" />
              </div>
              <div class="ws-field">
                <label class="ws-label" for="ret-ref">{{ t('returns.reference') }}</label>
                <input id="ret-ref" class="ws-input" maxlength="40" [value]="reference()" (input)="reference.set(value($event))" />
              </div>
              <div class="ws-field">
                <label class="ws-label" for="ret-reason">{{ t('returns.reason') }}</label>
                <input id="ret-reason" class="ws-input" maxlength="300" [value]="reason()" (input)="reason.set(value($event))" />
              </div>
            </div>
            <div class="ws-row">
              <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy()">{{ busy() ? t('common.loading') : t('returns.save') }}</button>
              <button type="button" class="ws-btn ws-btn--ghost" (click)="returning.set(false)">{{ t('common.cancel') }}</button>
            </div>
          </form>
        } @else if (cancelling()) {
          <form class="ws-card ws-stack" (submit)="cancelBill($event, b)">
            <p class="ws-help" id="cancel-help">{{ t('purchases.cancel.help') }}</p>
            <div class="ws-field">
              <label class="ws-label" for="cancel-reason">{{ t('purchases.cancel.reason') }}</label>
              <input id="cancel-reason" class="ws-input" maxlength="300" required aria-describedby="cancel-help" [value]="cancelReason()" (input)="cancelReason.set(value($event))" />
            </div>
            <div class="ws-row">
              <button type="submit" class="ws-btn ws-btn--danger" [disabled]="busy() || cancelReason().trim().length < 3">{{ busy() ? t('common.loading') : t('purchases.cancel.confirm') }}</button>
              <button type="button" class="ws-btn ws-btn--ghost" (click)="cancelling.set(false)">{{ t('purchases.cancel.keep') }}</button>
            </div>
          </form>
        } @else if (canReturn() && !b.cancelledAt) {
          <p class="ws-row">
            @if (hasReturnable()) { <button type="button" class="ws-btn ws-btn--secondary" (click)="startReturn()">{{ t('returns.start') }}</button> }
            @if (b.returns.length === 0) { <button type="button" class="ws-btn ws-btn--ghost" (click)="startCancel()">{{ t('purchases.cancel') }}</button> }
          </p>
        }

        <section aria-labelledby="returns-title">
          <h2 class="h3" id="returns-title">{{ t('returns.title') }}</h2>
          @if (b.returns.length === 0) {
            <p class="ws-help">{{ t('returns.none') }}</p>
          } @else {
            <ul class="returns">
              @for (r of b.returns; track r.id) {
                <li>
                  <span class="num">{{ r.returnDate }}</span>
                  @if (r.reference) { · {{ r.reference }} }
                  @if (r.reason) { · {{ r.reason }} }
                  · <strong class="num">{{ inr(r.total) }}</strong>
                </li>
              }
            </ul>
          }
        </section>
      } @else if (!notice()) {
        <p class="ws-help" aria-busy="true">{{ t('common.loading') }}</p>
      }
    </div>
  `,
  styles: `
    .back { width: 110px; text-align: right; }
    .totals { display: grid; gap: var(--space-1); max-width: 360px; margin: 0 0 0 auto; }
    .totals div { display: flex; justify-content: space-between; gap: var(--space-4); }
    .totals dt { color: var(--ink-muted); }
    .totals dd { margin: 0; }
    .totals__grand { padding-top: var(--space-2); border-top: 1px solid var(--border); font-weight: 600; font-size: 18px; line-height: 26px; }
    .totals__grand dt { color: var(--ink); }
    .returns { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--space-2); }
  `,
})
export class PurchaseDetailPage implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly session = inject(SessionStore);
  private readonly api = inject(ApiService);
  private readonly document = inject(DOCUMENT);

  /** The bill's id, from the address. */
  readonly id = input.required<string>();

  protected readonly today = todayInIndia();
  protected readonly bill = signal<Bill | null>(null);
  protected readonly busy = signal(false);
  protected readonly notice = signal<{ kind: 'error' | 'success'; text: string } | null>(null);
  protected readonly returning = signal(false);
  protected readonly backQty = signal<Record<string, string>>({});
  protected readonly lineErrors = signal<Record<string, string>>({});
  protected readonly returnDate = signal(this.today);
  protected readonly reference = signal('');
  protected readonly reason = signal('');
  protected readonly cancelling = signal(false);
  protected readonly cancelReason = signal('');
  protected readonly canReturn = computed(() => ['owner', 'manager'].includes(this.session.selected()?.role ?? ''));
  protected readonly hasReturnable = computed(() => (this.bill()?.lines ?? []).some((l) => l.returnableQty > 0));

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (amount: number) => formatInr(amount);
  protected when = (iso: string) => formatWhenInIndia(iso);
  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
  protected supplierName(b: Bill): string {
    return this.i18n.lang() === 'ta' && b.supplier.nameTa ? b.supplier.nameTa : b.supplier.name;
  }
  protected itemName(l: BillLine): string {
    return this.i18n.lang() === 'ta' && l.nameTa ? l.nameTa : l.name;
  }
  protected unitName(l: BillLine): string {
    return this.i18n.lang() === 'ta' && l.unit.nameTa ? l.unit.nameTa : l.unit.name;
  }
  protected lineError(l: BillLine): string | null {
    return this.lineErrors()[l.id ?? ''] ?? null;
  }
  protected setBack(l: BillLine, value: string): void {
    this.backQty.update((q) => ({ ...q, [l.id ?? '']: value }));
  }

  async ngOnInit(): Promise<void> {
    try {
      this.bill.set(await this.api.get<Bill>(`/purchases/bills/${this.id()}`));
      // Arriving straight from the form that saved this bill.
      if ((this.document.defaultView?.history.state as { saved?: boolean } | null)?.saved) this.notice.set({ kind: 'success', text: this.t('purchases.saved') });
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    }
  }

  protected startReturn(): void {
    this.backQty.set({});
    this.lineErrors.set({});
    this.returnDate.set(this.today);
    this.reference.set('');
    this.reason.set('');
    this.notice.set(null);
    this.returning.set(true);
  }

  protected startCancel(): void {
    this.cancelReason.set('');
    this.notice.set(null);
    this.cancelling.set(true);
    // The person goes on typing the reason.
    setTimeout(() => this.document.getElementById('cancel-reason')?.focus(), 0);
  }

  protected async cancelBill(event: Event, b: Bill): Promise<void> {
    event.preventDefault();
    this.busy.set(true);
    this.notice.set(null);
    try {
      this.bill.set(await this.api.post<Bill>(`/purchases/bills/${b.id}/cancel`, { reason: this.cancelReason().trim() }));
      this.cancelling.set(false);
      this.notice.set({ kind: 'success', text: this.t('purchases.cancel.done') });
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  protected async saveReturn(event: Event, b: Bill): Promise<void> {
    event.preventDefault();
    const chosen = b.lines.filter((l) => (this.backQty()[l.id ?? ''] ?? '').trim() !== '');
    if (chosen.length === 0) {
      this.notice.set({ kind: 'error', text: this.t('returns.nothing') });
      return;
    }
    this.busy.set(true);
    this.notice.set(null);
    this.lineErrors.set({});
    try {
      const updated = await this.api.post<Bill>(`/purchases/bills/${b.id}/returns`, {
        returnDate: this.returnDate(),
        reference: this.reference() || undefined,
        reason: this.reason() || undefined,
        lines: chosen.map((l) => ({ lineId: l.id, qty: Number(this.backQty()[l.id ?? '']) })),
      });
      this.bill.set(updated);
      this.returning.set(false);
      this.notice.set({ kind: 'success', text: this.t('returns.saved') });
    } catch (error) {
      if (error instanceof ApiError && error.errors.length) {
        // The API names a line by its place in what was sent: lines.0.qty is the first chosen line.
        const byLine: Record<string, string> = {};
        for (const e of error.errors) {
          const at = /^lines\.(\d+)\./.exec(e.field);
          const line = at ? chosen[Number(at[1])] : undefined;
          if (line?.id) byLine[line.id] = e.message;
        }
        this.lineErrors.set(byLine);
        this.notice.set({ kind: 'error', text: this.t('purchases.error.fix') });
      } else {
        this.notice.set({ kind: 'error', text: this.messageFor(error) });
      }
    } finally {
      this.busy.set(false);
    }
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === 'BRANCH_CLOSED') return this.t('errors.branchClosed');
      if (error.code === 'BRANCH_NOT_ALLOWED') return this.t('errors.branchNotAllowed');
      if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
      if (error.code === 'NEGATIVE_STOCK') return this.t('stock.error.negative');
      if (error.code === 'BILL_HAS_RETURNS') return this.t('purchases.error.hasReturns');
      if (error.code === 'BILL_CANCELLED') return this.t('purchases.error.cancelled');
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('errors.forbidden');
    }
    return this.t('errors.generic');
  }
}
