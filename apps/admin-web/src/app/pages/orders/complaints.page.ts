import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import type { SiteComplaint, SiteComplaints } from '@webshopify-one/contracts';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';

const when = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hourCycle: 'h23', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Complaints from the shop's website (ADR-061): looked at within 48 hours, answered within a month. */
@Component({
  selector: 'ws-complaints-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header>
        <h1 class="ws-page-title">{{ t('complaints.title') }}</h1>
        <p class="ws-page-subtitle">{{ t('complaints.subtitle') }}</p>
      </header>
      @if (notice(); as n) { <div class="ws-banner ws-banner--error" role="alert">{{ n }}</div> }
      <div class="ws-row" role="group" [attr.aria-label]="t('complaints.which')">
        <button type="button" class="ws-btn ws-btn--secondary" [attr.aria-pressed]="!closed()" (click)="which(false)">{{ t('complaints.current') }}</button>
        <button type="button" class="ws-btn ws-btn--secondary" [attr.aria-pressed]="closed()" (click)="which(true)">{{ t('complaints.answered') }}</button>
      </div>
      @if (data(); as all) {
        @for (c of all; track c.id) {
          <article class="ws-card ws-stack" data-testid="complaint" [attr.aria-label]="t('complaints.number', { n: c.number })">
            <div class="ws-row ws-row--between">
              <h2>{{ t('complaints.number', { n: c.number }) }}</h2>
              <span class="ws-pill" [class.ws-pill--brand]="!c.seenAt" [class.ws-pill--muted]="c.closedAt !== null">{{ t(c.closedAt ? 'complaints.isAnswered' : c.seenAt ? 'complaints.isSeen' : 'complaints.isNew') }}</span>
            </div>
            <p class="ws-help num">{{ time(c.createdAt) }}@if (c.order) { · {{ t('orders.number', { n: c.order }) }} }</p>
            @if (!c.closedAt) { <p [class.late]="c.late">{{ t(c.seenAt ? 'complaints.answerBy' : 'complaints.seeBy', { when: time(c.seenAt ? c.answerBy : c.seeBy) }) }}</p> }
            @if (c.name) {
              <p><strong>{{ c.name }}</strong> · <a class="num" [href]="'tel:+91' + c.phone">{{ c.phone }}</a></p>
              <p class="said">{{ c.message }}</p>
            } @else { <p class="ws-help">{{ t('complaints.forgotten') }}</p> }
            @if (c.answer) { <p><strong>{{ t('complaints.yourAnswer') }}</strong></p><p class="said">{{ c.answer }}</p> }
            @if (!c.closedAt) {
              @if (!c.seenAt) { <div><button type="button" class="ws-btn ws-btn--secondary" [disabled]="busy()" (click)="seen(c)">{{ t('complaints.markSeen') }}</button></div> }
              <form class="ws-stack" novalidate (submit)="answer($event, c)">
                <div class="ws-field">
                  <label class="ws-label" [attr.for]="'c-' + c.id">{{ t('complaints.yourAnswer') }}</label>
                  <textarea class="ws-input" rows="4" maxlength="1000" [id]="'c-' + c.id" [attr.aria-describedby]="'c-help-' + c.id"></textarea>
                  <span class="ws-help" [id]="'c-help-' + c.id">{{ t('complaints.answerHelp') }}</span>
                </div>
                <div><button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy()">{{ t('complaints.send') }}</button></div>
              </form>
            }
          </article>
        } @empty { <p class="ws-help">{{ t('complaints.none') }}</p> }
      } @else if (!notice()) { <p class="ws-help">{{ t('common.loading') }}</p> }
    </div>
  `,
  styles: `
    h2 { margin: 0; font-size: 18px; line-height: 26px; }
    p { margin: 0; overflow-wrap: anywhere; }
    textarea { min-height: 88px; padding-block: var(--space-2); resize: vertical; }
    .said { padding-left: var(--space-3); border-left: 3px solid var(--brand-100); white-space: pre-line; }
    .late { font-weight: 600; color: var(--red-600); }
    [aria-pressed='true'] { background: var(--brand-50); border-color: var(--brand-600); color: var(--brand-800); }
  `,
})
export class ComplaintsPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly i18n = inject(I18nService);
  protected readonly data = signal<SiteComplaint[] | null>(null);
  protected readonly closed = signal(false);
  protected readonly busy = signal(false);
  protected readonly notice = signal<string | null>(null);

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected time = (at: string) => when.format(new Date(at));

  ngOnInit(): void {
    void this.load();
  }

  protected which(closed: boolean): void {
    this.closed.set(closed);
    void this.load();
  }

  protected seen(c: SiteComplaint): void {
    void this.run(() => this.api.post<SiteComplaints>(`/site/complaints/${c.id}/seen`));
  }

  protected answer(event: Event, c: SiteComplaint): void {
    event.preventDefault();
    const words = ((event.target as HTMLFormElement).querySelector('textarea') as HTMLTextAreaElement).value.trim();
    if (!words) return this.notice.set(this.t('complaints.empty'));
    void this.run(() => this.api.post<SiteComplaints>(`/site/complaints/${c.id}/answer`, { answer: words }));
  }

  private load(): Promise<void> {
    const closed = this.closed();
    return this.run(() => this.api.get<SiteComplaints>(`/site/complaints${closed ? '?closed=1' : ''}`), () => closed === this.closed());
  }

  private async run(work: () => Promise<SiteComplaints>, still = () => true): Promise<void> {
    this.busy.set(true);
    try {
      const { complaints } = await work();
      if (!still()) return;
      this.data.set(complaints);
      this.notice.set(null);
    } catch (error) {
      this.notice.set(this.said(error));
    } finally {
      this.busy.set(false);
    }
  }

  private said(error: unknown): string {
    if (!(error instanceof ApiError)) return this.t('errors.generic');
    if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
    if (error.code === 'COMPLAINT_ANSWERED') return this.t('complaints.already');
    return this.t(error.status === 0 ? 'errors.network' : 'errors.generic');
  }
}
