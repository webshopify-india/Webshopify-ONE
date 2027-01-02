import { CSP_NONCE, ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, effect, inject, signal, viewChild } from '@angular/core';
import { SITE_ITEMS_MAX, SITE_ITEM_PICTURES_MAX, SITE_PICTURES_MAX, type SiteDetails, type SiteGallery, type SiteItem, type SiteView } from '@webshopify-one/contracts';
import { formatInr } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';
import { smaller } from './photo';

type TextField = 'name' | 'nameTa' | 'about' | 'aboutTa' | 'address' | 'addressTa' | 'phone' | 'whatsapp' | 'hoursNote' | 'hoursNoteTa' | 'legalName' | 'email' | 'branches' | 'fssai' | 'officerName' | 'officerRole' | 'officerPhone' | 'returns' | 'returnsTa';

/** The shop's own website (ADR-049): what it says, which items stand on it, how it looks, and whether it is out. */
@Component({
  selector: 'ws-website-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header>
        <h1 class="ws-page-title">{{ t('website.title') }}</h1>
        <p class="ws-page-subtitle">{{ t('website.subtitle') }}</p>
      </header>
      @if (notice(); as n) {
        <div class="ws-banner" [attr.role]="n.error ? 'alert' : 'status'" [class.ws-banner--error]="n.error" [class.ws-banner--success]="!n.error">{{ n.text }}</div>
      }

      @if (view(); as v) {
        <section class="ws-card ws-stack" aria-labelledby="w-state">
          <h2 id="w-state" data-testid="site-state">{{ t(v.blocked ? 'website.state.blocked' : v.publishedAt ? (v.changed ? 'website.state.changed' : 'website.state.live') : 'website.state.none') }}</h2>
          @if (v.blocked) { <p data-testid="site-blocked">{{ t('website.blocked', { why: v.blocked }) }}</p> }
          @if (v.publishedAt && v.zone && !v.blocked) { <p><a [href]="'https://' + v.slug + '.' + v.zone + '/'" target="_blank" rel="noopener">{{ v.slug }}.{{ v.zone }}</a></p> }
          @if (!v.zone) { <p data-testid="site-not-open">{{ t('website.notOpen') }}</p> }
          @if (v.demo) { <p class="ws-help">{{ t('website.demo') }}</p> }
          @if (dirty()) { <p class="ws-help">{{ t('website.saveFirst') }}</p> }
          @if (asking()) {
            <p>{{ t('website.unpublishAsk') }}</p>
            <div class="ws-row">
              <button type="button" class="ws-btn ws-btn--danger" [disabled]="busy()" (click)="unpublish()">{{ t('website.unpublishYes') }}</button>
              <button type="button" class="ws-btn ws-btn--ghost" (click)="asking.set(false)">{{ t('common.cancel') }}</button>
            </div>
          } @else {
            <div class="ws-row">
              @if (!v.publishedAt || v.changed) { <button type="button" class="ws-btn ws-btn--primary" [disabled]="busy() || dirty() || !v.zone || !v.saved || v.blocked !== null" (click)="publish()">{{ t(v.publishedAt ? 'website.publishAgain' : 'website.publish') }}</button> }
              @if (v.publishedAt) { <button type="button" class="ws-btn ws-btn--ghost" [disabled]="busy()" (click)="asking.set(true)">{{ t('website.unpublish') }}</button> }
            </div>
          }
        </section>

        @if (form(); as f) {
          <form class="ws-card ws-stack" novalidate (submit)="save($event)">
            <h2>{{ t('website.words') }}</h2>
            <p class="ws-help">{{ t('website.oneLanguage') }}</p>
            <div class="ws-field">
              <label class="ws-label" for="w-slug">{{ t('website.address') }}</label>
              <div class="slug"><input id="w-slug" class="ws-input" maxlength="40" autocapitalize="none" spellcheck="false" [value]="slug()" [readOnly]="v.publishedAt !== null" (input)="slug.set(value($event)); dirty.set(true)" [attr.aria-invalid]="bad('slug')" aria-describedby="w-slug-help" />@if (v.zone) { <span>.{{ v.zone }}</span> }</div>
              <span class="ws-help" id="w-slug-help">{{ t('website.addressHelp') }}</span>
            </div>
            <div class="pairs">
              @for (x of names; track x.field) {
                <div class="ws-field"><label class="ws-label" [attr.for]="'w-' + x.field">{{ t(x.label) }}</label>
                  @if (x.lines) { <textarea class="ws-input" rows="4" [id]="'w-' + x.field" [attr.lang]="x.lang" [attr.maxlength]="x.max" [value]="f[x.field] ?? ''" (input)="set(x.field, value($event))" [attr.aria-invalid]="bad(x.field)"></textarea> }
                  @else { <input class="ws-input" [id]="'w-' + x.field" [attr.lang]="x.lang" [attr.maxlength]="x.max" [value]="f[x.field] ?? ''" (input)="set(x.field, value($event))" [attr.aria-invalid]="bad(x.field)" /> }</div>
              }
            </div>
            <h2>{{ t('website.contact') }}</h2>
            <p class="ws-help" id="w-public">{{ t('website.public') }}</p>
            <div class="pairs">
              <div class="ws-field"><label class="ws-label" for="w-phone">{{ t('website.phone') }}</label><input id="w-phone" class="ws-input num" type="tel" maxlength="20" aria-describedby="w-public" [value]="f.phone ?? ''" (input)="set('phone', value($event))" [attr.aria-invalid]="bad('phone')" /></div>
              <div class="ws-field"><label class="ws-label" for="w-whatsapp">{{ t('website.whatsapp') }}</label><input id="w-whatsapp" class="ws-input num" type="tel" maxlength="20" aria-describedby="w-public" [value]="f.whatsapp ?? ''" (input)="set('whatsapp', value($event))" [attr.aria-invalid]="bad('whatsapp')" /></div>
              @for (x of places; track x.field) {
                <div class="ws-field"><label class="ws-label" [attr.for]="'w-' + x.field">{{ t(x.label) }}</label><textarea class="ws-input" rows="3" maxlength="300" [id]="'w-' + x.field" [attr.lang]="x.lang" [value]="f[x.field] ?? ''" (input)="set(x.field, value($event))" [attr.aria-invalid]="bad(x.field)"></textarea></div>
              }
            </div>
            <h2>{{ t('website.about') }}</h2>
            <p class="ws-help">{{ t('website.aboutHelp') }}</p>
            <div class="pairs">
              @for (x of seller; track x.field) {
                <div class="ws-field"><label class="ws-label" [attr.for]="'w-' + x.field">{{ t('website.' + x.field) }}</label>
                  @if (x.lines) { <textarea class="ws-input" rows="4" [id]="'w-' + x.field" [attr.lang]="x.lang" [attr.maxlength]="x.max" [value]="f[x.field] ?? ''" (input)="set(x.field, value($event))" [attr.aria-invalid]="bad(x.field)"></textarea> }
                  @else { <input class="ws-input" [type]="x.type" [id]="'w-' + x.field" [attr.maxlength]="x.max" [value]="f[x.field] ?? ''" (input)="set(x.field, value($event))" [attr.aria-invalid]="bad(x.field)" /> }</div>
              }
            </div>
            <p class="ws-help">{{ t('website.returnsHelp') }}</p>
            <h2>{{ t('website.hours') }}</h2>
            <div class="days">
              @for (h of f.hours; track $index; let i = $index) {
                <fieldset class="day">
                  <legend class="visually-hidden">{{ t('website.day' + i) }}</legend>
                  <label class="tick"><input type="checkbox" [checked]="h !== null" (change)="setDay(i, $any($event.target).checked ? { open: '09:00', close: '21:00' } : null)" /> {{ t('website.day' + i) }}<span class="visually-hidden"> {{ t('website.open') }}</span></label>
                  @if (h) {
                    <input type="time" class="ws-input num" [attr.aria-label]="t('website.from')" [value]="h.open" (change)="setDay(i, { open: value($event), close: h.close })" [attr.aria-invalid]="bad('hours.' + i)" />
                    <input type="time" class="ws-input num" [attr.aria-label]="t('website.to')" [value]="h.close" (change)="setDay(i, { open: h.open, close: value($event) })" [attr.aria-invalid]="bad('hours.' + i)" />
                  }
                </fieldset>
              }
            </div>
            <div><button type="button" class="ws-btn ws-btn--secondary" (click)="copyMonday()">{{ t('website.copyDay') }}</button></div>
            <div class="pairs">
              @for (x of notes; track x.field) {
                <div class="ws-field"><label class="ws-label" [attr.for]="'w-' + x.field">{{ t(x.label) }}</label><input class="ws-input" maxlength="160" [id]="'w-' + x.field" [attr.lang]="x.lang" [value]="f[x.field] ?? ''" (input)="set(x.field, value($event))" aria-describedby="w-note-help" /></div>
              }
            </div>
            <span class="ws-help" id="w-note-help">{{ t('website.hoursNoteHelp') }}</span>
            <div class="ws-field">
              <label class="ws-label" for="w-lang">{{ t('website.lang') }}</label>
              <select id="w-lang" class="ws-select" (change)="patch({ lang: value($event) === 'en' ? 'en' : 'ta' })"><option value="ta" lang="ta" [selected]="f.lang === 'ta'">தமிழ்</option><option value="en" lang="en" [selected]="f.lang === 'en'">English</option></select>
            </div>
            <label class="tick"><input type="checkbox" [checked]="f.showPrices" (change)="patch({ showPrices: $any($event.target).checked })" /> {{ t('website.showPrices') }}</label>
            <div><button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy()">{{ busy() ? t('common.loading') : t('website.save') }}</button></div>
          </form>
        }

        <section class="ws-card ws-stack" aria-labelledby="w-photo">
          <h2 id="w-photo">{{ t('website.photo') }}</h2>
          <p class="ws-help">{{ t('website.photoHelp') }}</p>
          @if (v.picture) { <img class="photo" [src]="v.picture" [alt]="t('website.photo')" data-testid="site-photo" /> }
          <div class="ws-row">
            <button type="button" class="ws-btn ws-btn--secondary" [disabled]="busy()" (click)="ask(null)">{{ t(v.picture ? 'website.photoOther' : 'website.photoChoose') }}</button>
            @if (v.picture) { <button type="button" class="ws-btn ws-btn--ghost" [disabled]="busy()" (click)="drop()">{{ t('website.photoDrop') }}</button> }
          </div>
          <input #file type="file" class="visually-hidden" tabindex="-1" aria-hidden="true" accept="image/*" data-testid="site-file" (change)="sent($event)" />
        </section>

        <section class="ws-card ws-stack" aria-labelledby="w-items">
          <h2 id="w-items">{{ t('website.items') }}</h2>
          <p role="status" data-testid="site-items">{{ t('website.itemsCount', { shown: v.items.shown, all: v.items.all }) }} @if (v.items.shown > max) { {{ t('website.itemsMax', { max }) }} }</p>
          <p class="ws-help">{{ t('website.itemsHelp') }}</p>
          @if (v.items.keptOff) { <p class="ws-help" data-testid="site-kept-off">{{ t('website.keptOff', { count: v.items.keptOff }) }}</p> }
          <p class="ws-help">{{ t('website.yourWords') }}</p>
          <p class="ws-help">{{ t('website.itemPhotos', { max: photosMax }) }}</p>
          <div class="ws-row">
            <button type="button" class="ws-btn ws-btn--secondary" [disabled]="busy() || v.items.shown === v.items.all - v.items.keptOff" (click)="show({ shown: true, all: true })">{{ t('website.showAll') }}</button>
            <button type="button" class="ws-btn ws-btn--ghost" [disabled]="busy() || !v.items.shown" (click)="show({ shown: false, all: true })">{{ t('website.hideAll') }}</button>
          </div>
          <div class="ws-field"><label class="ws-label" for="w-find">{{ t('website.find') }}</label><input id="w-find" class="ws-input" type="search" [value]="query()" (input)="find(value($event))" /></div>
          <ul class="items">
            @for (i of items(); track i.id) {
              <li><label class="tick"><input type="checkbox" [checked]="i.shown" [disabled]="i.keptOff !== null" [attr.aria-describedby]="i.keptOff ? 'w-off-' + i.id : null" (change)="show({ shown: $any($event.target).checked, ids: [i.id] })" /> <span>{{ nameOf(i) }}@if (i.keptOff) { <small class="ws-help" [id]="'w-off-' + i.id">{{ t('website.off.' + i.keptOff) }}</small> }</span></label><span class="num">{{ inr(i.price) }}</span>
                @if (!i.keptOff) {
                  <button type="button" class="pic" [disabled]="busy()" (click)="openItem(i)" [attr.aria-expanded]="open() === i.id" [attr.aria-label]="t('website.pictures') + ': ' + nameOf(i)">@if (i.picture) { <img [src]="i.picture" alt="" width="40" height="40" /> } @else { {{ t('website.photoShort') }} }</button>
                }
                @if (open() === i.id) {
                  <div class="gallery" role="group" [attr.aria-label]="t('website.pictures') + ': ' + nameOf(i)">
                    @for (p of gallery(); track p.key; let n = $index) {
                      <figure>
                        <img [src]="p.picture" [alt]="t('website.pictureNo', { n: n + 1 })" width="96" height="96" />
                        <figcaption>
                          @if (n === 0) { <span class="ws-help">{{ t('website.pictureFirst') }}</span> }
                          @else { <button type="button" class="pic" [disabled]="busy()" (click)="putFirst(i, p.key)" [attr.aria-label]="t('website.pictureMakeFirst') + ': ' + t('website.pictureNo', { n: n + 1 })">{{ t('website.pictureMakeFirst') }}</button> }
                          <button type="button" class="pic" [disabled]="busy()" (click)="dropOne(i, p.key)" [attr.aria-label]="t('website.photoDrop') + ': ' + t('website.pictureNo', { n: n + 1 })">✕</button>
                        </figcaption>
                      </figure>
                    }
                    @if (gallery().length < picturesMax) { <button type="button" class="ws-btn ws-btn--secondary" [disabled]="busy()" (click)="ask(i)">{{ t('website.photoChoose') }}</button> }
                    <span class="ws-help">{{ t('website.picturesHelp', { max: picturesMax }) }}</span>
                  </div>
                }</li>
            } @empty { <li>{{ t('website.noItems') }}</li> }
          </ul>
          @if (items().length === 200) { <p class="ws-help">{{ t('website.firstOnly') }}</p> }
        </section>

        <section class="ws-card ws-stack" aria-labelledby="w-preview">
          <div class="ws-row ws-row--between"><h2 id="w-preview">{{ t('website.preview') }}</h2>
            <div class="ws-row">
              <button type="button" class="ws-btn ws-btn--secondary" lang="ta" [attr.aria-pressed]="shownLang() === 'ta'" (click)="look('ta')">தமிழ்</button>
              <button type="button" class="ws-btn ws-btn--secondary" lang="en" [attr.aria-pressed]="shownLang() === 'en'" (click)="look('en')">English</button>
            </div>
          </div>
          <!-- The very page a visitor gets, shut in: no script, no way out of the frame, no part in this site. -->
          <iframe #frame class="frame" sandbox="" [title]="t('website.preview')"></iframe>
        </section>
      } @else if (!notice()) { <p class="ws-help">{{ t('common.loading') }}</p> }
    </div>
  `,
  styles: `
    h2 { margin: 0; font-size: 18px; line-height: 26px; }
    p { margin: 0; overflow-wrap: anywhere; }
    textarea { min-height: 88px; padding-block: var(--space-2); resize: vertical; }
    .pairs { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); gap: var(--space-4); }
    [aria-pressed='true'] { background: var(--brand-50); border-color: var(--brand-600); color: var(--brand-800); }
    .slug { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
    .slug input { flex: 1 1 180px; max-width: 360px; }
    .days { display: grid; gap: var(--space-2); }
    .day { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2) var(--space-3); min-height: 44px; margin: 0; padding: 0; border: 0; }
    .day .tick { flex: 0 0 150px; }
    .day .ws-input { width: 140px; }
    .tick { display: inline-flex; align-items: center; gap: var(--space-2); min-height: 44px; min-width: 0; }
    .tick input { width: 20px; height: 20px; flex: 0 0 auto; }
    .items { list-style: none; margin: 0; padding: 0; max-height: 440px; overflow-y: auto; border-block: 1px solid var(--border); }
    .items li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-3); min-height: 44px; padding-right: var(--space-3); border-bottom: 1px solid var(--border); }
    .photo { display: block; justify-self: start; align-self: flex-start; max-width: 100%; max-height: 260px; width: auto; height: auto; border-radius: var(--radius-md); }
    .items .tick { flex: 1 1 200px; }
    .items .pic { flex: 0 0 64px; }
    .gallery .pic { flex: 0 1 auto; }
    .gallery { flex: 1 1 100%; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); padding: 0 0 var(--space-3) var(--space-6); }
    .gallery figure { margin: 0; }
    .gallery figcaption { display: flex; align-items: center; justify-content: space-between; min-height: 44px; }
    .pic { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; height: 44px; padding: 0 var(--space-2); font: inherit; font-size: 14px; color: var(--brand-700); background: none; border: 1px solid transparent; border-radius: var(--radius-md); cursor: pointer; }
    .pic:hover { border-color: var(--border); }
    .pic img { display: block; border-radius: 4px; }
    .items small { display: block; }
    .frame { width: 100%; height: 640px; border: 1px solid var(--border); border-radius: var(--radius-md); background: #fff; }
  `,
})
export class WebsitePage implements OnInit {
  private readonly api = inject(ApiService);
  protected readonly i18n = inject(I18nService);
  private readonly nonce = inject(CSP_NONCE, { optional: true });
  private readonly frame = viewChild<ElementRef<HTMLIFrameElement>>('frame');

  private readonly file = viewChild<ElementRef<HTMLInputElement>>('file');
  /** Whose picture is being chosen: an item's, or the shop's (null). */
  private chosenFor: SiteItem | null = null;

  protected readonly max = SITE_ITEMS_MAX;
  protected readonly photosMax = SITE_PICTURES_MAX;
  protected readonly picturesMax = SITE_ITEM_PICTURES_MAX;
  /** The item whose pictures are laid out. */
  protected readonly open = signal<string | null>(null);
  protected readonly gallery = signal<SiteGallery['pictures']>([]);
  protected nameOf = (i: SiteItem): string => (this.i18n.lang() === 'ta' ? i.nameTa || i.name : i.name);
  protected readonly names = [
    { field: 'nameTa', label: 'website.nameTa', lang: 'ta', max: 80, lines: false },
    { field: 'name', label: 'website.name', lang: 'en', max: 80, lines: false },
    { field: 'aboutTa', label: 'website.aboutTa', lang: 'ta', max: 600, lines: true },
    { field: 'about', label: 'website.aboutEn', lang: 'en', max: 600, lines: true },
  ] as const;
  protected readonly places = [{ field: 'addressTa', label: 'website.placeTa', lang: 'ta' }, { field: 'address', label: 'website.placeEn', lang: 'en' }] as const;
  /** What the law asks of a website that takes orders (ADR-061). */
  protected readonly seller = [
    { field: 'legalName', type: 'text', lang: null, max: 120, lines: false },
    { field: 'email', type: 'email', lang: null, max: 120, lines: false },
    { field: 'fssai', type: 'text', lang: null, max: 20, lines: false },
    { field: 'officerName', type: 'text', lang: null, max: 80, lines: false },
    { field: 'officerRole', type: 'text', lang: null, max: 80, lines: false },
    { field: 'officerPhone', type: 'tel', lang: null, max: 20, lines: false },
    { field: 'branches', type: 'text', lang: null, max: 1000, lines: true },
    { field: 'returnsTa', type: 'text', lang: 'ta', max: 600, lines: true },
    { field: 'returns', type: 'text', lang: 'en', max: 600, lines: true },
  ] as const;
  protected readonly notes = [{ field: 'hoursNoteTa', label: 'website.hoursNoteTa', lang: 'ta' }, { field: 'hoursNote', label: 'website.hoursNote', lang: 'en' }] as const;

  protected readonly view = signal<SiteView | null>(null);
  protected readonly form = signal<SiteDetails | null>(null);
  protected readonly slug = signal('');
  protected readonly dirty = signal(false);
  protected readonly items = signal<SiteItem[]>([]);
  protected readonly query = signal('');
  protected readonly busy = signal(false);
  protected readonly asking = signal(false);
  protected readonly notice = signal<{ text: string; error: boolean } | null>(null);
  private readonly wrong = signal<readonly string[]>([]);
  private readonly html = signal('');
  private readonly chosenLang = signal<'ta' | 'en' | null>(null);
  protected readonly shownLang = computed(() => this.chosenLang() ?? this.view()?.details.lang ?? 'ta');
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = formatInr;
  protected value = (event: Event): string => (event.target as HTMLInputElement).value;
  protected bad = (field: string): 'true' | null => (this.wrong().includes(field) ? 'true' : null);

  constructor() {
    // This page's policy holds inside the frame too; the preview's one style carries this page's nonce.
    effect(() => {
      const el = this.frame()?.nativeElement;
      const style = this.nonce ? `<style nonce="${this.nonce}">` : '<style>';
      if (el) el.setAttribute('srcdoc', this.html().replace('<style>', style));
    });
  }

  ngOnInit(): void {
    void this.run(async () => {
      this.take(await this.api.get<SiteView>('/site'));
      await Promise.all([this.list(), this.draw()]);
    });
  }

  protected set(field: TextField, text: string): void {
    this.patch({ [field]: text });
  }

  protected patch(change: Partial<SiteDetails>): void {
    this.form.update((f) => (f ? { ...f, ...change } : f));
    this.dirty.set(true);
  }

  protected setDay(day: number, hours: SiteDetails['hours'][number]): void {
    this.patch({ hours: (this.form()?.hours ?? []).map((h, i) => (i === day ? hours : h)) });
  }

  protected copyMonday(): void {
    const first = this.form()?.hours[0] ?? null;
    this.patch({ hours: Array.from({ length: 7 }, () => (first ? { ...first } : null)) });
  }

  protected save(event: Event): void {
    event.preventDefault();
    void this.run(async () => {
      this.take(await this.api.put<SiteView>('/site', { slug: this.slug(), details: this.form() }));
      await this.draw();
    }, 'website.saved');
  }

  protected publish(): void {
    void this.run(async () => this.take(await this.api.post<SiteView>('/site/publish')), 'website.published');
  }

  protected unpublish(): void {
    void this.run(async () => {
      const v = await this.api.post<SiteView>('/site/unpublish');
      // Words being written stay as they are.
      this.view.set(v);
      this.asking.set(false);
    }, 'website.unpublished');
  }

  protected show(what: { shown: boolean; all?: true; ids?: string[] }): void {
    void this.run(async () => {
      try {
        const counts = await this.api.put<SiteView['items']>('/site/items', what);
        this.view.update((v) => (v ? { ...v, items: counts } : v));
      } finally {
        // Also after a refusal: the ticks show what is kept.
        await this.list();
      }
      await this.draw();
    });
  }

  protected ask(item: SiteItem | null): void {
    const el = this.file()?.nativeElement;
    if (!el) return;
    this.chosenFor = item;
    // The same file chosen again is a choice as well.
    el.value = '';
    el.click();
  }

  protected sent(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    const item = this.chosenFor;
    if (!file) return;
    void this.run(async () => {
      const small = await smaller(file);
      if (!small) return this.notice.set({ text: this.t('website.error.PICTURE_UNKNOWN'), error: true });
      if (item) return this.laidOut(item, await this.api.post<SiteGallery>(this.of(item), small));
      await this.pictured((await this.api.put<{ picture: string }>('/site/picture', small)).picture);
    });
  }

  /** The shop's own picture. */
  protected drop(): void {
    void this.run(async () => this.pictured((await this.api.delete<{ picture: null }>('/site/picture')).picture));
  }

  private async pictured(picture: string | null): Promise<void> {
    this.view.update((v) => (v ? { ...v, picture } : v));
    await this.draw();
  }

  // ---- the pictures of an item, which the engine keeps (ADR-054)

  private of = (item: SiteItem): string => `/site/gallery/${item.id}`;

  protected openItem(item: SiteItem): void {
    if (this.open() === item.id) return this.open.set(null);
    this.gallery.set([]);
    this.open.set(item.id);
    if (!item.picture) return;
    void this.run(async () => {
      const { pictures } = await this.api.get<SiteGallery>(this.of(item));
      if (this.open() === item.id) this.gallery.set(pictures);
    });
  }

  protected putFirst(item: SiteItem, key: string): void {
    void this.run(async () => this.laidOut(item, await this.api.post<SiteGallery>(`${this.of(item)}/${key}/first`)));
  }

  protected dropOne(item: SiteItem, key: string): void {
    void this.run(async () => this.laidOut(item, await this.api.delete<SiteGallery>(`${this.of(item)}/${key}`)));
  }

  private async laidOut(item: SiteItem, { pictures }: SiteGallery): Promise<void> {
    if (this.open() === item.id) this.gallery.set(pictures);
    this.items.update((all) => all.map((i) => (i.id === item.id ? { ...i, picture: pictures[0]?.picture ?? null } : i)));
    await this.draw();
  }

  protected find(text: string): void {
    this.query.set(text);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(() => this.list()), 250);
  }

  protected look(lang: 'ta' | 'en'): void {
    this.chosenLang.set(lang);
    void this.run(() => this.draw());
  }

  private take(v: SiteView): void {
    this.view.set(v);
    this.form.set(v.details);
    this.slug.set(v.slug ?? '');
    this.dirty.set(false);
  }

  private async list(): Promise<void> {
    const asked = this.query();
    const found = await this.api.get<{ items: SiteItem[] }>(`/site/items?q=${encodeURIComponent(asked)}`);
    // An answer that comes late does not stand for a newer question.
    if (asked === this.query()) this.items.set(found.items);
  }

  private async draw(): Promise<void> {
    this.html.set((await this.api.get<{ html: string }>(`/site/preview?lang=${this.shownLang()}`)).html);
  }

  private async run(work: () => Promise<void>, done?: string): Promise<void> {
    this.busy.set(true);
    this.notice.set(null);
    this.wrong.set([]);
    try {
      await work();
      if (done) this.notice.set({ text: this.t(done), error: false });
    } catch (error) {
      this.notice.set({ text: this.said(error), error: true });
    } finally {
      this.busy.set(false);
    }
  }

  private said(error: unknown): string {
    if (!(error instanceof ApiError)) return this.t('errors.generic');
    if (error.errors.length) {
      this.wrong.set(error.errors.map((e) => e.field));
      return error.errors.map((e) => `${this.labelOf(e.field, e.label)}: ${e.message}`).join(' ');
    }
    if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
    if (error.status === 413) return this.t('website.error.PICTURE_TOO_LARGE');
    if (error.code?.startsWith('SITE') || error.code?.startsWith('PICTURE')) return this.t(`website.error.${error.code}`);
    return this.t(error.status === 0 ? 'errors.network' : 'errors.generic');
  }

  private labelOf(field: string, fallback: string): string {
    if (field.startsWith('hours.')) return this.t(`website.day${field.slice(6)}`);
    const known: Record<string, string> = { slug: 'website.address', name: 'website.name', about: 'website.aboutEn', address: 'website.placeEn', addressTa: 'website.placeTa' };
    return this.t(known[field] ?? `website.${field}`) || fallback;
  }
}
