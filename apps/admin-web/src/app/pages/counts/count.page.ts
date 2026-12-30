import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatInr, formatWhenInIndia } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BranchLineComponent } from '../../core/branch-line.component';
import { I18nService } from '../../core/i18n.service';
import { partKey, type Category, type CountItemView, type CountPartView, type CountView } from './count.types';

type Show = 'all' | 'uncounted' | 'counted' | 'differences';

/**
 * One stock count (WSO-040, ADR-018): the sheet people write on while it is
 * open, the differences for whoever answers for the books, and the two ways it
 * ends: posted, or cancelled with a reason.
 */
@Component({
  selector: 'ws-count-page',
  imports: [RouterLink, BranchLineComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <p><a routerLink="/app/counts">← {{ t('counts.title') }}</a></p>
      @if (view(); as v) {
        <header class="ws-row ws-row--between">
          <div>
            <h1 class="ws-page-title">{{ heading(v) }}</h1>
            <p class="ws-page-subtitle">
              <span class="ws-pill" [class.ws-pill--pending]="v.status === 'open'" [class.ws-pill--online]="v.status === 'posted'" [class.ws-pill--muted]="v.status === 'cancelled'">{{ t('counts.status.' + v.status) }}</span>
              {{ t('counts.started', { when: when(v.startedAt), by: v.startedBy ?? '' }) }}
            </p>
            <ws-branch-line [branchId]="v.branchId" />
          </div>
          <p class="progress" data-testid="progress">{{ t('counts.progress', { counted: v.progress.itemsCounted, items: v.progress.items }) }}</p>
        </header>

        @if (v.status === 'posted') {
          <div class="ws-banner ws-banner--success" role="status" data-testid="closed">{{ t('counts.closed.posted', { when: when(v.closedAt ?? ''), by: v.closedBy ?? '' }) }}</div>
        } @else if (v.status === 'cancelled') {
          <div class="ws-banner ws-banner--warn" role="status" data-testid="closed">{{ t('counts.closed.cancelled', { when: when(v.closedAt ?? ''), by: v.closedBy ?? '', reason: v.closeReason ?? '' }) }}</div>
        }
        @if (notice(); as n) {
          <div class="ws-banner" role="status" [class.ws-banner--error]="n.kind === 'error'" [class.ws-banner--success]="n.kind === 'success'">{{ n.text }}</div>
        }

        @if (books() && v.summary; as s) {
          <section class="ws-grid" [attr.aria-label]="t('counts.difference')">
            <article class="ws-card stat">
              <span class="stat__label">{{ t('counts.summary.differences') }}</span>
              <span class="stat__value num" data-testid="differences">{{ s.differences }}</span>
              <span class="stat__note">{{ t('counts.summary.less', { count: s.less }) }} · {{ t('counts.summary.more', { count: s.more }) }}</span>
            </article>
            <article class="ws-card stat">
              <span class="stat__label">{{ t('counts.summary.valueLess') }}</span>
              <span class="stat__value num" [class.stat__value--alarm]="s.valueLess > 0">{{ inr(s.valueLess) }}</span>
              <span class="stat__note">{{ t('counts.summary.atCost') }}</span>
            </article>
            <article class="ws-card stat">
              <span class="stat__label">{{ t('counts.summary.valueMore') }}</span>
              <span class="stat__value num">{{ inr(s.valueMore) }}</span>
              <span class="stat__note">
                {{ t('counts.summary.atCost') }}
                @if (s.unvalued > 0) { · {{ t('counts.summary.unvalued', { count: s.unvalued }) }} }
              </span>
            </article>
          </section>
        }

        <div class="ws-row controls">
          <div class="ws-field search">
            <label class="ws-label" for="ct-search">{{ t('stock.search') }}</label>
            <input id="ct-search" class="ws-input" type="search" [value]="q()" (input)="search(value($event))" />
          </div>
          <div class="ws-field">
            <label class="ws-label" for="ct-show">{{ t('counts.show') }}</label>
            <select id="ct-show" class="ws-select" (change)="pick(value($event))">
              @for (s of shows(); track s) { <option [value]="s" [selected]="s === show()">{{ t('counts.show.' + s) }}</option> }
            </select>
          </div>
          @if (v.can.review && v.status === 'open') {
            <label class="tick"><input type="checkbox" [checked]="booksWanted()" (change)="booksWanted.set(!booksWanted())" /> {{ t('counts.showBooks') }}</label>
          }
        </div>
        @if (v.status === 'open' && !books()) { <p class="ws-help">{{ t('counts.blind') }}</p> }

        <div class="ws-table-wrap">
          <table class="ws-table">
            <thead>
              <tr>
                <th scope="col">{{ t('products.item') }}</th>
                <th scope="col">{{ t('stock.batch') }}</th>
                <th scope="col" class="is-numeric">{{ t('counts.counted') }}</th>
                @if (books()) {
                  <th scope="col" class="is-numeric">{{ t('counts.book') }}</th>
                  <th scope="col" class="is-numeric">{{ t('counts.difference') }}</th>
                }
                <th scope="col"><span class="visually-hidden">{{ t('counts.clear') }}</span></th>
              </tr>
            </thead>
            @for (item of v.items; track item.variantId) {
              <tbody>
                @for (p of item.parts; track partId(p); let first = $first) {
                  <tr>
                    @if (first) {
                      <th scope="rowgroup" class="item" [attr.rowspan]="item.parts.length + (offersNewBatch(v, item) ? 1 : 0)">
                        <strong>{{ primaryName(item) }}</strong>
                        @if (secondaryName(item); as s) { <div class="ws-help">{{ s }}</div> }
                      </th>
                    }
                    <td class="one-line">
                      @if (p.part === 'batch') {
                        <strong class="num">{{ p.batchNo }}</strong>
                        @if (p.expiryDate) { <div class="ws-help num">{{ p.expiryDate }}</div> }
                      } @else if (p.part === 'none') {
                        {{ t('stock.withoutBatch') }}
                      } @else {
                        <span aria-hidden="true">—</span>
                      }
                    </td>
                    <td class="is-numeric one-line">
                      @if (v.can.enter) {
                        <input
                          class="ws-input num qty"
                          inputmode="decimal"
                          autocomplete="off"
                          [attr.aria-label]="label(item, p)"
                          [attr.aria-invalid]="errors()[key(item, p)] ? 'true' : null"
                          [value]="typed(item, p)"
                          (input)="type(item, p, value($event))"
                          (keydown.enter)="save(item, p)"
                          (blur)="save(item, p)"
                        />
                      } @else {
                        <strong class="num">{{ p.countedText ?? '—' }}</strong>
                      }
                      <span class="unit">{{ unitName(item) }}</span>
                      @if (saved() === key(item, p)) { <div class="saved" role="status">✓ {{ t('counts.saved') }}</div> }
                      @if (errors()[key(item, p)]; as e) { <div class="ws-error">{{ e }}</div> }
                    </td>
                    @if (books()) {
                      <td class="is-numeric num">{{ p.bookText ?? '—' }}</td>
                      <td class="is-numeric">
                        @if (p.difference !== null) {
                          <strong class="num" [class.less]="p.difference < 0" [class.more]="p.difference > 0">{{ p.difference === 0 ? '0' : p.differenceText }}</strong>
                          @if (p.outdated) {
                            <div><span class="ws-pill ws-pill--danger" [attr.title]="t('counts.outdatedHelp')">{{ t('counts.outdated') }}</span></div>
                          } @else if (p.movedSince) {
                            <div class="ws-help">{{ t('counts.movedSince', { qty: signed(p.movedSince) }) }}</div>
                          }
                        } @else {
                          <span aria-hidden="true">—</span>
                        }
                      </td>
                    }
                    <td class="is-numeric act">
                      @if (v.can.enter && p.lineId) {
                        <button type="button" class="ws-btn ws-btn--ghost" [attr.aria-label]="t('counts.clear') + ': ' + label(item, p)" (click)="clear(item, p)" [disabled]="busy()">{{ t('counts.clear') }}</button>
                      }
                    </td>
                  </tr>
                }
                @if (offersNewBatch(v, item)) {
                  <tr class="found">
                    @if (item.parts.length === 0) {
                      <th scope="rowgroup" class="item">
                        <strong>{{ primaryName(item) }}</strong>
                        @if (secondaryName(item); as s) { <div class="ws-help">{{ s }}</div> }
                      </th>
                    }
                    <td [attr.colspan]="books() ? 5 : 3">
                      <form class="ws-row" (submit)="writeFound($event, item)">
                        <span class="ws-help found__what">{{ t('counts.newBatch') }}</span>
                        <input class="ws-input num batch-no" maxlength="40" [attr.aria-label]="t('stock.batchNo') + ': ' + primaryName(item)" [placeholder]="t('stock.batchNo')" [value]="found()[item.variantId]?.batchNo ?? ''" (input)="typeFound(item, 'batchNo', value($event))" />
                        <input class="ws-input num" type="date" [attr.aria-label]="t('stock.expiry') + ': ' + primaryName(item)" [value]="found()[item.variantId]?.expiryDate ?? ''" (input)="typeFound(item, 'expiryDate', value($event))" />
                        <input class="ws-input num qty" inputmode="decimal" [attr.aria-label]="t('counts.counted') + ': ' + primaryName(item) + ' · ' + t('stock.newBatch')" [placeholder]="t('counts.counted')" [value]="found()[item.variantId]?.qty ?? ''" (input)="typeFound(item, 'qty', value($event))" />
                        <button type="submit" class="ws-btn ws-btn--ghost" [disabled]="busy()">{{ t('counts.writeDown') }}</button>
                      </form>
                      @if (errors()[item.variantId + ':found']; as e) { <div class="ws-error">{{ e }}</div> }
                    </td>
                  </tr>
                }
              </tbody>
            } @empty {
              <tbody>
                <tr><td [attr.colspan]="books() ? 6 : 4" class="empty">{{ loading() ? t('common.loading') : t('counts.nothingHere') }}</td></tr>
              </tbody>
            }
          </table>
        </div>
        @if (v.more) { <p class="ws-help">{{ t('counts.limited', { count: v.items.length }) }}</p> }

        @if (v.can.post) {
          <section class="ws-card ws-stack ending">
            @if (ending() === 'post') {
              <p data-testid="post-ask">{{ (v.summary?.differences ?? 0) === 0 ? t('counts.postNone') : t('counts.postAsk', { no: v.countNo, differences: v.summary?.differences ?? 0 }) }}</p>
              <div class="ws-row">
                <button type="button" class="ws-btn ws-btn--primary" (click)="post()" [disabled]="busy()">{{ busy() ? t('common.loading') : t('counts.postConfirm') }}</button>
                <button type="button" class="ws-btn ws-btn--ghost" (click)="ending.set(null)">{{ t('common.cancel') }}</button>
              </div>
            } @else if (ending() === 'cancel') {
              <form class="ws-stack" (submit)="cancel($event)">
                <div class="ws-field">
                  <label class="ws-label" for="ct-reason">{{ t('counts.cancelReason') }}</label>
                  <input id="ct-reason" class="ws-input" minlength="3" maxlength="300" required aria-describedby="ct-reason-help" [value]="reason()" (input)="reason.set(value($event))" />
                  <span id="ct-reason-help" class="ws-help">{{ t('counts.cancelHelp') }}</span>
                </div>
                <div class="ws-row">
                  <button type="submit" class="ws-btn ws-btn--danger" [disabled]="busy() || reason().trim().length < 3">{{ busy() ? t('common.loading') : t('counts.cancelConfirm') }}</button>
                  <button type="button" class="ws-btn ws-btn--ghost" (click)="ending.set(null)">{{ t('common.cancel') }}</button>
                </div>
              </form>
            } @else {
              <div class="ws-row">
                <button type="button" class="ws-btn ws-btn--primary" (click)="askPost()" [disabled]="v.counted === 0">{{ t('counts.post') }}</button>
                <button type="button" class="ws-btn ws-btn--ghost" (click)="ending.set('cancel')">{{ t('counts.cancel') }}</button>
              </div>
            }
          </section>
        }
      } @else if (notice(); as n) {
        <div class="ws-banner ws-banner--error" role="status">{{ n.text }}</div>
      } @else {
        <p class="ws-help">{{ t('common.loading') }}</p>
      }
    </div>
  `,
  styles: `
    .progress { font-weight: 600; white-space: nowrap; }
    .stat { display: flex; flex-direction: column; gap: var(--space-1); }
    .stat__label { font-size: 13px; line-height: 18px; font-weight: 500; color: var(--ink-muted); }
    .stat__value { font-size: 28px; line-height: 36px; font-weight: 600; }
    .stat__value--alarm { color: var(--red-600); }
    .stat__note { font-size: 13px; line-height: 18px; color: var(--ink-subtle); }
    .controls { align-items: flex-end; }
    .search { flex: 1 1 240px; }
    .tick { display: inline-flex; align-items: center; gap: var(--space-2); min-height: var(--control); }
    .item { text-align: left; font-weight: 400; vertical-align: top; min-width: 160px; padding: 12px; border-bottom: 1px solid var(--border); background: var(--surface); color: var(--ink); font-size: 14px; line-height: 20px; white-space: normal; }
    .one-line { white-space: nowrap; }
    .qty { width: 104px; display: inline-block; }
    .batch-no { width: 150px; }
    .unit { margin-inline-start: var(--space-1); color: var(--ink-muted); }
    .saved { color: var(--green-600); font-size: 13px; line-height: 18px; }
    .less { color: var(--red-600); }
    .more { color: var(--green-600); }
    .act .ws-btn { padding-inline: var(--space-2); }
    .found td { background: var(--surface-2); }
    .found__what { flex: 1 1 200px; }
    .ending { margin-top: var(--space-2); }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
  `,
})
export class CountPage implements OnInit {
  readonly id = input.required<string>();
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);

  protected readonly view = signal<CountView | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly notice = signal<{ kind: 'error' | 'success'; text: string } | null>(null);
  protected readonly q = signal('');
  protected readonly show = signal<Show>('all');
  /** While a count is open the records' figures stay out of sight unless the reviewer asks for them. */
  protected readonly booksWanted = signal(false);
  /** What is being typed for each part, before it is saved. */
  protected readonly drafts = signal<Record<string, string>>({});
  protected readonly errors = signal<Record<string, string>>({});
  /** The part saved last, for the mark beside its field. */
  protected readonly saved = signal<string | null>(null);
  /** A batch found on the shelf that the sheet does not list, per item. */
  protected readonly found = signal<Record<string, { batchNo: string; expiryDate: string; qty: string }>>({});
  protected readonly ending = signal<'post' | 'cancel' | null>(null);
  protected readonly reason = signal('');
  protected readonly books = computed(() => {
    const v = this.view();
    return Boolean(v?.can.review) && (v?.status !== 'open' || this.booksWanted());
  });
  protected readonly shows = computed<Show[]>(() => (this.view()?.can.review ? ['all', 'uncounted', 'counted', 'differences'] : ['all', 'uncounted', 'counted']));
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly saving = new Set<string>();

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected when = (iso: string) => formatWhenInIndia(iso);
  protected inr = (amount: number) => formatInr(amount);
  protected key = (item: CountItemView, p: CountPartView) => partKey(item, p);
  /** A part within its item: enough to tell the rows of one item apart. */
  protected partId = (p: CountPartView) => `${p.part}:${p.batchId ?? ''}`;
  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected heading(v: CountView): string {
    const what = v.name ?? (v.category ? this.categoryName(v.category) : this.t('counts.everyItem'));
    return `${this.t('counts.no', { no: v.countNo })} · ${what}`;
  }
  protected categoryName(c: Category): string {
    return this.i18n.lang() === 'ta' && c.nameTa ? c.nameTa : c.name;
  }
  protected primaryName(i: CountItemView): string {
    return this.i18n.lang() === 'ta' && i.nameTa ? i.nameTa : i.name;
  }
  protected secondaryName(i: CountItemView): string | null {
    if (!i.nameTa) return null;
    return this.i18n.lang() === 'ta' ? i.name : i.nameTa;
  }
  protected unitName(i: CountItemView): string {
    return this.i18n.lang() === 'ta' && i.unit.nameTa ? i.unit.nameTa : i.unit.name;
  }
  /** What a field is for, said in full: "Counted: Milk 500 ml · M1". */
  protected label(item: CountItemView, p: CountPartView): string {
    const part = p.part === 'batch' ? ` · ${p.batchNo}` : p.part === 'none' ? ` · ${this.t('stock.withoutBatch')}` : '';
    return `${this.t('counts.counted')}: ${this.primaryName(item)}${part}`;
  }
  protected typed(item: CountItemView, p: CountPartView): string {
    return this.drafts()[partKey(item, p)] ?? p.countedText ?? '';
  }
  protected signed(n: number): string {
    return `${n > 0 ? '+' : '−'}${Math.abs(n)}`;
  }
  /** An item kept by batch can have a batch on the shelf that the records never had. */
  protected offersNewBatch(v: CountView, item: CountItemView): boolean {
    return v.can.enter && item.trackBatches;
  }

  async ngOnInit(): Promise<void> {
    await this.load();
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    try {
      const params = new URLSearchParams();
      if (this.q().trim()) params.set('q', this.q().trim());
      if (this.show() !== 'all') params.set('show', this.show());
      this.view.set(await this.api.get<CountView>(`/inventory/counts/${this.id()}?${params.toString()}`));
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.loading.set(false);
    }
  }

  /** The numbers at the top, after a line changed: the list below stays as it is, so nobody loses their place. */
  private async refreshTotals(): Promise<void> {
    try {
      const fresh = await this.api.get<CountView>(`/inventory/counts/${this.id()}?limit=1`);
      const v = this.view();
      if (v) this.view.set({ ...fresh, items: v.items, more: v.more });
    } catch {
      // The line itself was saved; the totals catch up with the next change.
    }
  }

  protected search(q: string): void {
    this.q.set(q);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.load(), 250);
  }

  protected pick(show: string): void {
    this.show.set((['all', 'uncounted', 'counted', 'differences'] as string[]).includes(show) ? (show as Show) : 'all');
    void this.load();
  }

  protected type(item: CountItemView, p: CountPartView, text: string): void {
    const key = partKey(item, p);
    this.drafts.update((d) => ({ ...d, [key]: text }));
    if (this.saved() === key) this.saved.set(null);
  }

  /** Save what was typed for a part, when the person presses Enter or moves on. Nothing typed, nothing saved. */
  protected async save(item: CountItemView, p: CountPartView): Promise<void> {
    const key = partKey(item, p);
    const text = (this.drafts()[key] ?? '').trim();
    if (text === '' || text === p.countedText || this.saving.has(key)) return;
    const qty = Number(text);
    if (!/^\d+(\.\d+)?$/.test(text) || !Number.isFinite(qty)) {
      this.errors.update((e) => ({ ...e, [key]: this.t('counts.error.quantity') }));
      return;
    }
    this.saving.add(key);
    try {
      const fresh = await this.api.put<CountItemView>(`/inventory/counts/${this.id()}/lines`, {
        variantId: item.variantId,
        countedQty: qty,
        batchId: p.part === 'batch' ? p.batchId : p.part === 'none' ? 'none' : undefined,
      });
      this.put(fresh);
      this.drafts.update((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== key)));
      this.errors.update((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== key)));
      this.saved.set(key);
      await this.refreshTotals();
    } catch (error) {
      this.errors.update((e) => ({ ...e, [key]: this.messageFor(error) }));
    } finally {
      this.saving.delete(key);
    }
  }

  protected async clear(item: CountItemView, p: CountPartView): Promise<void> {
    if (!p.lineId) return;
    const key = partKey(item, p);
    this.busy.set(true);
    try {
      this.put(await this.api.delete<CountItemView>(`/inventory/counts/${this.id()}/lines/${p.lineId}`));
      this.drafts.update((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== key)));
      this.saved.set(null);
      await this.refreshTotals();
    } catch (error) {
      this.errors.update((e) => ({ ...e, [key]: this.messageFor(error) }));
    } finally {
      this.busy.set(false);
    }
  }

  protected typeFound(item: CountItemView, field: 'batchNo' | 'expiryDate' | 'qty', text: string): void {
    this.found.update((f) => ({ ...f, [item.variantId]: { ...(f[item.variantId] ?? { batchNo: '', expiryDate: '', qty: '' }), [field]: text } }));
  }

  /** A batch on the shelf that the sheet does not list: its number, its date if it has one, and how many. */
  protected async writeFound(event: Event, item: CountItemView): Promise<void> {
    event.preventDefault();
    const key = `${item.variantId}:found`;
    const typed = this.found()[item.variantId] ?? { batchNo: '', expiryDate: '', qty: '' };
    const qty = Number(typed.qty);
    if (!typed.batchNo.trim()) return void this.errors.update((e) => ({ ...e, [key]: this.t('stock.error.batchNoNeeded') }));
    if (!/^\d+(\.\d+)?$/.test(typed.qty.trim()) || !Number.isFinite(qty)) return void this.errors.update((e) => ({ ...e, [key]: this.t('counts.error.quantity') }));
    this.busy.set(true);
    try {
      this.put(await this.api.put<CountItemView>(`/inventory/counts/${this.id()}/lines`, { variantId: item.variantId, countedQty: qty, batch: { batchNo: typed.batchNo.trim(), expiryDate: typed.expiryDate || undefined } }));
      this.found.update((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k !== item.variantId)));
      this.errors.update((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== key)));
      await this.refreshTotals();
    } catch (error) {
      this.errors.update((e) => ({ ...e, [key]: this.messageFor(error) }));
    } finally {
      this.busy.set(false);
    }
  }

  /** Put an item's fresh state in its place on the sheet. */
  private put(fresh: CountItemView): void {
    const v = this.view();
    if (v) this.view.set({ ...v, items: v.items.map((i) => (i.variantId === fresh.variantId ? fresh : i)) });
  }

  /** Before posting, the person sees what posting will write. */
  protected askPost(): void {
    this.notice.set(null);
    this.booksWanted.set(true);
    this.ending.set('post');
  }

  protected async post(): Promise<void> {
    this.busy.set(true);
    this.notice.set(null);
    try {
      const posted = await this.api.post<CountView>(`/inventory/counts/${this.id()}/post`);
      // The count now says itself that it is posted, by whom and when.
      this.ending.set(null);
      this.saved.set(null);
      this.q.set('');
      this.show.set('all');
      this.view.set(posted);
    } catch (error) {
      this.ending.set(null);
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
      // What stands in the way is marked on the sheet: show it as it is now.
      await this.load();
    } finally {
      this.busy.set(false);
    }
  }

  protected async cancel(event: Event): Promise<void> {
    event.preventDefault();
    this.busy.set(true);
    this.notice.set(null);
    try {
      const cancelled = await this.api.post<CountView>(`/inventory/counts/${this.id()}/cancel`, { reason: this.reason().trim() });
      this.ending.set(null);
      this.saved.set(null);
      this.view.set(cancelled);
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  /** The names in an error that lists items or parts, in the reader's language. */
  private named(list: unknown): string {
    const rows = Array.isArray(list) ? (list as Array<{ name?: string; nameTa?: string | null; batchNo?: string | null }>) : [];
    return rows.map((r) => `${this.i18n.lang() === 'ta' && r.nameTa ? r.nameTa : (r.name ?? '')}${r.batchNo ? ` (${r.batchNo})` : ''}`).join(', ');
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === 'BRANCH_CLOSED') return this.t('errors.branchClosed');
      if (error.code === 'BRANCH_NOT_ALLOWED') return this.t('errors.branchNotAllowed');
      if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
      if (error.code === 'COUNT_OUTDATED') return this.t('counts.error.outdated', { items: this.named(error.details['lines']) });
      if (error.code === 'NEGATIVE_STOCK') return this.t('counts.error.belowZero', { items: this.named(error.details['items']) });
      if (error.code === 'COUNT_CLOSED') return this.t('counts.error.closed');
      if (error.code === 'COUNT_EMPTY') return this.t('counts.error.empty');
      if (error.code === 'COUNT_NOT_FOUND') return this.t('counts.error.notFound');
      if (error.code === 'NOT_IN_COUNT') return this.t('counts.error.notInCount');
      if (error.code === 'COUNT_DECIMALS') return Number(error.details['decimals']) === 0 ? this.t('stock.error.whole') : this.t('stock.error.decimals', { decimals: Number(error.details['decimals']) });
      if (error.code === 'BATCH_MISMATCH') return this.t('stock.error.batchMismatch');
      if (error.code === 'BATCH_REQUIRED') return this.t('stock.error.batchRequired');
      if (error.code === 'BATCH_NOT_FOUND') return this.t('stock.error.batchNotFound');
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('errors.forbidden');
      if (error.errors.some((e) => e.field === 'countedQty')) return this.t('counts.error.quantity');
      if (error.errors.some((e) => e.field === 'batch.batchNo')) return this.t('stock.error.batchNoNeeded');
    }
    return this.t('errors.generic');
  }
}
