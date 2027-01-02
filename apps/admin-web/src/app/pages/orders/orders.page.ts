import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, OnInit, inject, signal } from '@angular/core';
import type { SiteOrder, SiteOrderStatus, SiteOrders } from '@webshopify-one/contracts';
import { formatInr } from '@webshopify-one/i18n';
import { RouterLink } from '@angular/router';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';

const AGAIN_MS = 30_000;
const when = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hourCycle: 'h23', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
/** What can be done with an order next. */
const NEXT: Record<SiteOrderStatus, readonly SiteOrderStatus[]> = { new: ['accepted', 'declined'], accepted: ['ready', 'done', 'declined'], ready: ['done', 'declined'], done: [], declined: [], cancelled: [] };

/** Orders of the shop's website (ADR-055): fetched and paid at the shop, billed at the counter like any sale. */
@Component({
  selector: 'ws-orders-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    <div class="ws-page">
      <header>
        <h1 class="ws-page-title">{{ t('orders.title') }}</h1>
        <p class="ws-page-subtitle">{{ t('orders.subtitle') }}</p>
      </header>
      @if (notice(); as n) { <div class="ws-banner" role="alert" [class.ws-banner--error]="true">{{ n }}</div> }
      @if (data(); as d) {
        <section class="ws-card ws-stack">
          <p data-testid="orders-open"><strong>{{ t(d.open ? 'orders.isOpen' : 'orders.isShut') }}</strong></p>
          @if (manages()) {
            <p class="ws-help">{{ t('orders.openHelp') }}</p>
            @if (d.owed === null) { <p data-testid="orders-owed">{{ t('orders.publishFirst') }} <a routerLink="/app/website">{{ t('nav.website') }}</a></p> }
            @else if (d.owed.length) { <p data-testid="orders-owed">{{ t('orders.owed', { what: owed(d.owed) }) }} <a routerLink="/app/website">{{ t('nav.website') }}</a></p> }
            <div><button type="button" class="ws-btn" [class.ws-btn--primary]="!d.open" [class.ws-btn--secondary]="d.open" [disabled]="busy() || (!d.open && d.owed?.length !== 0)" (click)="setOpen(!d.open)">{{ t(d.open ? 'orders.shut' : 'orders.open') }}</button></div>
          }
        </section>
        <div class="ws-row" role="group" [attr.aria-label]="t('orders.which')">
          <button type="button" class="ws-btn ws-btn--secondary" [attr.aria-pressed]="!closed()" (click)="which(false)">{{ t('orders.current') }}</button>
          <button type="button" class="ws-btn ws-btn--secondary" [attr.aria-pressed]="closed()" (click)="which(true)">{{ t('orders.finished') }}</button>
        </div>
        @for (o of d.orders; track o.id) {
          <article class="ws-card ws-stack" data-testid="order" [attr.aria-label]="t('orders.number', { n: o.number })">
            <div class="ws-row ws-row--between">
              <h2>{{ t('orders.number', { n: o.number }) }}</h2>
              <span class="ws-pill" [class.ws-pill--brand]="o.status === 'new'" [class.ws-pill--online]="o.status === 'ready'" [class.ws-pill--muted]="o.status !== 'new' && o.status !== 'ready'">{{ t('orders.status.' + o.status) }}</span>
            </div>
            <p class="ws-help num">{{ time(o.createdAt) }}</p>
            @if (o.name) {
              <p><strong>{{ o.name }}</strong> · <a class="num" [href]="'tel:+91' + o.phone">{{ o.phone }}</a> · <a [href]="'https://wa.me/91' + o.phone" target="_blank" rel="noopener">WhatsApp</a></p>
            } @else { <p class="ws-help">{{ t('orders.forgotten') }}</p> }
            @if (o.note) { <p class="note">{{ o.note }}</p> }
            <table class="ws-table">
              <thead class="visually-hidden"><tr><th scope="col">{{ t('orders.item') }}</th><th scope="col">{{ t('orders.qty') }}</th><th scope="col">{{ t('orders.amount') }}</th></tr></thead>
              <tbody>
                @for (l of o.lines; track $index) { <tr><td>{{ ta() ? l.nameTa || l.name : l.name }}</td><td class="is-numeric num">{{ l.qty }} {{ ta() ? l.unitTa || l.unit : l.unit }}</td><td class="is-numeric num">{{ inr(l.total) }}</td></tr> }
              </tbody>
              <tfoot><tr><th scope="row" colspan="2">{{ t('orders.total') }}</th><td class="is-numeric num"><strong>{{ inr(o.total) }}</strong></td></tr></tfoot>
            </table>
            <div class="ws-row">
              @for (s of next(o); track s) { <button type="button" class="ws-btn" [class.ws-btn--primary]="$first" [class.ws-btn--ghost]="!$first" [disabled]="busy()" (click)="move(o, s)">{{ t('orders.do.' + s) }}</button> }
            </div>
          </article>
        } @empty { <p class="ws-help">{{ t('orders.none') }}</p> }
      } @else if (!notice()) { <p class="ws-help">{{ t('common.loading') }}</p> }
    </div>
  `,
  styles: `
    h2 { margin: 0; font-size: 18px; line-height: 26px; }
    p { margin: 0; overflow-wrap: anywhere; }
    .note { padding-left: var(--space-3); border-left: 3px solid var(--brand-100); }
    [aria-pressed='true'] { background: var(--brand-50); border-color: var(--brand-600); color: var(--brand-800); }
  `,
})
export class OrdersPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly session = inject(SessionStore);
  private readonly page = inject(DOCUMENT);
  private readonly gone = inject(DestroyRef);
  protected readonly i18n = inject(I18nService);
  protected readonly data = signal<SiteOrders | null>(null);
  protected readonly closed = signal(false);
  protected readonly busy = signal(false);
  protected readonly notice = signal<string | null>(null);

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = formatInr;
  protected ta = () => this.i18n.lang() === 'ta';
  protected time = (at: string) => when.format(new Date(at));
  protected next = (o: SiteOrder) => NEXT[o.status];
  protected owed = (fields: readonly string[]) => fields.map((f) => this.t(f === 'address' ? 'website.placeEn' : `website.${f}`)).join(', ');
  protected manages = () => ['owner', 'manager'].includes(this.session.selected()?.role ?? '');

  ngOnInit(): void {
    void this.load();
    const every = setInterval(() => void (this.busy() || this.page.hidden ? undefined : this.load()), AGAIN_MS);
    this.gone.onDestroy(() => clearInterval(every));
  }

  protected which(closed: boolean): void {
    this.closed.set(closed);
    void this.load();
  }

  protected setOpen(open: boolean): void {
    void this.change(() => this.api.post<SiteOrders>('/site/orders/open', { open }));
  }

  protected move(o: SiteOrder, status: SiteOrderStatus): void {
    void this.change(() => this.api.post<SiteOrders>(`/site/orders/${o.id}/${status}`));
  }

  private async load(): Promise<void> {
    const closed = this.closed();
    try {
      const found = await this.api.get<SiteOrders>(`/site/orders${closed ? '?closed=1' : ''}`);
      if (closed !== this.closed()) return;
      this.data.set(found);
      this.notice.set(null);
    } catch (error) {
      // What stood there stays; it is tried again.
      this.notice.set(this.said(error));
    }
  }

  private async change(work: () => Promise<SiteOrders>): Promise<void> {
    this.busy.set(true);
    try {
      const found = await work();
      this.closed.set(false);
      this.data.set(found);
      this.notice.set(null);
    } catch (error) {
      await this.load();
      this.notice.set(this.said(error));
    } finally {
      this.busy.set(false);
    }
  }

  private said(error: unknown): string {
    if (!(error instanceof ApiError)) return this.t('errors.generic');
    if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
    if (error.code === 'ORDER_MOVED_ON') return this.t('orders.movedOn');
    if (error.code === 'SITE_ABOUT_MISSING') return this.t('orders.publishFirst');
    if (error.code === 'SITE_NOT_READY') return this.t('website.error.SITE_NOT_READY');
    return this.t(error.status === 0 ? 'errors.network' : 'errors.generic');
  }
}
