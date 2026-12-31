import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { Sale } from '@webshopify-one/contracts';
import { formatInr } from '@webshopify-one/i18n';
import { stateTaxName } from '@webshopify-one/tax';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchLineComponent } from '../../core/branch-line.component';
import { CreditsComponent } from './credits.component';
import { I18nService } from '../../core/i18n.service';

/** One bill as it was printed at the counter (ADR-027): with the names, prices and the shop's address of that day. Nothing here can change it. */
@Component({
  selector: 'ws-bill-page',
  imports: [RouterLink, BranchLineComponent, CreditsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <a class="ws-btn ws-btn--ghost back" routerLink="/app/bills">← {{ t('bills.back') }}</a>
      @if (error(); as e) { <div class="ws-banner ws-banner--error" role="status">{{ e }}</div> }
      @if (bill(); as b) {
        <header>
          <h1 class="ws-page-title num">{{ b.number }}</h1>
          <p class="ws-page-subtitle">{{ t('bills.type.' + b.docType) }} · <span class="num">{{ when(b.madeAt) }}</span> · {{ t('bills.counter') }} {{ b.counter }}@if (b.by) { · {{ t('bills.by', { name: b.by }) }} }</p>
          @if (b.approvedBy) { <p class="ws-page-subtitle" data-testid="approved-by">{{ t('bills.approvedBy', { name: b.approvedBy }) }}</p> }
          <ws-branch-line [branchId]="b.branchId" />
          <p><a class="ws-btn ws-btn--secondary" [routerLink]="['/app/bills', b.id, 'sheet']">{{ t('sheet.title') }}</a></p>
          @if (b.test) { <p class="ws-banner ws-banner--warn">{{ t('bills.testHelp') }}</p> }
        </header>

        <section class="ws-grid">
          <article class="ws-card"><h2 class="who">{{ t('bills.seller') }}</h2><strong>{{ i18n.lang() === 'ta' && b.shop.nameTa ? b.shop.nameTa : b.shop.name }}</strong><div>{{ b.shop.address }}</div><div>{{ b.shop.state }} ({{ b.shop.stateCode }})</div>@if (b.shop.gstin) { <div class="num">GSTIN {{ b.shop.gstin }}</div> }</article>
          @if (b.customer; as c) { <article class="ws-card" data-testid="customer"><h2 class="who">{{ t('bills.account') }}</h2><a [routerLink]="['/app/customers', c.id]"><strong>{{ i18n.lang() === 'ta' && c.nameTa ? c.nameTa : c.name }}</strong></a></article> }
          @if (b.recipient; as r) { <article class="ws-card" data-testid="buyer"><h2 class="who">{{ t('bills.buyer') }}</h2><strong>{{ r.name }}</strong><div>{{ r.address }}</div><div>{{ r.state }} ({{ r.stateCode }})</div>@if (r.gstin) { <div class="num">GSTIN {{ r.gstin }}</div> }</article> }
          @if (b.placeOfSupply; as p) { <article class="ws-card" data-testid="place"><h2 class="who">{{ t('bills.place') }}</h2><strong>{{ p.state }} ({{ p.stateCode }})</strong></article> }
        </section>

        <div class="ws-table-wrap">
          <table class="ws-table">
            <thead>
              <tr>
                <th scope="col">{{ t('products.item') }}</th>
                <th scope="col" class="is-numeric">{{ t('bills.qty') }}</th>
                <th scope="col" class="is-numeric hide-sm">{{ t('bills.price') }}</th>
                <th scope="col" class="is-numeric hide-sm">GST</th>
                <th scope="col" class="is-numeric">{{ t('bills.amount') }}</th>
              </tr>
            </thead>
            <tbody>
              @for (l of b.lines; track l.lineNo) {
                <tr>
                  <td>
                    <strong>{{ i18n.lang() === 'ta' && l.nameTa ? l.nameTa : l.name }}</strong>
                    @if (l.hsnCode) { <div class="ws-help">HSN {{ l.hsnCode }}</div> }
                    @if (l.discount > 0) { <div class="ws-help">{{ t('bills.discount') }} {{ inr(l.discount) }}</div> }
                  </td>
                  <td class="is-numeric num">{{ l.qty }} {{ unit(l.unit) }}</td>
                  <td class="is-numeric num hide-sm">{{ inr(l.unitPrice) }}</td>
                  <td class="is-numeric num hide-sm">{{ l.taxRatePercent }}%@if (l.cessPercent > 0) { + {{ l.cessPercent }}% }</td>
                  <td class="is-numeric num">{{ inr(l.lineTotal) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>

        <dl class="totals" data-testid="sums">
          <div><dt>{{ t('bills.taxable') }}</dt><dd class="num">{{ inr(b.taxableValue) }}</dd></div>
          @if (b.cgst > 0) { <div><dt>CGST</dt><dd class="num">{{ inr(b.cgst) }}</dd></div> <div><dt>{{ stateTax(b.shop.stateCode) }}</dt><dd class="num">{{ inr(b.sgst) }}</dd></div> }
          @if (b.igst > 0) { <div><dt>IGST</dt><dd class="num">{{ inr(b.igst) }}</dd></div> }
          @if (b.cess > 0) { <div><dt>{{ t('purchases.cess') }}</dt><dd class="num">{{ inr(b.cess) }}</dd></div> }
          @if (b.roundOff !== 0) { <div><dt>{{ t('purchases.roundOff') }}</dt><dd class="num">{{ inr(b.roundOff) }}</dd></div> }
          <div class="totals__grand"><dt>{{ t('bills.amount') }}</dt><dd class="num">{{ inr(b.grandTotal) }}</dd></div>
          @for (p of b.payments; track $index) {
            <div><dt>{{ t('bills.mode.' + p.mode) }}@if (p.unverified) { <small class="note">({{ t('bills.unverified') }})</small> }</dt><dd class="num">{{ inr(p.amount) }}</dd></div>
            @if (p.tendered !== null && p.tendered > p.amount) { <div class="ws-help"><dt>{{ t('bills.change') }}</dt><dd class="num">{{ inr(p.tendered - p.amount) }}</dd></div> }
          }
        </dl>
        @if (b.returns.length) { <ws-credits [credits]="b.returns" [withBill]="false" /> }
        <p class="ws-help">{{ t('bills.final') }} {{ t('bills.arrived', { when: when(b.receivedAt) }) }}</p>
      }
    </div>
  `,
  styles: `
    .back { align-self: flex-start; }
    .who { margin: 0 0 var(--space-1); font-size: 13px; line-height: 18px; font-weight: 500; color: var(--ink-muted); }
    .ws-card { overflow-wrap: anywhere; }
    .totals { margin: 0 0 0 auto; width: min(100%, 360px); display: grid; gap: var(--space-2); }
    .totals div { display: flex; justify-content: space-between; gap: var(--space-4); }
    .totals dd { margin: 0; }
    .note { margin-inline-start: var(--space-1); }
    .totals__grand { padding: var(--space-2) 0; border-block: 1px solid var(--border); font-size: 20px; line-height: 28px; font-weight: 600; }
  `,
})
export class BillPage implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  protected readonly bill = signal<Sale | null>(null);
  protected readonly error = signal<string | null>(null);

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (amount: number) => formatInr(amount);
  protected stateTax = stateTaxName;
  /** The counter's own word for a unit; a unit the shop added has only its code. */
  protected unit(code: string): string {
    const word = this.t(`bills.unit.${code}`);
    return word === `bills.unit.${code}` ? code : word;
  }
  protected when = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hourCycle: 'h23', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(/\//g, '-');

  async ngOnInit(): Promise<void> {
    try {
      this.bill.set(await this.api.get<Sale>(`/sales/bills/${encodeURIComponent(this.route.snapshot.paramMap.get('id') ?? '')}`));
    } catch (error) {
      const status = error instanceof ApiError ? error.status : -1;
      this.error.set(this.t(status === 404 || status === 400 ? 'bills.notFound' : status === 403 ? 'errors.forbidden' : status === 0 ? 'errors.network' : 'errors.generic'));
    }
  }
}
