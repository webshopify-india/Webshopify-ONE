import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchStore, type BranchView } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';

/** What the form holds while a branch is being added (`id` null) or its details changed. */
interface BranchForm {
  id: string | null;
  title: string;
  name: string;
  nameTa: string;
  prefix: string;
  line1: string;
  line2: string;
  city: string;
  pincode: string;
  fssai: string;
}
type Field = 'name' | 'nameTa' | 'prefix' | 'line1' | 'line2' | 'city' | 'pincode' | 'fssai';

/** The API's name for a field, and the one this form uses for it. */
const FIELD_OF: Record<string, Field> = {
  name: 'name',
  nameTa: 'nameTa',
  invoicePrefix: 'prefix',
  'address.line1': 'line1',
  'address.line2': 'line2',
  'address.city': 'city',
  'address.pincode': 'pincode',
  fssaiNumber: 'fssai',
};

/**
 * Branches (WSO-043, F-ADMIN-002, ADR-019): the places one shop sells from.
 * The owner adds a branch within the plan's limit, closes one that is no longer
 * run and opens it again; a manager keeps the details of the branches they work
 * at. What a person may do is what the API allows: the page asks it.
 */
@Component({
  selector: 'ws-branches-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header class="ws-row ws-row--between">
        <div class="head">
          <h1 class="ws-page-title">{{ t('branches.title') }}</h1>
          <p class="ws-page-subtitle">{{ t('branches.subtitle') }}</p>
          @if (limitLine(); as line) {
            <p class="ws-help" data-testid="branch-limit">{{ line }}</p>
          }
        </div>
        @if (store.can().manage) {
          <button type="button" class="ws-btn ws-btn--primary" (click)="startAdding()" [disabled]="form() !== null || full()">{{ t('branches.add') }}</button>
        }
      </header>

      @if (notice(); as n) {
        <div class="ws-banner" role="status" [class.ws-banner--error]="n.kind === 'error'" [class.ws-banner--success]="n.kind === 'success'">{{ n.text }}</div>
      }
      @if (store.can().manage && full() && !form()) {
        <p class="ws-help" data-testid="branch-full">{{ t('branches.limitReached', { allowed: store.limit()?.allowed ?? 0 }) }}</p>
      }

      @if (form(); as f) {
        <form class="ws-card ws-stack" (submit)="save($event)" novalidate>
          <h2 class="form-title">{{ f.id ? t('branches.editTitle', { name: f.title }) : t('branches.addTitle') }}</h2>
          <div class="ws-grid">
            <div class="ws-field">
              <label class="ws-label" for="b-name">{{ t('branches.name') }}</label>
              <input id="b-name" class="ws-input" [value]="f.name" (input)="set('name', value($event))" maxlength="120" required [attr.aria-invalid]="invalid() === 'name' ? 'true' : null" aria-describedby="b-name-help" />
              <span class="ws-help" id="b-name-help">{{ t('branches.nameHelp') }}</span>
            </div>
            <div class="ws-field">
              <label class="ws-label" for="b-name-ta">{{ t('branches.nameTa') }}</label>
              <input id="b-name-ta" class="ws-input" lang="ta" [value]="f.nameTa" (input)="set('nameTa', value($event))" maxlength="120" [attr.aria-invalid]="invalid() === 'nameTa' ? 'true' : null" />
            </div>
            @if (!f.id) {
              <div class="ws-field">
                <label class="ws-label" for="b-prefix">{{ t('branches.prefix') }}</label>
                <input id="b-prefix" class="ws-input num ws-upper prefix" [value]="f.prefix" (input)="set('prefix', value($event).toUpperCase())" maxlength="3" autocapitalize="characters" [attr.aria-invalid]="invalid() === 'prefix' ? 'true' : null" aria-describedby="b-prefix-help" />
                <span class="ws-help" id="b-prefix-help">{{ t('branches.prefixHelp') }}</span>
              </div>
            }
            <div class="ws-field">
              <label class="ws-label" for="b-line1">{{ t('branches.address1') }}</label>
              <input id="b-line1" class="ws-input" [value]="f.line1" (input)="set('line1', value($event))" maxlength="120" autocomplete="address-line1" [attr.aria-invalid]="invalid() === 'line1' ? 'true' : null" />
            </div>
            <div class="ws-field">
              <label class="ws-label" for="b-line2">{{ t('branches.address2') }}</label>
              <input id="b-line2" class="ws-input" [value]="f.line2" (input)="set('line2', value($event))" maxlength="120" autocomplete="address-line2" [attr.aria-invalid]="invalid() === 'line2' ? 'true' : null" />
            </div>
            <div class="ws-field">
              <label class="ws-label" for="b-city">{{ t('branches.city') }}</label>
              <input id="b-city" class="ws-input" [value]="f.city" (input)="set('city', value($event))" maxlength="80" autocomplete="address-level2" [attr.aria-invalid]="invalid() === 'city' ? 'true' : null" />
            </div>
            <div class="ws-field">
              <label class="ws-label" for="b-pincode">{{ t('branches.pincode') }}</label>
              <input id="b-pincode" class="ws-input num pincode" inputmode="numeric" [value]="f.pincode" (input)="set('pincode', value($event))" maxlength="6" autocomplete="postal-code" [attr.aria-invalid]="invalid() === 'pincode' ? 'true' : null" />
            </div>
            <div class="ws-field">
              <label class="ws-label" for="b-fssai">{{ t('branches.fssai') }}</label>
              <input id="b-fssai" class="ws-input num fssai" inputmode="numeric" [value]="f.fssai" (input)="set('fssai', value($event))" maxlength="17" [attr.aria-invalid]="invalid() === 'fssai' ? 'true' : null" aria-describedby="b-fssai-help" />
              <span class="ws-help" id="b-fssai-help">{{ t('branches.fssaiHelp') }}</span>
            </div>
          </div>
          @if (!f.id) {
            <p class="ws-help">{{ t('branches.stateNote') }}</p>
          }
          <div class="ws-row">
            <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy() || !f.name.trim()">{{ busy() ? t('common.loading') : f.id ? t('branches.save') : t('branches.add') }}</button>
            <button type="button" class="ws-btn ws-btn--ghost" (click)="cancel()">{{ t('common.cancel') }}</button>
          </div>
        </form>
      }

      @if (closing(); as c) {
        <form class="ws-card ws-stack" (submit)="close($event, c)" data-testid="close-ask">
          <p class="ask">{{ t('branches.closeAsk', { name: store.nameOf(c) }) }}</p>
          <div class="ws-field">
            <label class="ws-label" for="b-reason">{{ t('branches.closeReason') }}</label>
            <input id="b-reason" class="ws-input" [value]="reason()" (input)="reason.set(value($event))" maxlength="300" />
          </div>
          <div class="ws-row">
            <button type="submit" class="ws-btn ws-btn--danger" [disabled]="busy()">{{ busy() ? t('common.loading') : t('branches.closeConfirm') }}</button>
            <button type="button" class="ws-btn ws-btn--ghost" (click)="closing.set(null)">{{ t('common.cancel') }}</button>
          </div>
        </form>
      }

      <div class="ws-table-wrap">
        <table class="ws-table">
          <thead>
            <tr>
              <th scope="col">{{ t('branches.col.branch') }}</th>
              <th scope="col">{{ t('branches.col.prefix') }}</th>
              <th scope="col" class="hide-md">{{ t('branches.col.counters') }}</th>
              <th scope="col">{{ t('branches.col.status') }}</th>
              <th scope="col"><span class="visually-hidden">{{ t('branches.edit') }}</span></th>
            </tr>
          </thead>
          <tbody>
            @for (b of store.branches(); track b.id) {
              <tr [attr.data-branch]="b.invoicePrefix">
                <td>
                  <strong>{{ store.nameOf(b) }}</strong>
                  @if (otherName(b); as other) {
                    <div class="ws-help">{{ other }}</div>
                  }
                  <div class="ws-help">{{ addressLine(b) || t('branches.noAddress') }}</div>
                  @if (b.fssaiNumber) {
                    <div class="ws-help num">{{ t('branches.fssaiShort', { number: b.fssaiNumber }) }}</div>
                  }
                  @if (b.first || (store.several() && b.id === store.current()?.id)) {
                    <div class="marks">
                      @if (b.first) {
                        <span class="ws-pill ws-pill--muted">{{ t('branches.first') }}</span>
                      }
                      @if (store.several() && b.id === store.current()?.id) {
                        <span class="ws-pill ws-pill--brand">{{ t('branches.working') }}</span>
                      }
                    </div>
                  }
                </td>
                <td class="num">{{ b.invoicePrefix }}</td>
                <td class="num hide-md">{{ b.counters }}</td>
                <td>
                  <span class="ws-pill" [class.ws-pill--online]="b.status === 'open'" [class.ws-pill--muted]="b.status === 'closed'">{{ t(b.status === 'open' ? 'branches.open' : 'branches.closed') }}</span>
                </td>
                <td class="is-numeric">
                  <div class="actions">
                    @if (store.can().edit) {
                      <button type="button" class="ws-btn ws-btn--ghost" (click)="startEditing(b)" [disabled]="busy()">{{ t('branches.edit') }}</button>
                    }
                    @if (store.can().manage && b.status === 'open') {
                      <button type="button" class="ws-btn ws-btn--ghost" (click)="askClose(b)" [disabled]="busy() || store.open().length < 2">{{ t('branches.close') }}</button>
                    }
                    @if (store.can().manage && b.status === 'closed') {
                      <button type="button" class="ws-btn ws-btn--ghost" (click)="reopen(b)" [disabled]="busy()">{{ t('branches.reopen') }}</button>
                    }
                  </div>
                </td>
              </tr>
            } @empty {
              <tr><td colspan="5" class="empty">{{ store.loaded() ? '' : t('common.loading') }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    .form-title { font-size: 18px; line-height: 26px; font-weight: 600; margin: 0; }
    .prefix { width: 96px; }
    .pincode { width: 128px; }
    .fssai { max-width: 220px; }
    .ask { margin: 0; max-width: 720px; }
    .marks { display: flex; gap: var(--space-2); flex-wrap: wrap; margin-top: var(--space-1); }
    /* The words may wrap; the button beside them keeps its place. */
    .head { flex: 1 1 320px; min-width: 0; }
    .actions { display: flex; gap: var(--space-2); justify-content: flex-end; }
    .actions .ws-btn { white-space: nowrap; }
    @media (max-width: 760px) { .actions { flex-wrap: wrap; } }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
  `,
})
export class BranchesPage {
  protected readonly i18n = inject(I18nService);
  protected readonly store = inject(BranchStore);
  private readonly api = inject(ApiService);

  protected readonly form = signal<BranchForm | null>(null);
  /** The branch whose closing is being asked about. */
  protected readonly closing = signal<BranchView | null>(null);
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly notice = signal<{ kind: 'error' | 'success'; text: string } | null>(null);
  /** The field the API refused, so that the form points at it. */
  protected readonly invalid = signal<Field | null>(null);

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  /** The plan has no room for another open branch. */
  protected readonly full = computed(() => {
    const limit = this.store.limit();
    return limit !== null && limit.allowed !== null && limit.open >= limit.allowed;
  });
  protected readonly limitLine = computed(() => {
    const limit = this.store.limit();
    if (!limit) return null;
    return limit.allowed === null ? this.t('branches.noLimit', { open: limit.open }) : this.t('branches.limit', { open: limit.open, allowed: limit.allowed });
  });

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
  /** The name in the other language, when the branch has both. */
  protected otherName(b: BranchView): string | null {
    if (!b.nameTa) return null;
    return this.i18n.lang() === 'ta' ? b.name : b.nameTa;
  }
  protected addressLine(b: BranchView): string {
    return [b.address.line1, b.address.line2, b.address.city, b.address.pincode].filter(Boolean).join(', ');
  }

  protected startAdding(): void {
    this.open({ id: null, title: '', name: '', nameTa: '', prefix: '', line1: '', line2: '', city: '', pincode: '', fssai: '' });
  }
  protected startEditing(b: BranchView): void {
    this.open({ id: b.id, title: this.store.nameOf(b), name: b.name, nameTa: b.nameTa ?? '', prefix: b.invoicePrefix, line1: b.address.line1 ?? '', line2: b.address.line2 ?? '', city: b.address.city ?? '', pincode: b.address.pincode ?? '', fssai: b.fssaiNumber ?? '' });
  }
  protected set(field: Field, value: string): void {
    this.form.update((f) => (f ? { ...f, [field]: value } : f));
    if (this.invalid() === field) this.invalid.set(null);
  }
  protected cancel(): void {
    this.form.set(null);
    this.invalid.set(null);
  }
  protected askClose(b: BranchView): void {
    this.form.set(null);
    this.notice.set(null);
    this.reason.set('');
    this.closing.set(b);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const f = this.form();
    if (!f || !f.name.trim()) return;
    const details = { name: f.name, nameTa: f.nameTa, address: { line1: f.line1, line2: f.line2, city: f.city, pincode: f.pincode }, fssaiNumber: f.fssai };
    await this.run(async () => {
      if (f.id) {
        await this.api.patch<BranchView>(`/branches/${f.id}`, details);
        this.form.set(null);
        return this.t('branches.saved');
      }
      const added = await this.api.post<BranchView>('/branches', { ...details, invoicePrefix: f.prefix });
      this.form.set(null);
      return this.t('branches.added', { name: this.store.nameOf(added), prefix: added.invoicePrefix });
    });
  }

  protected async close(event: Event, b: BranchView): Promise<void> {
    event.preventDefault();
    await this.run(async () => {
      await this.api.post<BranchView>(`/branches/${b.id}/close`, { reason: this.reason().trim() || undefined });
      return this.t('branches.closedDone', { name: this.store.nameOf(b) });
    });
    this.closing.set(null);
  }

  protected async reopen(b: BranchView): Promise<void> {
    this.form.set(null);
    this.closing.set(null);
    await this.run(async () => {
      await this.api.post<BranchView>(`/branches/${b.id}/reopen`);
      return this.t('branches.reopened', { name: this.store.nameOf(b) });
    });
  }

  private open(form: BranchForm): void {
    this.closing.set(null);
    this.notice.set(null);
    this.invalid.set(null);
    this.form.set(form);
  }

  /** One change at a time: say what happened, and read the branches again so the list and the top bar agree with the records. */
  private async run(work: () => Promise<string>): Promise<void> {
    this.busy.set(true);
    this.notice.set(null);
    this.invalid.set(null);
    try {
      const said = await work();
      await this.store.reload();
      this.notice.set({ kind: 'success', text: said });
    } catch (error) {
      const refused = error instanceof ApiError ? error.errors[0]?.field : undefined;
      this.invalid.set(refused ? (FIELD_OF[refused] ?? null) : null);
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  /** Every refusal this page can meet, in the reader's language. */
  private messageFor(error: unknown): string {
    if (!(error instanceof ApiError)) return this.t('errors.generic');
    const details = error.details;
    switch (error.code) {
      case 'ACCOUNT_READ_ONLY':
        return this.t('account.readOnlyAction');
      case 'PLAN_LIMIT':
        return this.t('branches.error.limit', { limit: Number(details['limit']) });
      case 'PREFIX_TAKEN':
        return this.t('branches.error.prefixTaken');
      case 'LAST_BRANCH':
        return this.t('branches.error.last');
      case 'COUNT_OPEN':
        return this.t('branches.error.countOpen', { no: Number(details['countNo']) });
      case 'TRANSFER_ON_ITS_WAY':
        return this.t('branches.error.transfer', { no: String(details['docNo'] ?? '') });
      case 'BRANCH_HAS_COUNTERS':
        return this.t('branches.error.counters', { counters: Number(details['counters']) });
      case 'BRANCH_HAS_STOCK':
        return this.t('branches.error.stock');
      case 'BRANCH_CLOSED':
        return this.t('errors.branchClosed');
      case 'BRANCH_OPEN':
        return this.t('branches.error.alreadyOpen');
      case 'BRANCH_NOT_ALLOWED':
        return this.t('errors.branchNotAllowed');
    }
    if (error.status === 0) return this.t('errors.network');
    if (error.status === 403) return this.t('errors.forbidden');
    const first = error.errors[0];
    if (first) {
      if (first.code === 'PREFIX_FORMAT') return this.t('branches.error.prefixFormat');
      if (first.code === 'FSSAI_FORMAT') return this.t('branches.error.fssai');
      if (first.code === 'PINCODE_FORMAT') return this.t('branches.error.pincode');
      if (first.code === 'OTHER_STATE') return this.t('branches.error.otherState');
      if (first.field === 'name' || first.field === 'nameTa') return this.t('branches.error.name');
      if (first.field.startsWith('address')) return this.t('branches.error.tooLong');
    }
    return this.t('errors.generic');
  }
}
