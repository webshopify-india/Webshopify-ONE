import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject, input, output, signal } from '@angular/core';
import { formatInr, posDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import { QUICK_KEYS, type CounterBridge, type Item, type QuickKey } from '../../counter/contract';

/** Which items have a key of their own at this counter: goods without a barcode, and what is sold all day. */
@Component({
  selector: 'ws-quick-keys',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'key($event)' },
  template: `
    <main>
      <div class="card">
        <h1>{{ t('quick.title') }}</h1>
        <p class="hint">{{ t('quick.how') }}</p>
        <div aria-live="polite">@if (told(); as n) { <div class="ws-banner" [class.ws-banner--error]="n.error" [class.ws-banner--success]="!n.error" data-testid="told">{{ n.text }}</div> }</div>
        <form (submit)="$event.preventDefault(); enter()">
          <div class="field"><label for="quick-find">{{ t('quick.find') }}</label><input id="quick-find" class="ws-input" type="text" autocomplete="off" spellcheck="false" [value]="text()" (input)="search($any($event.target).value)" [attr.aria-controls]="found().length ? 'quick-found' : null" [attr.aria-activedescendant]="found().length ? 'quick-found-' + at() : null" /></div>
          @if (found().length) {
            <ul id="quick-found" class="found" role="listbox" [attr.aria-label]="t('quick.find')">
              @for (f of found(); track f.variantId; let i = $index) { <li [id]="'quick-found-' + i" role="option" [attr.aria-selected]="i === at()" (mousedown)="$event.preventDefault(); add(i)" data-testid="quick-found"><strong>{{ nameOf(f) }}</strong><span class="num">{{ inr(f.pricePaise) }} / {{ t('unit.' + f.unit) }}</span></li> }
            </ul>
          }
        </form>
        <ol class="keys">
          @for (k of keys(); track k.variantId; let i = $index) {
            <li data-testid="quick-key">
              <kbd>Alt {{ i > 9 ? '⇧ ' : '' }}{{ (i + 1) % 10 }}</kbd>
              <span class="name">{{ k.item ? nameOf(k.item) : t('quick.none') }}</span>
              <button type="button" class="ws-btn ws-btn--ghost" [disabled]="i === 0" [attr.aria-label]="t('quick.up') + ': ' + label(k)" (click)="move(i, -1)">↑</button>
              <button type="button" class="ws-btn ws-btn--ghost" [disabled]="i === keys().length - 1" [attr.aria-label]="t('quick.down') + ': ' + label(k)" (click)="move(i, 1)">↓</button>
              <button type="button" class="ws-btn ws-btn--ghost off" [attr.aria-label]="t('quick.off') + ': ' + label(k)" (click)="take(i)">{{ t('quick.off') }}</button>
            </li>
          } @empty { <li class="hint">{{ t('quick.empty') }}</li> }
        </ol>
        <div class="row"><button type="button" class="ws-btn ws-btn--ghost back" (click)="closed.emit()">{{ t('setup.back') }} <kbd>Esc</kbd></button></div>
      </div>
    </main>
  `,
  styleUrls: ['./setup.scss', './shift.scss'],
  styles: `
    form { position: relative; }
    form .field { max-width: none; }
    .found { margin: var(--space-1) 0 0; padding: var(--space-1); list-style: none; border: 1px solid var(--border-strong); border-radius: var(--radius-md); }
    .found li { display: flex; justify-content: space-between; gap: var(--space-3); padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm); cursor: pointer; }
    .found li[aria-selected='true'] { background: var(--brand-600); color: var(--ink-inverse); }
    .keys { margin: 0; padding: 0; list-style: none; }
    .keys li { display: flex; align-items: center; gap: var(--space-2); min-height: 48px; border-top: 1px solid var(--border); }
    .name { flex: 1; min-width: 0; overflow-wrap: anywhere; font-weight: 600; }
    .off { color: var(--red-600); }
    kbd { margin: 0; min-width: 56px; white-space: nowrap; }
  `,
})
export class QuickKeysPage implements OnInit {
  readonly lang = input.required<Lang>();
  readonly closed = output<void>();
  private readonly page = inject(DOCUMENT);
  private readonly counter = this.page.defaultView?.counter as CounterBridge;
  protected readonly keys = signal<QuickKey[]>([]);
  protected readonly text = signal('');
  protected readonly found = signal<Item[]>([]);
  protected readonly at = signal(0);
  protected readonly told = signal<{ error: boolean; text: string } | null>(null);
  private searchNo = 0;
  /** Settled once the list is that of the text in the field. */
  private looking: Promise<unknown> = Promise.resolve();

  protected t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, this.lang(), key, params);
  protected inr = (paise: number) => formatInr(paise / 100);
  protected nameOf = (i: Item) => (this.lang() === 'ta' && i.nameTa ? i.nameTa : i.name);
  protected label = (k: QuickKey) => (k.item ? this.nameOf(k.item) : this.t('quick.none'));

  async ngOnInit(): Promise<void> {
    this.focus();
    this.keys.set(await this.counter.quickKeys().catch(() => []));
  }

  private focus(): void {
    setTimeout(() => this.page.querySelector<HTMLInputElement>('#quick-find')?.focus());
  }

  protected key(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      return this.closed.emit();
    }
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!by || this.found().length === 0) return;
    event.preventDefault();
    this.at.update((n) => Math.max(0, Math.min(this.found().length - 1, n + by)));
  }

  protected search(text: string): void {
    this.text.set(text);
    this.told.set(null);
    const no = ++this.searchNo;
    if (!text.trim()) return this.found.set([]);
    // By name, or by a barcode where it has one.
    this.looking = Promise.all([this.counter.search(text), this.counter.scan(text)]).then(([items, one]) => {
      if (no !== this.searchNo) return;
      this.found.set(one && !items.some((i) => i.variantId === one.variantId) ? [one, ...items] : items);
      this.at.set(0);
    }, () => this.told.set({ error: true, text: this.t('stopped') }));
  }

  /** Enter may come before the list of the text just typed: it takes nothing from the list before. */
  protected async enter(): Promise<void> {
    const no = this.searchNo;
    await this.looking;
    if (no === this.searchNo) this.add();
  }

  protected add(i = this.at()): void {
    const item = this.found()[i];
    if (!item) return this.told.set({ error: true, text: this.t(this.text().trim() ? 'quick.notFound' : 'quick.find') });
    if (this.keys().some((k) => k.variantId === item.variantId)) return this.told.set({ error: true, text: this.t('quick.already') });
    if (this.keys().length >= QUICK_KEYS) return this.told.set({ error: true, text: this.t('quick.full', { count: QUICK_KEYS }) });
    void this.keep([...this.ids(), item.variantId]);
  }

  protected move(i: number, by: 1 | -1): void {
    const ids = this.ids();
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    void this.keep(ids);
  }

  protected take(i: number): void {
    void this.keep(this.ids().filter((_, k) => k !== i));
  }

  private ids = () => this.keys().map((k) => k.variantId);

  private async keep(ids: string[]): Promise<void> {
    try {
      this.keys.set(await this.counter.setQuickKeys(ids));
      this.text.set('');
      this.found.set([]);
      this.told.set({ error: false, text: this.t('quick.saved') });
    } catch {
      this.told.set({ error: true, text: this.t('stopped') });
    }
    this.focus();
  }
}
