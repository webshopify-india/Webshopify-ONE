import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CreditRow } from '@webshopify-one/contracts';
import { formatInr } from '@webshopify-one/i18n';
import { I18nService } from '../../core/i18n.service';

/** Goods that came back: what, why, for what bill, and who allowed it. */
@Component({
  selector: 'ws-credits',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ws-card ws-stack" data-testid="credits">
      <h2>{{ t('credits.title') }}</h2>
      @for (c of credits(); track c.id) {
        <article data-testid="credit">
          <p class="head"><span><strong class="num">{{ c.number }}</strong> · <span class="num">{{ when(c.madeAt) }}</span>@if (withBill()) { · {{ t('credits.for') }} <a class="num" [routerLink]="['/app/bills', c.billId]">{{ c.billNumber }}</a> }</span><strong class="num">−{{ inr(c.amount) }}</strong></p>
          <p><a [routerLink]="['/app/bills', c.id, 'sheet']">{{ t('sheet.title') }}</a></p>
          <p>@for (l of c.lines; track $index) { @if ($index > 0) { , }{{ i18n.lang() === 'ta' && l.nameTa ? l.nameTa : l.name }} × {{ l.qty }} }</p>
          <p class="ws-help">{{ t('credits.reason') }}: {{ c.reason }} · {{ t('bills.mode.' + c.mode) }}@if (!c.restocked) { · {{ t('credits.spoilt') }} }@if (c.buyer) { · {{ c.buyer }} }@if (c.by) { · {{ t('credits.by', { name: c.by }) }} }@if (c.approvedBy) { · {{ t('credits.approvedBy', { name: c.approvedBy }) }} }</p>
        </article>
      }
    </section>
  `,
  styles: `
    h2 { margin: 0; font-size: 18px; line-height: 26px; font-weight: 600; }
    article { display: grid; gap: var(--space-1); padding-block: var(--space-3); border-top: 1px solid var(--border); overflow-wrap: anywhere; }
    p { margin: 0; }
    .head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--space-1) var(--space-3); }
  `,
})
export class CreditsComponent {
  protected readonly i18n = inject(I18nService);
  readonly credits = input.required<readonly CreditRow[]>();
  /** Name the bill: not on the page of that very bill. */
  readonly withBill = input(true);
  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (amount: number) => formatInr(amount);
  protected when = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hourCycle: 'h23', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(/\//g, '-');
}
