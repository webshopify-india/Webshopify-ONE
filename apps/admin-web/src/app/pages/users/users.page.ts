import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';

type Role = 'owner' | 'manager' | 'cashier' | 'accountant' | 'staff';
const ROLES: Role[] = ['owner', 'manager', 'cashier', 'accountant', 'staff'];
const RANK: Record<Role, number> = { owner: 4, manager: 3, accountant: 2, cashier: 2, staff: 1 };

interface Branch {
  id: string;
  name: string;
  nameTa: string | null;
}
interface Person {
  membershipId: string;
  userId: string;
  name: string;
  phone: string | null;
  role: Role;
  branchScope: string[];
  status: 'active' | 'suspended';
  pinSet: boolean;
  pinLockedUntil: string | null;
}

@Component({
  selector: 'ws-users-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header class="ws-row ws-row--between">
        <div>
          <h1 class="ws-page-title">{{ t('users.title') }}</h1>
          <p class="ws-page-subtitle">{{ t('users.subtitle') }}</p>
        </div>
        <button type="button" class="ws-btn ws-btn--primary" (click)="adding.set(true)" [disabled]="adding()">{{ t('users.add') }}</button>
      </header>

      @if (notice(); as n) {
        <div class="ws-banner" [class.ws-banner--error]="n.kind === 'error'" [class.ws-banner--success]="n.kind === 'success'">{{ n.text }}</div>
      }

      @if (pinShown(); as p) {
        <section class="ws-card ws-card--dark pin-card">
          <div>
            <span class="pin-card__label">{{ t('users.pin') }} · {{ p.name }}</span>
            <div class="pin-card__code num">{{ p.pin }}</div>
            <p class="pin-card__help">{{ t('users.pinShownOnce', { name: p.name }) }}</p>
          </div>
          <button type="button" class="ws-btn ws-btn--ghost pin-card__close" (click)="pinShown.set(null)">{{ t('common.close') }}</button>
        </section>
      }

      @if (adding()) {
        <form class="ws-card ws-stack" (submit)="invite($event)">
          <div class="ws-grid">
            <div class="ws-field">
              <label class="ws-label" for="person-name">{{ t('users.name') }}</label>
              <input id="person-name" class="ws-input" [value]="name()" (input)="name.set(value($event))" maxlength="120" required />
              @if (fieldError('name'); as e) { <span class="ws-error">{{ e }}</span> }
            </div>
            <div class="ws-field">
              <label class="ws-label" for="person-phone">{{ t('users.phone') }}</label>
              <input id="person-phone" class="ws-input num" type="tel" inputmode="numeric" maxlength="10" [value]="phone()" (input)="phone.set(value($event).replace(/[^0-9]/g, ''))" required />
              @if (fieldError('phone'); as e) { <span class="ws-error">{{ e }}</span> }
            </div>
            <div class="ws-field">
              <label class="ws-label" for="person-role">{{ t('users.role') }}</label>
              <select id="person-role" class="ws-select" (change)="role.set(asRole(value($event)))">
                @for (r of assignable(); track r) {
                  <option [value]="r" [selected]="r === role()">{{ t('role.' + r) }}</option>
                }
              </select>
            </div>
          </div>
          @if (branches().length > 1) {
            <fieldset class="scope">
              <legend class="ws-label">{{ t('users.branches') }}</legend>
              @for (b of branches(); track b.id) {
                <label class="scope__item"><input type="checkbox" [checked]="scope().has(b.id)" (change)="toggleScope(b.id)" /> {{ branchName(b) }}</label>
              }
              <span class="ws-help">{{ t('users.allBranches') }}: {{ scope().size === 0 ? '✓' : '—' }}</span>
            </fieldset>
          }
          <div class="ws-row">
            <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy() || !name() || phone().length !== 10">{{ busy() ? t('common.loading') : t('common.create') }}</button>
            <button type="button" class="ws-btn ws-btn--ghost" (click)="adding.set(false)">{{ t('common.cancel') }}</button>
          </div>
        </form>
      }

      <div class="ws-table-wrap">
        <table class="ws-table">
          <thead>
            <tr>
              <th scope="col">{{ t('users.name') }}</th>
              <th scope="col" class="hide-sm">{{ t('users.phone') }}</th>
              <th scope="col">{{ t('users.role') }}</th>
              <th scope="col" class="hide-sm">{{ t('users.branches') }}</th>
              <th scope="col">{{ t('users.status') }}</th>
              <th scope="col">{{ t('users.pin') }}</th>
              <th scope="col"><span class="visually-hidden">{{ t('users.role') }}</span></th>
            </tr>
          </thead>
          <tbody>
            @for (p of people(); track p.membershipId) {
              <tr>
                <td>
                  <strong>{{ p.name || p.phone }}</strong>
                  @if (p.userId === session.user()?.id) { <span class="ws-pill ws-pill--brand you">{{ t('users.you') }}</span> }
                </td>
                <td class="num hide-sm">{{ p.phone }}</td>
                <td>
                  @if (canManage(p)) {
                    <select class="ws-select ws-select--compact" [attr.aria-label]="t('users.role')" (change)="changeRole(p, asRole(value($event)))">
                      @for (r of assignable(); track r) { <option [value]="r" [selected]="r === p.role">{{ t('role.' + r) }}</option> }
                    </select>
                  } @else {
                    {{ t('role.' + p.role) }}
                  }
                </td>
                <td class="hide-sm">{{ p.branchScope.length ? branchNames(p.branchScope) : t('users.allBranches') }}</td>
                <td>
                  <span class="ws-pill" [class.ws-pill--online]="p.status === 'active'" [class.ws-pill--muted]="p.status !== 'active'">{{ t('users.status.' + p.status) }}</span>
                </td>
                <td>
                  @if (p.pinLockedUntil) {
                    <span class="ws-pill ws-pill--pending">{{ t('users.pinLocked') }}</span>
                  } @else {
                    <span class="ws-help">{{ p.pinSet ? t('users.pinSet') : t('users.pinNotSet') }}</span>
                  }
                  @if (canManage(p) && p.status === 'active') {
                    @if (pinFor() === p.membershipId) {
                      <form class="ws-row pin-form" (submit)="savePin($event, p)">
                        <button type="button" class="ws-btn ws-btn--secondary" (click)="generatePin(p)" [disabled]="busy()">{{ t('users.generatePin') }}</button>
                        <input class="ws-input num" inputmode="numeric" maxlength="6" [attr.aria-label]="t('users.customPin')" [placeholder]="t('users.customPin')" [value]="customPin()" (input)="customPin.set(value($event).replace(/[^0-9]/g, ''))" />
                        <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy() || customPin().length < 4">{{ t('users.savePin') }}</button>
                        <button type="button" class="ws-btn ws-btn--ghost" (click)="pinFor.set(null)">{{ t('common.cancel') }}</button>
                      </form>
                    } @else {
                      <button type="button" class="ws-btn ws-btn--ghost" (click)="openPin(p)">{{ t('users.generatePin') }}</button>
                    }
                  }
                </td>
                <td class="is-numeric">
                  @if (canManage(p)) {
                    @if (p.status === 'active') {
                      <button type="button" class="ws-btn ws-btn--danger" (click)="setStatus(p, 'suspended')" [disabled]="busy()">{{ t('users.suspend') }}</button>
                    } @else {
                      <button type="button" class="ws-btn ws-btn--secondary" (click)="setStatus(p, 'active')" [disabled]="busy()">{{ t('users.reactivate') }}</button>
                    }
                  }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="7" class="empty">{{ t('common.loading') }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    .pin-card { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); flex-wrap: wrap; }
    .pin-card__label { font-size: 13px; line-height: 18px; color: var(--ink-muted); }
    .pin-card__code { font-family: var(--font-mono); font-size: 40px; line-height: 48px; font-weight: 600; letter-spacing: 0.12em; }
    .pin-card__help { font-size: 14px; line-height: 20px; color: #a3b0bd; max-width: 560px; }
    .pin-card__close { color: var(--ink-inverse); }
    .pin-form { flex-wrap: wrap; margin-top: var(--space-2); }
    .pin-form .ws-input { width: 130px; }
    .ws-select--compact { min-height: 36px; padding: 0 var(--space-2); }
    .you { margin-left: var(--space-2); }
    .scope { border: 1px solid var(--border); border-radius: var(--radius-md); padding: var(--space-3); display: flex; gap: var(--space-4); flex-wrap: wrap; }
    .scope__item { display: inline-flex; align-items: center; gap: var(--space-2); min-height: 32px; }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
  `,
})
export class UsersPage implements OnInit {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(SessionStore);
  private readonly api = inject(ApiService);

  protected readonly people = signal<Person[]>([]);
  protected readonly branches = signal<Branch[]>([]);
  protected readonly busy = signal(false);
  protected readonly adding = signal(false);
  protected readonly notice = signal<{ kind: 'error' | 'success'; text: string } | null>(null);
  protected readonly fieldErrors = signal<Record<string, string>>({});
  protected readonly pinShown = signal<{ name: string; pin: string } | null>(null);
  protected readonly pinFor = signal<string | null>(null);
  protected readonly customPin = signal('');
  protected readonly name = signal('');
  protected readonly phone = signal('');
  protected readonly role = signal<Role>('cashier');
  protected readonly scope = signal<Set<string>>(new Set());

  /** The caller's role in the selected shop decides which roles they may give. */
  protected readonly myRole = computed<Role>(() => (this.session.selected()?.role as Role) ?? 'staff');
  protected readonly assignable = computed<Role[]>(() => {
    const me = this.myRole();
    if (me === 'owner') return ROLES;
    if (me === 'manager') return ROLES.filter((r) => RANK[r] < RANK.manager);
    return [];
  });

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected asRole(value: string): Role {
    return (ROLES as string[]).includes(value) ? (value as Role) : 'staff';
  }
  protected branchName(b: Branch): string {
    return this.i18n.lang() === 'ta' && b.nameTa ? b.nameTa : b.name;
  }
  protected branchNames(ids: string[]): string {
    return ids.map((id) => this.branches().find((b) => b.id === id)).filter(Boolean).map((b) => this.branchName(b as Branch)).join(', ');
  }
  protected fieldError(field: string): string | null {
    return this.fieldErrors()[field] ?? null;
  }
  protected canManage(p: Person): boolean {
    return p.userId !== this.session.user()?.id && this.assignable().includes(p.role);
  }
  protected toggleScope(id: string): void {
    const next = new Set(this.scope());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.scope.set(next);
  }

  async ngOnInit(): Promise<void> {
    await this.refresh();
  }

  private async refresh(): Promise<void> {
    try {
      const [current, list] = await Promise.all([this.api.get<{ branches: Branch[] }>('/organisations/current'), this.api.get<Person[]>('/users')]);
      this.branches.set(current.branches);
      this.people.set(list);
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    }
  }

  protected async invite(event: Event): Promise<void> {
    event.preventDefault();
    await this.run(async () => {
      this.fieldErrors.set({});
      await this.api.post('/users', { name: this.name(), phone: this.phone(), role: this.role(), branchScope: [...this.scope()] });
      this.adding.set(false);
      this.name.set('');
      this.phone.set('');
      this.scope.set(new Set());
      this.notice.set({ kind: 'success', text: this.t('users.added') });
    });
  }

  protected async changeRole(p: Person, role: Role): Promise<void> {
    if (role === p.role) return;
    await this.run(async () => {
      await this.api.patch(`/users/${p.membershipId}`, { role });
      this.notice.set({ kind: 'success', text: this.t('users.updated') });
    });
  }

  protected async setStatus(p: Person, status: 'active' | 'suspended'): Promise<void> {
    await this.run(async () => {
      await this.api.patch(`/users/${p.membershipId}`, { status });
      this.notice.set({ kind: 'success', text: this.t('users.updated') });
    });
  }

  protected openPin(p: Person): void {
    this.customPin.set('');
    this.pinFor.set(p.membershipId);
  }

  protected async generatePin(p: Person): Promise<void> {
    await this.run(async () => {
      const result = await this.api.post<{ pin?: string }>(`/users/${p.membershipId}/pin`, {});
      this.pinShown.set({ name: p.name || p.phone || '', pin: result.pin ?? '' });
      this.pinFor.set(null);
    });
  }

  protected async savePin(event: Event, p: Person): Promise<void> {
    event.preventDefault();
    await this.run(async () => {
      await this.api.post(`/users/${p.membershipId}/pin`, { pin: this.customPin() });
      this.pinFor.set(null);
      this.notice.set({ kind: 'success', text: this.t('users.pinSaved') });
    });
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.notice.set(null);
    try {
      await action();
      await this.refresh();
    } catch (error) {
      if (error instanceof ApiError && error.errors.length) {
        this.fieldErrors.set(Object.fromEntries(error.errors.map((e) => [e.field, e.message])));
      }
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
      await this.refresh();
    } finally {
      this.busy.set(false);
    }
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === 'BRANCH_CLOSED') return this.t('errors.branchClosed');
      // Someone limited to branches gives access to those branches only (ADR-019).
      if (error.code === 'BRANCH_NOT_ALLOWED') return this.t('users.error.branchScope');
      if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
      const byCode: Record<string, string> = {
        ALREADY_MEMBER: 'users.error.alreadyMember',
        ROLE_NOT_ALLOWED: 'users.error.roleNotAllowed',
        SELF_CHANGE: 'users.error.selfChange',
        LAST_OWNER: 'users.error.lastOwner',
        PLAN_LIMIT: 'users.error.limit',
        PIN_WEAK: 'users.error.pinWeak',
      };
      if (error.code && byCode[error.code]) return this.t(byCode[error.code]);
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('errors.forbidden');
      if (error.errors.length) return error.errors.map((e) => `${e.field}: ${e.message}`).join(' · ');
    }
    return this.t('errors.generic');
  }
}
