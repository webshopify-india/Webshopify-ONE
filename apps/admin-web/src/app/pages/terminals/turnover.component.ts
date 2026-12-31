import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { TurnoverView } from '@webshopify-one/contracts';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';

/** One question to the owner of a shop under regular GST, once a year (ADR-044): how the turnover stands to five crore. */
@Component({
  selector: 'ws-turnover',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (view(); as v) {
      @if (v.asked) {
        <form class="ws-card ws-stack" id="turnover" (submit)="save($event)" data-testid="turnover">
          <h2>{{ t('turnover.title') }}</h2>
          @if (v.band && v.due) { <div class="ws-banner ws-banner--warn">{{ t('turnover.old', { year: v.answeredFor ?? '' }) }}</div> }
          <fieldset aria-describedby="turnover-why">
            <legend>{{ t('turnover.ask') }}</legend>
            @for (b of bands; track b) { <label class="ws-row"><input type="radio" name="turnover" [value]="b" [checked]="chosen() === b" (change)="chosen.set(b); told.set(null)" /> <span>{{ t('turnover.' + b, { year: v.lastYear }) }}</span></label> }
          </fieldset>
          <p id="turnover-why" class="ws-help">{{ t('turnover.why') }}</p>
          @if (chosen() === 'before' || chosen() === 'last') { <div class="ws-banner ws-banner--warn" data-testid="e-invoice">{{ t('turnover.eInvoice') }}</div> }
          @if (v.band && v.shortHsn) { <p class="ws-help" data-testid="short-hsn">{{ t('turnover.short', { count: v.shortHsn, digits: v.band === 'last' ? 6 : 4 }) }} <a routerLink="/app/products">{{ t('nav.products') }}</a></p> }
          <div class="ws-row"><button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy()">{{ t('turnover.save') }}</button> <span role="status">@if (told(); as n) { <span [class.ws-error]="n.error" data-testid="turnover-told">{{ n.text }}</span> }</span></div>
        </form>
      }
    }
  `,
  styles: `
    h2 { margin: 0; font-size: 18px; line-height: 26px; }
    fieldset { margin: 0; padding: 0; border: 0; }
    legend { padding: 0 0 var(--space-2); font-weight: 600; }
    label { flex-wrap: nowrap; min-height: 44px; cursor: pointer; }
    input { flex: none; width: 20px; height: 20px; }
  `,
})
export class TurnoverComponent {
  private readonly api = inject(ApiService);
  private readonly i18n = inject(I18nService);
  protected readonly bands = ['never', 'before', 'last'] as const;
  protected readonly view = signal<TurnoverView | null>(null);
  protected readonly chosen = signal<TurnoverView['band']>(null);
  protected readonly busy = signal(false);
  protected readonly told = signal<{ error: boolean; text: string } | null>(null);

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);

  constructor() {
    void this.api.get<TurnoverView>('/organisations/turnover').then((v) => this.show(v), () => undefined);
  }

  private show(v: TurnoverView): void {
    this.view.set(v);
    // Last year's answer is not this year's: it is chosen anew.
    this.chosen.set(v.due ? null : v.band);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const band = this.chosen();
    if (!band) return this.told.set({ error: true, text: this.t('turnover.choose') });
    this.busy.set(true);
    try {
      this.show(await this.api.put<TurnoverView>('/organisations/turnover', { band }));
      this.told.set({ error: false, text: this.t('turnover.saved') });
    } catch (e) {
      this.told.set({ error: true, text: this.t(e instanceof ApiError && e.code === 'ACCOUNT_READ_ONLY' ? 'account.readOnlyAction' : e instanceof ApiError && e.status === 403 ? 'errors.forbidden' : e instanceof ApiError && e.status === 0 ? 'errors.network' : 'errors.generic') });
    } finally {
      this.busy.set(false);
    }
  }
}
