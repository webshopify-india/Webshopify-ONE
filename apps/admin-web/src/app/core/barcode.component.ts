import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { bars, symbolFor, symbolWidth } from '@webshopify-one/catalogue/barcode';

/** Width in millimetres of a barcode with its quiet zones, or null when it cannot be drawn. */
export function barcodeWidthMm(code: string, moduleMm: number): number | null {
  const symbol = symbolFor(code);
  return symbol === null ? null : Math.round(symbolWidth(symbol) * moduleMm * 1000) / 1000;
}

/**
 * A barcode as bars with its number underneath (WSO-042). The bars come from
 * the catalogue library, the same that the tests hand to a decoder; here they
 * are only drawn. Sizes are in millimetres, so that paper and screen agree,
 * and the empty zones a scanner needs on both sides are part of the drawing.
 */
@Component({
  selector: 'ws-barcode',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (symbol(); as s) {
      <span class="ws-barcode" [attr.data-code]="s.data" [attr.data-symbology]="s.symbology">
        <svg
          [attr.width]="width() + 'mm'"
          [attr.height]="height() + 'mm'"
          [attr.viewBox]="'0 0 ' + modules() + ' 1'"
          preserveAspectRatio="none"
          shape-rendering="crispEdges"
          role="img"
          [attr.aria-label]="s.text"
        >
          @for (b of runs(); track b.x) {
            <rect [attr.x]="b.x" y="0" [attr.width]="b.width" height="1" />
          }
        </svg>
        <span class="ws-barcode__text">{{ s.text }}</span>
      </span>
    }
  `,
})
export class BarcodeComponent {
  /** What the scanner is to send. */
  readonly code = input.required<string>();
  /** Width of one module in millimetres. */
  readonly module = input(0.375);
  /** Height of the bars in millimetres. */
  readonly height = input(9);

  protected readonly symbol = computed(() => symbolFor(this.code()));
  protected readonly modules = computed(() => {
    const s = this.symbol();
    return s ? symbolWidth(s) : 0;
  });
  protected readonly runs = computed(() => {
    const s = this.symbol();
    return s ? bars(s) : [];
  });
  protected readonly width = computed(() => Math.round(this.modules() * this.module() * 1000) / 1000);
}
