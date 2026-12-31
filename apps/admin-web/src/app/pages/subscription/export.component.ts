import { ChangeDetectionStrategy, Component, DOCUMENT, inject, signal } from '@angular/core';
import type { ExportsView } from '@webshopify-one/contracts';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';

/** All the shop's data to take away (ADR-045): for the owner, at any time, also when the account has run out. */
@Component({
  selector: 'ws-export',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ws-card ws-stack" aria-labelledby="export-title" data-testid="export">
      <h2 id="export-title">{{ t('export.title') }}</h2>
      <p>{{ t('export.what') }}</p>
      <div class="ws-banner ws-banner--warn">{{ t('export.care') }}</div>
      <div class="ws-row"><button type="button" class="ws-btn ws-btn--secondary" [disabled]="busy()" (click)="take()">{{ t('export.take') }}</button> <span role="status">@if (told(); as n) { <span [class.ws-error]="n.error" data-testid="export-told">{{ n.text }}</span> }</span></div>
      @if (last().length) {
        <div><strong class="ws-help">{{ t('export.last') }}</strong>
          <ul class="ws-help">@for (l of last(); track l.at) { <li><span class="num">{{ when(l.at) }}</span> · {{ l.by }}@if (!l.whole) { · {{ t('export.broken') }} }</li> }</ul></div>
      }
    </section>
  `,
  styles: `
    h2 { margin: 0; font-size: 18px; line-height: 26px; }
    p, ul { margin: 0; }
    ul { padding-left: var(--space-5); }
  `,
})
export class ExportComponent {
  private readonly api = inject(ApiService);
  private readonly i18n = inject(I18nService);
  private readonly page = inject(DOCUMENT);
  protected readonly last = signal<ExportsView['last']>([]);
  protected readonly busy = signal(false);
  protected readonly told = signal<{ error: boolean; text: string } | null>(null);
  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected when = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hourCycle: 'h23', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(/\//g, '-');

  constructor() {
    void this.look();
  }

  private look(): Promise<void> {
    return this.api.get<ExportsView>('/exports').then(({ last }) => this.last.set(last), () => undefined);
  }

  protected async take(): Promise<void> {
    this.busy.set(true);
    this.told.set(null);
    try {
      const { ticket } = await this.api.post<{ ticket: string }>('/exports');
      // A form, so that the browser saves the file as it comes; into a frame of its own, so that a refusal does not replace this page.
      const frame = Object.assign(this.page.createElement('iframe'), { name: 'ws-export', hidden: true, title: '' });
      const form = Object.assign(this.page.createElement('form'), { method: 'post', action: '/api/v1/exports/file', target: 'ws-export', hidden: true });
      form.append(Object.assign(this.page.createElement('input'), { type: 'hidden', name: 'ticket', value: ticket }));
      this.page.querySelector('iframe[name=ws-export]')?.remove();
      this.page.body.append(frame, form);
      form.submit();
      form.remove();
      this.told.set({ error: false, text: this.t('export.started') });
      setTimeout(() => void this.look(), 4_000);
    } catch (e) {
      const known = e instanceof ApiError ? { EXPORT_RUNNING: 'export.running', EXPORT_BUSY: 'export.busy' }[e.code ?? ''] : undefined;
      this.told.set({ error: true, text: this.t(known ?? (e instanceof ApiError && e.status === 403 ? 'errors.forbidden' : e instanceof ApiError && e.status === 0 ? 'errors.network' : 'errors.generic')) });
    } finally {
      this.busy.set(false);
    }
  }
}
