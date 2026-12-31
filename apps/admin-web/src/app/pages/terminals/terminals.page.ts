import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiMessage } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchStore } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import { TurnoverComponent } from './turnover.component';

interface Branch {
  id: string;
  code: string;
  name: string;
  nameTa: string | null;
  status?: string;
}
interface Terminal {
  id: string;
  branchId: string;
  code: string;
  name: string;
  status: 'pending' | 'active' | 'deactivated';
  channel: string;
  appVersion: string | null;
  lastSyncAt: string | null;
}
interface Created {
  terminal: Terminal;
  registrationCode: string;
  registrationExpiresAt: string;
}

@Component({
  selector: 'ws-terminals-page',
  imports: [RouterLink, TurnoverComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header class="ws-row ws-row--between">
        <div>
          <h1 class="ws-page-title">{{ t('terminals.title') }}</h1>
          <p class="ws-page-subtitle">{{ t('terminals.subtitle') }}</p>
        </div>
        <button type="button" class="ws-btn ws-btn--primary" (click)="adding.set(true)" [disabled]="adding()">{{ t('terminals.add') }}</button>
      </header>

      @if (notice(); as n) {
        <div class="ws-banner" [class.ws-banner--error]="n.kind === 'error'" [class.ws-banner--success]="n.kind === 'success'">{{ n.text }}</div>
      }

      @if (discountShown()) {
        <ws-turnover />
        <form class="ws-card ws-row limit" (submit)="saveDiscount($event)">
          <div class="ws-field">
            <label class="ws-label" for="discount">{{ t('terminals.discount') }}</label>
            <div class="ws-row"><input id="discount" class="ws-input num" inputmode="numeric" maxlength="2" aria-describedby="discount-help" [value]="discount()" (input)="discount.set(value($event))" /> <span>%</span>
              <button type="submit" class="ws-btn ws-btn--secondary" [disabled]="busy()">{{ t('terminals.discountSave') }}</button></div>
          </div>
          <p id="discount-help" class="ws-help">{{ t('terminals.discountHelp') }}</p>
        </form>
        <form class="ws-card ws-row limit" (submit)="saveLock($event)">
          <div class="ws-field">
            <label class="ws-label" for="lock">{{ t('terminals.lock') }}</label>
            <div class="ws-row"><input id="lock" class="ws-input num" inputmode="numeric" maxlength="3" aria-describedby="lock-help" [value]="lock()" (input)="lock.set(value($event))" /> <span>{{ t('terminals.minutes') }}</span>
              <button type="submit" class="ws-btn ws-btn--secondary" [disabled]="busy()">{{ t('terminals.lockSave') }}</button></div>
          </div>
          <p id="lock-help" class="ws-help">{{ t('terminals.lockHelp') }} <a routerLink="/app/users">{{ t('users.title') }}</a></p>
        </form>
        <div class="ws-card ws-row limit">
          <label class="ws-row shift"><input type="checkbox" aria-describedby="shift-help" [checked]="shiftRequired()" [disabled]="busy()" (change)="saveShift($event)" /> <span class="ws-label">{{ t('terminals.shift') }}</span></label>
          <p id="shift-help" class="ws-help">{{ t('terminals.shiftHelp') }}</p>
        </div>
      }

      @if (created(); as c) {
        <section class="ws-card ws-card--dark code-card">
          <div>
            <span class="code-card__label">{{ t('terminals.registrationCode') }} · {{ c.terminal.name }}</span>
            <div class="code-card__code num">{{ c.registrationCode }}</div>
            <p class="code-card__help">{{ t('terminals.registrationHelp', { minutes: 15 }) }}</p>
          </div>
          <div class="ws-row">
            <button type="button" class="ws-btn ws-btn--secondary" (click)="copy(c.registrationCode)">{{ copied() ? t('common.copied') : t('common.copy') }}</button>
            <button type="button" class="ws-btn ws-btn--ghost code-card__close" (click)="created.set(null)">{{ t('common.close') }}</button>
          </div>
        </section>
      }

      @if (adding()) {
        <form class="ws-card ws-stack" (submit)="create($event)">
          <div class="ws-grid">
            <div class="ws-field">
              <label class="ws-label" for="name">{{ t('terminals.name') }}</label>
              <input id="name" class="ws-input" [value]="name()" (input)="name.set(value($event))" maxlength="80" required />
            </div>
            <div class="ws-field">
              <label class="ws-label" for="code">{{ t('terminals.code') }}</label>
              <input id="code" class="ws-input num ws-upper" [value]="code()" (input)="code.set(value($event).toUpperCase())" maxlength="2" required />
              <span class="ws-help">{{ t('terminals.codeHelp') }}</span>
            </div>
            <div class="ws-field">
              <label class="ws-label" for="branch">{{ t('terminals.branch') }}</label>
              <select id="branch" class="ws-select" (change)="branchId.set(value($event))">
                @for (b of openBranches(); track b.id) {
                  <option [value]="b.id" [selected]="b.id === chosenBranch()">{{ branchName(b) }}</option>
                }
              </select>
            </div>
          </div>
          <div class="ws-row">
            <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy() || !name() || !code() || !chosenBranch()">{{ busy() ? t('common.loading') : t('common.create') }}</button>
            <button type="button" class="ws-btn ws-btn--ghost" (click)="adding.set(false)">{{ t('common.cancel') }}</button>
          </div>
        </form>
      }

      <div class="ws-table-wrap">
        <table class="ws-table">
          <thead>
            <tr>
              <th scope="col">{{ t('terminals.name') }}</th>
              <th scope="col">{{ t('terminals.code') }}</th>
              <th scope="col" class="hide-sm">{{ t('terminals.branch') }}</th>
              <th scope="col">{{ t('terminals.status') }}</th>
              <th scope="col" class="hide-sm">{{ t('terminals.lastSync') }}</th>
              <th scope="col"><span class="visually-hidden">{{ t('terminals.deactivate') }}</span></th>
            </tr>
          </thead>
          <tbody>
            @for (row of terminals(); track row.id) {
              <tr>
                <td><strong>{{ row.name }}</strong></td>
                <td class="num">{{ row.code }}</td>
                <td class="hide-sm">{{ branchNameOf(row.branchId) }}</td>
                <td>
                  <span class="ws-pill" [class.ws-pill--online]="row.status === 'active'" [class.ws-pill--pending]="row.status === 'pending'" [class.ws-pill--muted]="row.status === 'deactivated'">
                    {{ t('terminals.status.' + row.status) }}
                  </span>
                </td>
                <td class="num hide-sm">{{ row.lastSyncAt ? when(row.lastSyncAt) : t('terminals.never') }}</td>
                <td class="is-numeric">
                  @if (row.status !== 'deactivated') {
                    @if (deactivating() === row.id) {
                      <form class="ws-row" (submit)="deactivate($event, row)">
                        <input class="ws-input" [attr.aria-label]="t('terminals.deactivateReason')" [placeholder]="t('terminals.deactivateReason')" [value]="reason()" (input)="reason.set(value($event))" maxlength="300" />
                        <button type="submit" class="ws-btn ws-btn--danger" [disabled]="busy()">{{ t('terminals.deactivate') }}</button>
                        <button type="button" class="ws-btn ws-btn--ghost" (click)="deactivating.set(null)">{{ t('common.cancel') }}</button>
                      </form>
                    } @else if (replacing() !== row.id) {
                      <button type="button" class="ws-btn ws-btn--ghost" (click)="askReplace(row.id)">{{ t('terminals.replace') }}</button>
                      <button type="button" class="ws-btn ws-btn--ghost" (click)="askDeactivate(row.id)">{{ t('terminals.deactivate') }}</button>
                    }
                  }
                </td>
              </tr>
              @if (replacing() === row.id || deactivating() === row.id) {
                <tr class="detail" data-testid="before">
                  <td colspan="6">
                    @if (replacing() === row.id) { <p>{{ t('terminals.replaceHow') }}</p> }
                    <p>{{ row.lastSyncAt ? t('terminals.unsent', { when: when(row.lastSyncAt) }) : t('terminals.neverHeard') }}</p>
                    @if (replacing() === row.id) {
                      <div class="ws-row">
                        <button type="button" class="ws-btn ws-btn--primary" [disabled]="busy()" (click)="replace(row)">{{ busy() ? t('common.loading') : t('terminals.replaceDo') }}</button>
                        <button type="button" class="ws-btn ws-btn--ghost" (click)="replacing.set(null)">{{ t('common.cancel') }}</button>
                      </div>
                    }
                  </td>
                </tr>
              }
            } @empty {
              <tr><td colspan="6" class="empty">{{ loading() ? t('common.loading') : t('terminals.empty') }}</td></tr>
            }
          </tbody>
        </table>
      </div>
      @if (deactivating()) { <p class="ws-help">{{ t('terminals.deactivateConfirm') }}</p> }
    </div>
  `,
  styles: `
    .code-card { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); flex-wrap: wrap; }
    .code-card__label { font-size: 13px; line-height: 18px; color: var(--ink-muted); }
    .code-card__code { font-family: var(--font-mono); font-size: 40px; line-height: 48px; font-weight: 600; letter-spacing: 0.08em; }
    .code-card__help { font-size: 14px; line-height: 20px; color: #a3b0bd; max-width: 560px; }
    .code-card__close { color: var(--ink-inverse); }
    .limit { align-items: center; }
    .shift { min-height: 44px; cursor: pointer; }
    .shift input { width: 20px; height: 20px; accent-color: var(--brand-600); }
    .limit .ws-input { width: 72px; }
    .limit .ws-help { flex: 1 1 320px; margin: 0; }
    .detail td { background: var(--surface-2); }
    .detail p { margin: 0 0 var(--space-2); max-width: 760px; }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
  `,
})
export class TerminalsPage implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly session = inject(SessionStore);

  protected readonly branches = signal<Branch[]>([]);
  protected readonly terminals = signal<Terminal[]>([]);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  /** The owner alone says how much a counter may take off. */
  protected readonly discountShown = computed(() => this.session.selected()?.role === 'owner');
  protected readonly discount = signal('');
  protected readonly lock = signal('');
  protected readonly shiftRequired = signal(false);
  protected readonly adding = signal(false);
  protected readonly created = signal<Created | null>(null);
  protected readonly copied = signal(false);
  protected readonly notice = signal<{ kind: 'error' | 'success'; text: string } | null>(null);
  protected readonly deactivating = signal<string | null>(null);
  protected readonly replacing = signal<string | null>(null);
  protected readonly name = signal('');
  protected readonly code = signal('');
  protected readonly branchId = signal('');
  private readonly working = inject(BranchStore);
  /** A counter is added at an open branch. */
  protected readonly openBranches = computed(() => this.branches().filter((b) => b.status !== 'closed'));
  /** The branch chosen in the form; until one is, the branch being worked in. */
  protected readonly chosenBranch = computed(() => {
    const open = this.openBranches();
    return open.find((b) => b.id === this.branchId())?.id ?? open.find((b) => b.id === this.working.current()?.id)?.id ?? open[0]?.id ?? '';
  });
  protected readonly reason = signal('');

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected branchName(b: Branch): string {
    return this.i18n.lang() === 'ta' && b.nameTa ? b.nameTa : b.name;
  }
  protected branchNameOf(id: string): string {
    const b = this.branches().find((x) => x.id === id);
    return b ? this.branchName(b) : '';
  }

  async ngOnInit(): Promise<void> {
    await this.refresh();
  }

  private async refresh(): Promise<void> {
    this.loading.set(true);
    try {
      const [current, list] = await Promise.all([
        this.api.get<{ branches: Branch[] }>('/organisations/current'),
        this.api.get<Terminal[]>('/terminals'),
      ]);
      this.branches.set(current.branches);
      this.terminals.set(list);
      if (this.discountShown()) {
        const settings = await this.api.get<Record<string, unknown>>('/settings');
        this.discount.set(String(settings['bills.discount_percent'] ?? 0));
        this.lock.set(String(settings['counter.lock_minutes'] ?? 10));
        this.shiftRequired.set(settings['counter.shift_required'] === true);
      }
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.loading.set(false);
    }
  }

  protected async create(event: Event): Promise<void> {
    event.preventDefault();
    this.busy.set(true);
    this.notice.set(null);
    try {
      const created = await this.api.post<Created>('/terminals', { branchId: this.chosenBranch(), code: this.code(), name: this.name() });
      this.created.set(created);
      this.copied.set(false);
      this.adding.set(false);
      this.name.set('');
      this.code.set('');
      this.notice.set({ kind: 'success', text: this.t('terminals.created') });
      await this.refresh();
    } catch (error) {
      this.notice.set({ kind: 'error', text: error instanceof ApiError && error.status === 409 ? this.t('terminals.limitReached') : this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  protected askDeactivate(id: string): void {
    this.reason.set('');
    this.replacing.set(null);
    this.deactivating.set(id);
  }

  protected async saveDiscount(event: Event): Promise<void> {
    event.preventDefault();
    const percent = Number(this.discount());
    if (!/^\d{1,2}$/.test(this.discount().trim()) || percent > 90) return this.wrong('terminals.discountWrong');
    await this.saveSetting('bills.discount_percent', percent, this.t(percent === 0 ? 'terminals.discountNone' : 'terminals.discountSaved', { percent }));
  }

  protected async saveLock(event: Event): Promise<void> {
    event.preventDefault();
    const minutes = Number(this.lock());
    if (!/^\d{1,3}$/.test(this.lock().trim()) || minutes < 1 || minutes > 120) return this.wrong('terminals.lockWrong');
    await this.saveSetting('counter.lock_minutes', minutes, this.t('terminals.lockSaved', { minutes }));
  }

  protected async saveShift(event: Event): Promise<void> {
    const box = event.target as HTMLInputElement;
    const on = box.checked;
    // The box shows what is saved, also where saving failed.
    if (await this.saveSetting('counter.shift_required', on, this.t(on ? 'terminals.shiftOn' : 'terminals.shiftOff'))) this.shiftRequired.set(on);
    else box.checked = this.shiftRequired();
  }

  private async wrong(key: string): Promise<void> {
    this.notice.set({ kind: 'error', text: this.t(key) });
  }

  private async saveSetting(key: string, value: number | boolean, saved: string): Promise<boolean> {
    this.busy.set(true);
    this.notice.set(null);
    try {
      await this.api.put(`/settings/${key}`, { value });
      this.notice.set({ kind: 'success', text: saved });
      return true;
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected askReplace(id: string): void {
    this.notice.set(null);
    this.deactivating.set(null);
    this.replacing.set(id);
  }

  protected when = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hourCycle: 'h23', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(/\//g, '-');

  /** A new PC: a counter of its own, whose code is shown like any new counter's. The old one works until it has joined. */
  protected async replace(row: Terminal): Promise<void> {
    this.busy.set(true);
    this.notice.set(null);
    try {
      const created = await this.api.post<Created>(`/terminals/${row.id}/replace`, {});
      this.replacing.set(null);
      this.copied.set(false);
      this.created.set(created);
      this.notice.set({ kind: 'success', text: this.t('terminals.replaceReady', { old: row.code, code: created.terminal.code }) });
      await this.refresh();
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  protected async deactivate(event: Event, row: Terminal): Promise<void> {
    event.preventDefault();
    this.busy.set(true);
    try {
      await this.api.post(`/terminals/${row.id}/deactivate`, { reason: this.reason() || undefined });
      this.deactivating.set(null);
      await this.refresh();
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  protected async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(true);
    } catch {
      this.copied.set(false);
    }
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === 'BRANCH_CLOSED') return this.t('errors.branchClosed');
      if (error.code === 'BRANCH_NOT_ALLOWED') return this.t('errors.branchNotAllowed');
      if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
      if (error.status === 0) return this.t('errors.network');
      if (error.errors.length) return error.errors.map((e) => `${e.label}: ${e.message}`).join(' · ');
      const known = apiMessage(this.i18n.lang(), error.message);
      if (known) return known;
    }
    return this.t('errors.generic');
  }
}
