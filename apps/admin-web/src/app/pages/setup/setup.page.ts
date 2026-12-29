import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';
import { afterEntryUrl } from '../../core/intent';
import { SessionStore } from '../../core/session.store';

type GstScheme = 'regular' | 'composition' | 'unregistered';

@Component({
  selector: 'ws-setup-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="setup">
      <section class="setup__panel">
        <header class="setup__brand">
          <span class="setup__wordmark">{{ t('app.name') }}</span>
          <div class="ws-row">
            <button type="button" class="ws-btn ws-btn--ghost" (click)="i18n.toggle()">{{ t('common.languageToggle') }}</button>
            <button type="button" class="ws-btn ws-btn--ghost" (click)="signOut()">{{ t('common.signOut') }}</button>
          </div>
        </header>
        <h1 class="setup__title">{{ t('setup.title') }}</h1>
        <p class="setup__subtitle">{{ t('setup.subtitle') }}</p>

        <form class="ws-stack" (submit)="submit($event)">
          <div class="ws-field">
            <label class="ws-label" for="ownerName">{{ t('setup.ownerName') }}</label>
            <input id="ownerName" class="ws-input" [value]="ownerName()" (input)="ownerName.set(value($event))" maxlength="120" />
            @if (fieldError('ownerName'); as e) { <span class="ws-error">{{ e }}</span> }
          </div>
          <div class="ws-field">
            <label class="ws-label" for="tradeNameTa">{{ t('setup.tradeNameTa') }}</label>
            <input id="tradeNameTa" class="ws-input" lang="ta" [value]="tradeNameTa()" (input)="tradeNameTa.set(value($event))" maxlength="120" />
          </div>
          <div class="ws-field">
            <label class="ws-label" for="tradeName">{{ t('setup.tradeName') }}</label>
            <input id="tradeName" class="ws-input" [value]="tradeName()" (input)="tradeName.set(value($event))" maxlength="120" required />
            @if (fieldError('tradeName'); as e) { <span class="ws-error">{{ e }}</span> }
          </div>
          <div class="ws-field">
            <label class="ws-label" for="legalName">{{ t('setup.legalName') }}</label>
            <input id="legalName" class="ws-input" [value]="legalName()" (input)="legalName.set(value($event))" maxlength="160" required />
            @if (fieldError('legalName'); as e) { <span class="ws-error">{{ e }}</span> }
          </div>
          <div class="ws-field">
            <label class="ws-label" for="gstScheme">{{ t('setup.gstScheme') }}</label>
            <select id="gstScheme" class="ws-select" [value]="gstScheme()" (change)="setGstScheme($event)">
              <option value="unregistered">{{ t('setup.gst.unregistered') }}</option>
              <option value="regular">{{ t('setup.gst.regular') }}</option>
              <option value="composition">{{ t('setup.gst.composition') }}</option>
            </select>
          </div>
          @if (gstScheme() !== 'unregistered') {
            <div class="ws-field">
              <label class="ws-label" for="gstin">{{ t('setup.gstin') }}</label>
              <input id="gstin" class="ws-input num" [value]="gstin()" (input)="gstin.set(value($event).toUpperCase())" maxlength="15" style="text-transform: uppercase" />
              @if (fieldError('gstin'); as e) { <span class="ws-error">{{ e }}</span> }
            </div>
          }
          <div class="setup__two">
            <div class="ws-field">
              <label class="ws-label" for="stateCode">{{ t('setup.stateCode') }}</label>
              <input id="stateCode" class="ws-input num" inputmode="numeric" maxlength="2" [value]="stateCode()" (input)="stateCode.set(value($event).replace(/[^0-9]/g, ''))" />
              @if (fieldError('stateCode'); as e) { <span class="ws-error">{{ e }}</span> } @else { <span class="ws-help">{{ t('setup.stateHelp') }}</span> }
            </div>
            <div class="ws-field">
              <label class="ws-label" for="language">{{ t('setup.language') }}</label>
              <select id="language" class="ws-select" [value]="language()" (change)="language.set(value($event) === 'en' ? 'en' : 'ta')">
                <option value="ta">தமிழ்</option>
                <option value="en">English</option>
              </select>
            </div>
          </div>
          @if (error()) { <div class="ws-banner ws-banner--error">{{ error() }}</div> }
          <button type="submit" class="ws-btn ws-btn--primary ws-btn--lg" [disabled]="busy()">
            {{ busy() ? t('common.loading') : t('setup.create') }}
          </button>
        </form>
      </section>
    </main>
  `,
  styles: `
    .setup { min-height: 100vh; display: grid; place-items: start center; padding: var(--space-6); }
    .setup__panel { width: min(560px, 100%); display: flex; flex-direction: column; gap: var(--space-4); padding: var(--space-8); background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-lg); }
    .setup__brand { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); flex-wrap: wrap; }
    .setup__wordmark { font-weight: 700; color: var(--brand-600); }
    .setup__title { font-size: 28px; line-height: 36px; font-weight: 600; }
    .setup__subtitle { color: var(--ink-muted); }
    .setup__two { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--space-4); }
  `,
})
export class SetupPage {
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly session = inject(SessionStore);
  private readonly router = inject(Router);

  protected readonly ownerName = signal(this.session.user()?.name ?? '');
  protected readonly tradeName = signal('');
  protected readonly tradeNameTa = signal('');
  protected readonly legalName = signal('');
  protected readonly gstScheme = signal<GstScheme>('unregistered');
  protected readonly gstin = signal('');
  protected readonly stateCode = signal('33');
  protected readonly language = signal<'ta' | 'en'>(this.i18n.lang());
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly fieldErrors = signal<Record<string, string>>({});

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected fieldError(field: string): string | null {
    return this.fieldErrors()[field] ?? null;
  }
  protected setGstScheme(event: Event): void {
    const v = this.value(event);
    this.gstScheme.set(v === 'regular' || v === 'composition' ? v : 'unregistered');
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    this.busy.set(true);
    this.error.set(null);
    this.fieldErrors.set({});
    try {
      const created = await this.api.post<{ organisation: { id: string } }>('/organisations', {
        legalName: this.legalName(),
        tradeName: this.tradeName(),
        tradeNameTa: this.tradeNameTa() || undefined,
        gstScheme: this.gstScheme(),
        gstin: this.gstScheme() === 'unregistered' ? undefined : this.gstin(),
        stateCode: this.stateCode(),
        defaultLanguage: this.language(),
        ownerName: this.ownerName() || undefined,
      });
      await this.session.load();
      this.session.select(created.organisation.id);
      // A new shop starts as a demo; someone who asked for a paid plan goes on to choose it.
      await this.router.navigateByUrl(afterEntryUrl());
    } catch (error) {
      if (error instanceof ApiError && error.errors.length) {
        this.fieldErrors.set(Object.fromEntries(error.errors.map((e) => [e.field, e.message])));
      } else {
        this.error.set(this.messageFor(error));
      }
    } finally {
      this.busy.set(false);
    }
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === 'DEMO_ALREADY_USED') return this.t('setup.error.demoUsed');
      if (error.code === 'SIGNUP_CLOSED') return this.t('setup.error.closed');
      if (error.status === 0) return this.t('errors.network');
    }
    return this.t('errors.generic');
  }

  protected async signOut(): Promise<void> {
    await this.session.signOut();
    await this.router.navigateByUrl('/sign-in');
  }
}
