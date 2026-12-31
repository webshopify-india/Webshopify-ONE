import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { Sheet } from '@webshopify-one/contracts';

/** An invoice on A4, as the counter, the owner's page and a shared link draw it (ADR-037). Black on white, for any printer. */
@Component({
  selector: 'ws-invoice-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let s = sheet();
    @for (mark of marks().length ? marks() : ['']; track $index) {
      <article class="sheet" [attr.lang]="s.lang" data-testid="sheet">
        @if (s.above) { <p class="above">{{ s.above }}</p> }
        @if (s.test) { <p class="test">{{ s.test }}</p> }
        <header>
          <div class="shop"><h2>{{ s.shop.name }}</h2>@for (l of s.shop.lines; track $index) { <p>{{ l }}</p> }</div>
          <div class="kind"><h1>{{ s.title }}</h1>@if (mark) { <p class="mark">{{ mark }}</p> }
            <dl>@for (f of s.facts; track $index) { <div><dt>{{ f.label }}</dt><dd>{{ f.value }}</dd></div> }</dl></div>
        </header>
        @if (s.buyer; as b) { <section class="buyer"><h3>{{ b.label }}</h3><p><strong>{{ b.name }}</strong></p>@for (l of b.lines; track $index) { <p>{{ l }}</p> }</section> }
        <div class="wide">
          <table>
            <thead><tr>@for (c of s.columns; track $index) { <th scope="col" [class.n]="c.numeric">{{ c.text }}</th> }</tr></thead>
            <tbody>@for (r of s.rows; track $index) { <tr>@for (c of r; track $index; let i = $index) { <td [class.n]="s.columns[i].numeric">{{ c }}</td> }</tr> }</tbody>
          </table>
        </div>
        <div class="below">
          <div class="left">
            @if (s.taxes; as x) { <div class="wide"><table class="taxes"><thead><tr>@for (c of x.columns; track $index) { <th scope="col" class="n">{{ c }}</th> }</tr></thead><tbody>@for (r of x.rows; track $index) { <tr>@for (c of r; track $index) { <td class="n">{{ c }}</td> }</tr> }</tbody></table></div> }
            @for (p of s.payments; track $index) { <p>{{ p.label }}: {{ p.value }}</p> }
            @for (n of s.notes; track $index) { <p>{{ n }}</p> }
          </div>
          <dl class="sums" data-testid="sheet-sums">@for (x of s.sums; track $index) { <div [class.strong]="x.strong"><dt>{{ x.label }}</dt><dd>{{ x.value }}</dd></div> }</dl>
        </div>
        @if (s.sign) { <p class="sign">{{ s.sign }}</p> }
      </article>
    }
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: 24px; }
    .sheet { box-sizing: border-box; width: 100%; max-width: 210mm; margin: 0 auto; padding: 12mm; background: #fff; color: #000; border: 1px solid #d0d5dd; font-size: 13px; line-height: 19px; }
    p, dl, dd, h1, h2, h3 { margin: 0; }
    .above, .test { text-align: center; }
    .test { margin-bottom: 8px; font-weight: 700; border: 2px solid #000; }
    header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px 24px; padding-bottom: 12px; border-bottom: 2px solid #000; }
    .shop { flex: 1 1 260px; overflow-wrap: anywhere; }
    .kind { flex: 0 1 300px; }
    h1, h2 { font-size: 20px; line-height: 27px; font-weight: 700; }
    h3 { font-size: 12px; line-height: 17px; font-weight: 600; }
    .mark { font-weight: 600; font-size: 12px; }
    dl div { display: flex; justify-content: space-between; gap: 16px; }
    dd { text-align: right; overflow-wrap: anywhere; }
    .buyer { padding: 10px 0; overflow-wrap: anywhere; }
    .wide { overflow-x: auto; }
    table { width: 100%; margin-top: 8px; border-collapse: collapse; }
    th, td { padding: 4px 6px; border: 1px solid #667085; text-align: left; vertical-align: top; }
    th { font-weight: 600; font-size: 12px; line-height: 16px; background: #f2f4f7; }
    .n { text-align: right; font-variant-numeric: tabular-nums; }
    td.n { white-space: nowrap; }
    .below { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px 24px; margin-top: 12px; break-inside: avoid; }
    .left { flex: 1 1 300px; min-width: 0; }
    .left p:first-of-type { margin-top: 8px; }
    .taxes { width: auto; font-size: 12px; }
    .sums { flex: 0 1 270px; font-variant-numeric: tabular-nums; }
    .sums .strong { margin: 4px 0; padding: 4px 0; border-block: 2px solid #000; font-size: 18px; line-height: 26px; font-weight: 700; }
    @media screen and (max-width: 640px) { .sheet { padding: 16px; } .kind { flex: 1 1 100%; } .left, .sums { flex: 1 1 100%; } }
    .sign { margin-top: 28px; padding-bottom: 40px; break-inside: avoid; }
    @media print {
      :host { display: block; }
      .sheet { max-width: none; padding: 0; border: 0; page: ws-a4; font-size: 11pt; line-height: 15pt; }
      .sheet + .sheet { break-before: page; }
      .wide { overflow: visible; }
      thead { display: table-header-group; }
      tr { break-inside: avoid; }
    }
  `,
})
export class InvoiceSheetComponent {
  readonly sheet = input.required<Sheet>();
  /** One sheet for each mark; none: one sheet without. */
  readonly marks = input<readonly string[]>([]);
}
