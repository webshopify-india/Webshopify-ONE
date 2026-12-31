import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import type { Sheet } from '@webshopify-one/contracts';
import { InvoiceSheetComponent } from '@webshopify-one/ui/invoice-sheet';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';

/** The bill behind a link a shop sent (ADR-037). Nobody signs in; the secret stands after the # and goes only into the question for the bill. */
@Component({
  selector: 'ws-shared-bill-page',
  imports: [InvoiceSheetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="frame">
      @if (sheet(); as s) {
        <div class="ws-row no-print top">
          <button type="button" class="ws-btn ws-btn--primary" (click)="print()">{{ t('sheet.print') }}</button>
          <button type="button" class="ws-btn ws-btn--ghost" [attr.lang]="s.lang === 'ta' ? 'en' : 'ta'" (click)="speak(s.lang === 'ta' ? 'en' : 'ta')">{{ s.lang === 'ta' ? 'English' : 'தமிழ்' }}</button>
        </div>
        <ws-invoice-sheet [sheet]="s" [marks]="s.copies.slice(0, 1)" />
        <p class="ws-help no-print">{{ t('shared.from', { shop: s.shop.name }) }}</p>
      } @else if (error(); as e) {
        <section class="ws-card none"><h1 class="ws-page-title">{{ t('shared.title') }}</h1><p role="alert">{{ t(e) }}</p></section>
      } @else { <p class="ws-help">{{ t('common.loading') }}</p> }
    </main>
  `,
  styles: `
    .frame { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-4); max-width: 900px; margin: 0 auto; padding: var(--space-4); }
    .top { justify-content: space-between; }
    .none { max-width: 520px; margin: var(--space-12) auto; }
    p { overflow-wrap: anywhere; }
    @media print { .frame { display: block; max-width: none; padding: 0; } }
  `,
})
export class SharedBillPage implements OnInit {
  private readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly page = inject(DOCUMENT);
  protected readonly sheet = signal<Sheet | null>(null);
  protected readonly error = signal<string | null>(null);
  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);

  ngOnInit(): void {
    void this.speak(this.i18n.lang());
  }

  protected async speak(lang: 'ta' | 'en'): Promise<void> {
    try {
      this.sheet.set(await this.api.post<Sheet>('/shared/bill', { token: this.page.defaultView?.location.hash.slice(1) ?? '', lang }));
      this.i18n.use(lang);
    } catch (error) {
      this.error.set(error instanceof ApiError && error.status === 404 ? 'shared.gone' : error instanceof ApiError && error.status === 0 ? 'errors.network' : 'errors.generic');
    }
  }

  protected print(): void {
    const title = this.page.title;
    this.page.title = this.sheet()?.fileName ?? title;
    this.page.defaultView?.print();
    this.page.title = title;
  }
}
