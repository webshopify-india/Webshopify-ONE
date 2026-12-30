import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { qrRuns, qrSymbol, qrWidth } from '@webshopify-one/catalogue/barcode';

/** Side in millimetres of the QR code for a text, with its quiet zone, or null when the text is more than one holds. */
export function qrSideMm(text: string, moduleMm: number): number | null {
  const symbol = qrSymbol(text);
  return symbol === null ? null : Math.round(qrWidth(symbol) * moduleMm * 1000) / 1000;
}

/**
 * A QR code (WSO-046, ADR-022). The modules come from the catalogue library,
 * the same that the tests hand to a decoder; here they are only drawn, in
 * millimetres, with the empty zone a scanner needs on every side.
 */
@Component({
  selector: 'ws-qr',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (symbol(); as s) {
      <span class="ws-qr" [attr.data-code]="s.data" [attr.data-version]="s.version">
        <svg [attr.width]="side() + 'mm'" [attr.height]="side() + 'mm'" [attr.viewBox]="'0 0 ' + modules() + ' ' + modules()" shape-rendering="crispEdges" role="img" [attr.aria-label]="s.data">
          <path [attr.d]="path()" />
        </svg>
      </span>
    }
  `,
})
export class QrComponent {
  /** What the scanner is to send. */
  readonly code = input.required<string>();
  /** Width of one module in millimetres. */
  readonly module = input(0.5);

  protected readonly symbol = computed(() => qrSymbol(this.code()));
  protected readonly modules = computed(() => {
    const s = this.symbol();
    return s ? qrWidth(s) : 0;
  });
  /** Every run of dark modules as a small rectangle, all in one outline. */
  protected readonly path = computed(() => {
    const s = this.symbol();
    return s
      ? qrRuns(s)
          .map((r) => `M${r.x} ${r.y}h${r.width}v1h-${r.width}z`)
          .join('')
      : '';
  });
  protected readonly side = computed(() => Math.round(this.modules() * this.module() * 1000) / 1000);
}
