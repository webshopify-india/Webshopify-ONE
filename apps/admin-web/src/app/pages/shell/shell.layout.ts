import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';

@Component({
  selector: 'ws-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="shell">
      <header class="shell__top">
        <a class="shell__wordmark" routerLink="/">{{ t('app.name') }}</a>
        <div class="shell__org">
          @if (session.memberships().length > 1) {
            <label class="visually-hidden" for="org">{{ t('org.switch') }}</label>
            <select id="org" class="ws-select" (change)="selectOrg($event)">
              @for (m of session.memberships(); track m.orgId) {
                <option [value]="m.orgId" [selected]="m.orgId === session.selectedOrgId()">{{ session.nameOf(m) }}</option>
              }
            </select>
          } @else if (session.selected(); as m) {
            <span class="shell__orgname">{{ session.nameOf(m) }}</span>
          } @else {
            <span class="shell__orgname">{{ t('org.none') }}</span>
          }
        </div>
        <div class="shell__actions">
          <button type="button" class="ws-btn ws-btn--ghost" (click)="i18n.toggle()" [attr.aria-label]="t('common.language')">{{ t('common.languageToggle') }}</button>
          <span class="shell__user">{{ session.user()?.name || session.user()?.phone }}</span>
          <button type="button" class="ws-btn ws-btn--secondary" (click)="signOut()">{{ t('common.signOut') }}</button>
        </div>
      </header>
      <div class="shell__body">
        <nav class="shell__nav" [attr.aria-label]="t('nav.dashboard')">
          <a routerLink="/" routerLinkActive="is-active" [routerLinkActiveOptions]="{ exact: true }">{{ t('nav.dashboard') }}</a>
          <a routerLink="/terminals" routerLinkActive="is-active">{{ t('nav.terminals') }}</a>
          @if (managesPeople()) {
            <a routerLink="/users" routerLinkActive="is-active">{{ t('nav.users') }}</a>
          }
          <a routerLink="/products" routerLinkActive="is-active">{{ t('nav.products') }}</a>
          <a routerLink="/stock" routerLinkActive="is-active">{{ t('nav.stock') }}</a>
          <span class="shell__nav-soon" aria-disabled="true">{{ t('nav.sales') }} <small>{{ t('nav.comingSoon') }}</small></span>
          <span class="shell__nav-soon" aria-disabled="true">{{ t('nav.customers') }} <small>{{ t('nav.comingSoon') }}</small></span>
          <span class="shell__nav-soon" aria-disabled="true">{{ t('nav.reports') }} <small>{{ t('nav.comingSoon') }}</small></span>
        </nav>
        <main class="shell__main">
          <router-outlet />
        </main>
      </div>
    </div>
  `,
  styles: `
    .shell { min-height: 100vh; display: flex; flex-direction: column; }
    .shell__top { display: flex; align-items: center; gap: var(--space-4); flex-wrap: wrap; min-height: 56px; padding: var(--space-2) var(--space-4); background: var(--surface); border-bottom: 1px solid var(--border); }
    .shell__wordmark { font-weight: 700; color: var(--brand-600); text-decoration: none; }
    .shell__org { flex: 1 1 200px; min-width: 0; }
    .shell__orgname { font-weight: 600; }
    .shell__actions { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
    .shell__user { font-size: 14px; line-height: 20px; color: var(--ink-muted); }
    .shell__body { flex: 1; display: flex; flex-wrap: wrap; }
    .shell__nav { flex: 0 0 var(--sidebar); display: flex; flex-direction: column; gap: 2px; padding: var(--space-4) var(--space-3); background: var(--surface); border-right: 1px solid var(--border); }
    .shell__nav a, .shell__nav-soon { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); min-height: 44px; padding: 0 var(--space-3); border-radius: var(--radius-md); color: var(--ink); text-decoration: none; font-weight: 500; }
    .shell__nav a:hover { background: var(--surface-3); }
    .shell__nav a.is-active { background: var(--brand-50); color: var(--brand-800); font-weight: 600; }
    .shell__nav-soon { color: var(--ink-subtle); }
    .shell__nav-soon small { font-size: 12px; line-height: 16px; color: var(--ink-subtle); }
    .shell__main { flex: 999 1 560px; min-width: 0; padding: var(--space-6) var(--space-6) var(--space-12); }
    @media (max-width: 760px) {
      .shell__nav { flex: 1 1 100%; flex-direction: row; overflow-x: auto; border-right: 0; border-bottom: 1px solid var(--border); padding: var(--space-2) var(--space-3); }
      .shell__nav-soon { display: none; }
      .shell__main { flex: 1 1 100%; max-width: 100%; padding: var(--space-4); }
    }
  `,
})
export class ShellLayout {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(SessionStore);
  private readonly router = inject(Router);
  /** Owners and managers see People; the API enforces the same rule. */
  protected readonly managesPeople = computed(() => ['owner', 'manager'].includes(this.session.selected()?.role ?? ''));

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);

  protected selectOrg(event: Event): void {
    this.session.select((event.target as HTMLSelectElement).value);
    this.router.navigateByUrl('/');
  }

  protected async signOut(): Promise<void> {
    await this.session.signOut();
    await this.router.navigateByUrl('/sign-in');
  }
}
