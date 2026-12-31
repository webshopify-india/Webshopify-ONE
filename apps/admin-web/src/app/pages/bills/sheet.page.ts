import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { Sale, SharedLink, Sheet } from '@webshopify-one/contracts';
import { adminDictionaries, translate } from '@webshopify-one/i18n';
import { InvoiceSheetComponent } from '@webshopify-one/ui/invoice-sheet';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';

/**
 * A bill or credit note on A4 (ADR-037): printed, or saved as a PDF from the browser's own print window, and sent as a link.
 * The link is made when it is asked for, works for as long as the shop says, and can be ended.
 */
@Component({
  selector: 'ws-sheet-page',
  imports: [RouterLink, InvoiceSheetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <div class="no-print ws-stack">
        <a class="ws-btn ws-btn--ghost back" [routerLink]="credit() ? '/app/bills' : ['/app/bills', id]">← {{ t('bills.back') }}</a>
        @if (error(); as e) { <div class="ws-banner ws-banner--error" role="alert">{{ e }}</div> }
        @if (sheet(); as s) {
          <div class="ws-row controls">
            <div class="ws-field"><label class="ws-label" for="s-lang">{{ t('sheet.language') }}</label><select id="s-lang" class="ws-select" (change)="speak($any($event.target).value)"><option value="ta" [selected]="s.lang === 'ta'">தமிழ்</option><option value="en" [selected]="s.lang === 'en'">English</option></select></div>
            @if (s.copies.length) { <div class="ws-field"><label class="ws-label" for="s-copies">{{ t('sheet.copies') }}</label><select id="s-copies" class="ws-select" (change)="copies.set(+$any($event.target).value)"><option value="1" selected>{{ t('sheet.one') }}</option><option value="3">{{ t('sheet.three') }}</option></select></div> }
            <button type="button" class="ws-btn ws-btn--primary" (click)="print()">{{ t('sheet.print') }}</button>
            @if (!credit()) { <button type="button" class="ws-btn ws-btn--secondary" [disabled]="busy()" (click)="share()">{{ t('sheet.share') }}</button> }
          </div>
          <p class="ws-help">{{ t('sheet.printHelp') }}</p>
          @if (link(); as l) {
            <section class="ws-card ws-stack" data-testid="link">
              <label class="ws-label" for="s-link">{{ t('sheet.link', { day: day(l.expiresAt) }) }}</label>
              <input id="s-link" class="ws-input" readonly [value]="address()" (focus)="$any($event.target).select()" />
              <p class="ws-help">{{ t('sheet.linkHelp') }}</p>
              <div class="ws-row">
                <a class="ws-btn ws-btn--primary" [href]="whatsapp()" target="_blank" rel="noopener noreferrer" data-testid="whatsapp">{{ t('sheet.whatsapp') }}</a>
                <button type="button" class="ws-btn ws-btn--secondary" (click)="copy()">{{ t(copied() ? 'sheet.copied' : 'sheet.copy') }}</button>
                <button type="button" class="ws-btn ws-btn--ghost" [disabled]="busy()" (click)="end()">{{ t('sheet.end') }}</button>
              </div>
            </section>
          }
          <div role="status">@if (told(); as n) { <div class="ws-banner ws-banner--success">{{ n }}</div> }</div>
        }
      </div>
      @if (sheet(); as s) { <ws-invoice-sheet [sheet]="s" [marks]="s.copies.slice(0, copies())" /> }
    </div>
  `,
  styles: `.back { align-self: flex-start; } .controls { align-items: flex-end; } .controls .ws-field { min-width: 0; max-width: 100%; } .controls .ws-select { max-width: 100%; }`,
})
export class SheetPage implements OnInit {
  private readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly page = inject(DOCUMENT);
  protected readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  protected readonly sheet = signal<Sheet | null>(null);
  protected readonly credit = signal(false);
  protected readonly copies = signal(1);
  protected readonly link = signal<SharedLink | null>(null);
  protected readonly copied = signal(false);
  protected readonly busy = signal(false);
  protected readonly told = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  private phone: string | null = null;
  protected readonly address = computed(() => `${this.page.defaultView?.location.origin ?? ''}${this.link()?.path ?? ''}`);
  /** To the customer whose account the bill is on; for others WhatsApp asks whom. */
  protected readonly whatsapp = computed(() => {
    const s = this.sheet();
    const text = translate(adminDictionaries, s?.lang ?? 'en', 'sheet.message', { shop: s?.shop.name ?? '', number: s?.number ?? '', link: this.address() });
    return `https://wa.me/${this.phone ? `91${this.phone}` : ''}?text=${encodeURIComponent(text)}`;
  });

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected day = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata' }).format(new Date(iso)).replace(/\//g, '-');

  async ngOnInit(): Promise<void> {
    await this.speak(this.i18n.lang());
    // A credit note has no page of its own and no link. Of a bill, whose account it is on.
    const bill = await this.api.get<Sale>(`/sales/bills/${encodeURIComponent(this.id)}`).catch(() => null);
    this.credit.set(!bill);
    if (bill?.customer) this.phone = (await this.api.get<{ phone: string | null }>(`/customers/${bill.customer.id}`).catch(() => null))?.phone ?? null;
  }

  protected speak(lang: 'ta' | 'en'): Promise<void> {
    return this.run(async () => this.sheet.set(await this.api.get<Sheet>(`/sales/sheets/${encodeURIComponent(this.id)}?lang=${lang}`)));
  }

  protected print(): void {
    // The browser proposes the page's title as the name of a PDF.
    const title = this.page.title;
    this.page.title = this.sheet()?.fileName ?? title;
    this.page.defaultView?.print();
    this.page.title = title;
  }

  protected share(): Promise<void> {
    return this.run(async () => {
      this.copied.set(false);
      this.link.set(await this.api.post<SharedLink>(`/sales/bills/${encodeURIComponent(this.id)}/share`));
    });
  }

  protected async copy(): Promise<void> {
    await this.page.defaultView?.navigator.clipboard.writeText(this.address()).then(() => this.copied.set(true), () => this.page.getElementById('s-link')?.focus());
  }

  protected end(): Promise<void> {
    return this.run(async () => {
      await this.api.post(`/sales/bills/${encodeURIComponent(this.id)}/unshare`);
      this.link.set(null);
      this.told.set(this.t('sheet.ended'));
    });
  }

  private async run(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.told.set(null);
    try {
      await work();
    } catch (error) {
      const e = error instanceof ApiError ? error : null;
      this.error.set(this.t(e?.status === 404 || e?.status === 400 ? 'bills.notFound' : e?.code === 'ACCOUNT_READ_ONLY' ? 'account.readOnlyAction' : e?.status === 403 ? 'errors.forbidden' : e?.status === 0 ? 'errors.network' : 'errors.generic'));
    } finally {
      this.busy.set(false);
    }
  }
}
