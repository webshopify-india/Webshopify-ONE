import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';
import { afterEntryUrl } from '../../core/intent';
import { SessionStore } from '../../core/session.store';
import { publicPath } from '../../core/site';

interface OtpRequested {
  challengeId: string;
  expiresAt: string;
  channel: string;
  devCode?: string;
}

@Component({
  selector: 'ws-sign-in-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="auth">
      <section class="auth__panel">
        <header class="auth__brand">
          <a class="auth__wordmark" [routerLink]="homePath()">{{ t('app.name') }}</a>
          <button type="button" class="ws-btn ws-btn--ghost" (click)="i18n.toggle()" [attr.aria-label]="t('common.language')">
            {{ t('common.languageToggle') }}
          </button>
        </header>

        <h1 class="auth__title">{{ t('signIn.title') }}</h1>
        <p class="auth__subtitle">{{ t('signIn.subtitle') }}</p>

        @if (step() === 'phone') {
          <form class="ws-stack" (submit)="requestCode($event)">
            <div class="ws-field">
              <label class="ws-label" for="phone">{{ t('signIn.phone') }}</label>
              <input
                id="phone"
                class="ws-input num"
                type="tel"
                inputmode="numeric"
                autocomplete="tel"
                maxlength="10"
                [value]="phone()"
                (input)="phone.set(digits($event))"
                [attr.aria-invalid]="error() ? 'true' : null"
                [attr.aria-describedby]="error() ? 'phone-error' : 'phone-help'"
              />
              @if (error()) {
                <span id="phone-error" class="ws-error">{{ error() }}</span>
              } @else {
                <span id="phone-help" class="ws-help">{{ t('signIn.phoneHelp') }}</span>
              }
            </div>
            <button type="submit" class="ws-btn ws-btn--primary ws-btn--lg" [disabled]="busy()">
              {{ busy() ? t('common.loading') : t('signIn.sendCode') }}
            </button>
          </form>
        } @else {
          <form class="ws-stack" (submit)="verify($event)">
            <div class="ws-field">
              <label class="ws-label" for="code">{{ t('signIn.code') }}</label>
              <input
                id="code"
                class="ws-input num auth__code"
                type="text"
                inputmode="numeric"
                autocomplete="one-time-code"
                maxlength="6"
                [value]="code()"
                (input)="code.set(digits($event))"
                [attr.aria-invalid]="error() ? 'true' : null"
              />
              @if (error()) {
                <span class="ws-error">{{ error() }}</span>
              } @else {
                <span class="ws-help">{{ t('signIn.codeHelp') }}</span>
              }
              @if (devCode()) {
                <span class="ws-banner ws-banner--info">{{ t('signIn.devCode', { code: devCode()! }) }}</span>
              }
            </div>
            <button type="submit" class="ws-btn ws-btn--primary ws-btn--lg" [disabled]="busy()">
              {{ busy() ? t('common.loading') : t('signIn.verify') }}
            </button>
            <button type="button" class="ws-btn ws-btn--ghost" (click)="reset()">{{ t('signIn.changePhone') }}</button>
          </form>
        }
        <p class="auth__new">{{ t('signIn.newHere') }} <a routerLink="/start">{{ t('signIn.createAccount') }}</a></p>
        <p class="auth__footer">{{ t('app.by') }}</p>
      </section>
    </main>
  `,
  styles: `
    .auth { min-height: 100vh; display: grid; place-items: center; padding: var(--space-6); background: var(--surface-2); }
    .auth__panel { width: min(440px, 100%); display: flex; flex-direction: column; gap: var(--space-4); padding: var(--space-8); background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-lg); }
    .auth__brand { display: flex; align-items: center; justify-content: space-between; }
    .auth__wordmark { font-weight: 700; color: var(--brand-600); text-decoration: none; }
    .auth__new { font-size: 14px; line-height: 20px; color: var(--ink-muted); }
    .auth__title { font-size: 28px; line-height: 36px; font-weight: 600; }
    .auth__subtitle { color: var(--ink-muted); }
    .auth__code { font-size: 24px; letter-spacing: 0.3em; text-align: center; }
    .auth__footer { font-size: 13px; line-height: 18px; color: var(--ink-subtle); }
  `,
})
export class SignInPage {
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly session = inject(SessionStore);
  private readonly router = inject(Router);
  /** The introduction in the language on screen. */
  protected readonly homePath = computed(() => publicPath('home', this.i18n.lang()));

  protected readonly step = signal<'phone' | 'code'>('phone');
  protected readonly phone = signal('');
  protected readonly code = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly devCode = signal<string | null>(null);
  private challengeId: string | null = null;

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);

  protected digits(event: Event): string {
    return (event.target as HTMLInputElement).value.replace(/[^0-9]/g, '');
  }

  protected async requestCode(event: Event): Promise<void> {
    event.preventDefault();
    if (!/^[6-9][0-9]{9}$/.test(this.phone())) {
      this.error.set(this.t('signIn.errorPhone'));
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const requested = await this.api.post<OtpRequested>('/auth/otp/request', { phone: this.phone() });
      this.challengeId = requested.challengeId;
      this.devCode.set(requested.devCode ?? null);
      this.code.set('');
      this.step.set('code');
    } catch (error) {
      this.error.set(this.messageFor(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected async verify(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.challengeId) return;
    if (!/^[0-9]{6}$/.test(this.code())) {
      this.error.set(this.t('signIn.errorCode'));
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      // A new account starts in the language the person is using right now.
      await this.api.post('/auth/otp/verify', { challengeId: this.challengeId, code: this.code(), preferredLanguage: this.i18n.lang() });
      const signedIn = await this.session.load();
      if (!signedIn) throw new ApiError(401, 'not signed in');
      await this.router.navigateByUrl(this.session.memberships().length ? afterEntryUrl() : '/setup');
    } catch (error) {
      this.error.set(this.messageFor(error, 'code'));
    } finally {
      this.busy.set(false);
    }
  }

  protected reset(): void {
    this.step.set('phone');
    this.code.set('');
    this.error.set(null);
    this.devCode.set(null);
    this.challengeId = null;
  }

  private messageFor(error: unknown, stage: 'phone' | 'code' = 'phone'): string {
    if (error instanceof ApiError) {
      if (error.status === 429) return this.t('signIn.tooMany');
      if (error.status === 401) return this.t('signIn.errorCode');
      if (error.status === 400) return stage === 'phone' ? this.t('signIn.errorPhone') : this.t('signIn.errorCode');
      if (error.status === 0) return this.t('errors.network');
    }
    return this.t('errors.generic');
  }
}
