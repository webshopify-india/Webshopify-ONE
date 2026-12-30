import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, OnInit, afterRenderEffect, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  DISPLAY_AREAS,
  LETTER_HEIGHT_MM,
  NET_UNITS,
  canBeSold,
  labelCode,
  netQuantity,
  netUnitFor,
  packLabelProblems,
  packLabelText,
  packOfItem,
  parsePackDeclarations,
  qrSymbol,
  symbolFor,
  type DisplayArea,
  type NetUnit,
  type PackDeclarations,
  type PackLabel,
} from '@webshopify-one/catalogue/barcode';
import { formatInr } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BarcodeComponent } from '../../core/barcode.component';
import { BranchStore } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { QrComponent } from '../../core/qr.component';
import { SessionStore } from '../../core/session.store';
import type { ProductView } from '../products/catalogue.types';
import { MOST_LABELS, QR_MODULE_MM } from './label.types';

const SETTING = 'labels.pack_declarations';
/** Pack labels need room: the smallest holds the declarations only in the smallest letters. */
const SIZES = ['50x38', '75x50', '100x75', '100x150'] as const;
/** The class that sets the height of the letters, by the side of the pack. */
const HEIGHT_CLASS: Record<DisplayArea, string> = { upTo50: 'h10', upTo100: 'h15', upTo500: 'h25', upTo2500: 'h40', above2500: 'h60' };
/** One module of a barcode on a pack label and the height of its bars, in millimetres: as on the item label. */
const BAR_MODULE_MM = 0.375;
const BARS_MM = 8;
type DeclarationField = keyof PackDeclarations;
const FIELDS: readonly DeclarationField[] = ['packerName', 'packerAddress', 'careName', 'careAddress', 'carePhone', 'careEmail'];
type CodeKind = 'none' | 'barcode' | 'qr';

/**
 * Pack labels (WSO-044, ADR-023): the label of a pack made up in advance, with
 * the declarations the Legal Metrology (Packaged Commodities) Rules ask for.
 * The rules themselves are pure functions in the catalogue library; this page
 * asks for what they need, refuses to print while anything is missing or the
 * label holds more than its paper, and draws the declarations in letters of
 * the height the rules set for the size of the pack. It is not a food label:
 * FSSAI asks for more, and the page says so.
 */
@Component({
  selector: 'ws-pack-labels-page',
  imports: [RouterLink, QrComponent, BarcodeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <p class="back"><a routerLink="/app/labels">← {{ t('labels.title') }}</a></p>
      <header>
        <h1 class="ws-page-title">{{ t('pack.title') }}</h1>
        <p class="ws-page-subtitle">{{ t('pack.subtitle') }}</p>
      </header>
      <div class="ws-banner ws-banner--warn" data-testid="pack-notice">{{ t('pack.notice') }}</div>
      <ul class="know ws-help">
        <li>{{ t('pack.know.whole') }}</li>
        <li>{{ t('pack.know.register') }}</li>
        <li>{{ t('pack.know.small') }}</li>
        <li>{{ t('pack.know.other') }}</li>
      </ul>

      @if (notice(); as n) {
        <div class="ws-banner" [class.ws-banner--error]="n.kind === 'error'" [class.ws-banner--success]="n.kind === 'success'" [attr.role]="n.kind === 'error' ? 'alert' : 'status'">{{ n.text }}</div>
      }

      <section class="ws-card ws-stack" aria-labelledby="pk-declared">
        <h2 id="pk-declared" class="ws-section-title">{{ t('pack.declared.title') }}</h2>
        <p class="ws-help">{{ t('pack.declared.help') }}</p>
        @if (declarations(); as d) {
          @if (!editing()) {
            <dl class="declared" data-testid="pack-declared">
              <dt>{{ t('pack.declared.packer') }}</dt>
              <dd>{{ d.packerName }}, {{ d.packerAddress }}</dd>
              <dt>{{ t('pack.declared.care') }}</dt>
              <dd>{{ careLine(d) }}</dd>
            </dl>
            @if (isOwner()) {
              <div><button type="button" class="ws-btn ws-btn--secondary" (click)="startEdit()">{{ t('pack.declared.change') }}</button></div>
            }
          }
        } @else if (loaded() && !isOwner()) {
          <p class="ws-banner ws-banner--info" data-testid="pack-ask-owner">{{ t('pack.declared.askOwner') }}</p>
        }
        @if (loaded() && isOwner() && (editing() || !declarations())) {
          <form class="ws-stack" (submit)="saveDeclarations($event)" novalidate>
            <div class="ws-grid">
              @for (f of fields; track f) {
                <div class="ws-field">
                  <label class="ws-label" [attr.for]="'pk-' + f">{{ t('pack.' + f) }}</label>
                  <input
                    [id]="'pk-' + f"
                    class="ws-input"
                    [attr.type]="f === 'careEmail' ? 'email' : f === 'carePhone' ? 'tel' : 'text'"
                    [attr.maxlength]="f.endsWith('Address') ? 240 : f === 'carePhone' ? 20 : 120"
                    [attr.autocomplete]="f === 'careEmail' ? 'email' : f === 'carePhone' ? 'tel' : 'off'"
                    [value]="form()[f]"
                    (input)="setField(f, value($event))"
                    [attr.aria-invalid]="formErrors()[f] ? 'true' : null"
                    [attr.aria-describedby]="'pk-' + f + '-help'"
                  />
                  <span [id]="'pk-' + f + '-help'">
                    @if (formErrors()[f]; as e) {
                      <span class="ws-error">{{ t('pack.error.' + e) }}</span>
                    } @else {
                      <span class="ws-help">{{ t('pack.' + f + 'Help') }}</span>
                    }
                  </span>
                </div>
              }
            </div>
            <div class="actions">
              <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy()">{{ t('pack.declared.save') }}</button>
              @if (declarations()) {
                <button type="button" class="ws-btn ws-btn--ghost" (click)="editing.set(false)">{{ t('common.cancel') }}</button>
              }
            </div>
          </form>
        }
      </section>

      <section class="ws-card ws-stack" aria-labelledby="pk-pack">
        <h2 id="pk-pack" class="ws-section-title">{{ t('pack.pack.title') }}</h2>
        @if (item(); as p) {
          <div class="chosen">
            <span>
              <strong>{{ itemName(p) }}</strong>
              <span class="ws-help">{{ p.variant.sku }} · {{ unitName(p) }}</span>
            </span>
            <button type="button" class="ws-btn ws-btn--ghost" (click)="clearItem()">{{ t('labels.weighed.change') }}</button>
          </div>
          <div class="ws-grid">
            <div class="ws-field wide">
              <label class="ws-label" for="pk-name">{{ t('pack.name') }}</label>
              <input id="pk-name" class="ws-input" maxlength="80" [value]="name()" (input)="name.set(value($event))" aria-describedby="pk-name-help" />
              <span id="pk-name-help" class="ws-help">{{ t('pack.nameHelp') }}</span>
            </div>
            <div class="ws-field">
              <label class="ws-label" for="pk-quantity">{{ t('pack.quantity') }}</label>
              <span class="pair">
                <input id="pk-quantity" class="ws-input num small" inputmode="decimal" [value]="quantity()" (input)="setQuantity(value($event))" aria-describedby="pk-quantity-help" />
                <select id="pk-unit" class="ws-select" [attr.aria-label]="t('pack.unit')" (change)="setUnit(value($event))">
                  @for (u of units; track u) {
                    <option [value]="u" [selected]="u === unit()">{{ t('pack.unit.' + u) }}</option>
                  }
                </select>
              </span>
              <span id="pk-quantity-help" class="ws-help">{{ t('pack.quantityHelp') }}</span>
            </div>
            <div class="ws-field">
              <label class="ws-label" for="pk-mrp">{{ t('pack.mrp') }}</label>
              <input id="pk-mrp" class="ws-input num small" inputmode="decimal" [value]="mrp()" (input)="setMrp(value($event))" aria-describedby="pk-mrp-help" />
              <span id="pk-mrp-help" class="ws-help">{{ t('pack.mrpHelp') }}</span>
            </div>
            <div class="ws-field">
              <label class="ws-label" for="pk-made">{{ t('pack.made') }}</label>
              <input id="pk-made" class="ws-input" type="month" [value]="made()" [attr.max]="today.slice(0, 7)" (input)="made.set(value($event))" aria-describedby="pk-made-help" />
              <span id="pk-made-help" class="ws-help">{{ t('pack.madeHelp') }}</span>
            </div>
            <div class="ws-field">
              <label class="ws-label" for="pk-best">{{ t('pack.bestBefore') }}</label>
              <input id="pk-best" class="ws-input" type="date" [value]="bestBefore()" [attr.min]="today" (input)="bestBefore.set(value($event))" aria-describedby="pk-best-help" />
              <span id="pk-best-help" class="ws-help">{{ t('pack.bestBeforeHelp') }}</span>
            </div>
            <div class="ws-field wide">
              <label class="ws-label" for="pk-madeby">{{ t('pack.madeBy') }}</label>
              <input id="pk-madeby" class="ws-input" maxlength="240" [value]="madeBy()" (input)="madeBy.set(value($event))" aria-describedby="pk-madeby-help" />
              <span id="pk-madeby-help" class="ws-help">{{ t('pack.madeByHelp') }}</span>
            </div>
            <div class="ws-field">
              <label class="ws-label" for="pk-area">{{ t('pack.area') }}</label>
              <select id="pk-area" class="ws-select" (change)="setArea(value($event))" aria-describedby="pk-area-help">
                @for (a of areas; track a) {
                  <option [value]="a" [selected]="a === area()">{{ t('pack.area.' + a) }}</option>
                }
              </select>
              <span id="pk-area-help" class="ws-help" data-testid="pack-height">{{ t('pack.areaHelp', { mm: heightMm() }) }}</span>
            </div>
            <div class="ws-field">
              <label class="ws-label" for="pk-size">{{ t('labels.size') }}</label>
              <select id="pk-size" class="ws-select" (change)="sizeId.set(value($event))">
                @for (s of sizes; track s) {
                  <option [value]="s" [selected]="s === sizeId()">{{ t('labels.size.' + s) }}</option>
                }
              </select>
            </div>
            <div class="ws-field">
              <label class="ws-label" for="pk-code">{{ t('labels.code') }}</label>
              <select id="pk-code" class="ws-select" (change)="setCode(value($event))" aria-describedby="pk-code-help">
                <option value="none" [selected]="codeKind() === 'none'">{{ t('pack.code.none') }}</option>
                <option value="barcode" [selected]="codeKind() === 'barcode'">{{ t('labels.code.barcode') }}</option>
                <option value="qr" [selected]="codeKind() === 'qr'">{{ t('labels.code.qr') }}</option>
              </select>
              <span id="pk-code-help" class="ws-help">{{ t('pack.codeHelp') }}</span>
            </div>
            @if (codeKind() !== 'none') {
              <div class="ws-field">
                <label class="ws-label" for="pk-held">{{ t('pack.held', { unit: unitName(p) }) }}</label>
                <input id="pk-held" class="ws-input num small" inputmode="decimal" [value]="held()" (input)="setHeld(value($event))" [attr.aria-invalid]="packOf() === null ? 'true' : null" aria-describedby="pk-held-help" />
                <span id="pk-held-help" class="ws-help">{{ t('pack.heldHelp') }}</span>
              </div>
            }
            <div class="ws-field">
              <label class="ws-label" for="pk-copies">{{ t('labels.copies') }}</label>
              <input id="pk-copies" class="ws-input num small" inputmode="numeric" [value]="copies()" (input)="copies.set(value($event))" [attr.aria-invalid]="copyCount() === null ? 'true' : null" />
            </div>
          </div>
        } @else {
          <div class="ws-field">
            <label class="ws-label" for="pk-search">{{ t('pack.choose') }}</label>
            <input id="pk-search" class="ws-input" type="search" autocomplete="off" [value]="q()" (input)="search(value($event))" />
          </div>
          @if (q().trim()) {
            <ul class="found">
              @for (p of found(); track p.id) {
                <li>
                  <span>
                    <strong>{{ itemName(p) }}</strong>
                    <span class="ws-help">{{ p.variant.sku }} · {{ unitName(p) }}</span>
                  </span>
                  <button type="button" class="ws-btn ws-btn--secondary" (click)="choose(p)" [attr.aria-label]="t('purchases.add') + ': ' + itemName(p)">{{ t('purchases.add') }}</button>
                </li>
              } @empty {
                <li class="ws-help">{{ searching() ? t('common.loading') : t('products.noMatch') }}</li>
              }
            </ul>
          }
        }
      </section>

      <section class="ws-stack" aria-labelledby="pk-preview">
        <h2 id="pk-preview" class="ws-section-title">{{ t('labels.preview') }}</h2>
        <div aria-live="polite">
          @if (item() && problems().length > 0) {
            <ul class="problems" data-testid="pack-problems">
              @for (problem of problems(); track problem) {
                <li class="ws-error">{{ t('pack.problem.' + problem, problemFacts()) }}</li>
              }
            </ul>
          }
        </div>
        @if (words()) {
          <p class="ws-help">{{ t('labels.previewHelp') }}</p>
        }
        @if (scanned(); as s) {
          <p class="ws-help" data-testid="pack-scan">{{ s }}</p>
        }
        <div class="ws-stickers" data-testid="label-sheet" #sheet>
          @if (words(); as l) {
            @for (k of sheetCopies(); track k) {
              <div class="ws-sticker ws-pack ws-sticker--{{ sizeId() }} ws-pack--{{ heightClass() }}" data-testid="label">
                <div class="ws-pack__name">{{ l.name }}</div>
                @if (l.nameTa) {
                  <div class="ws-pack__ta" lang="ta">{{ l.nameTa }}</div>
                }
                <div class="ws-pack__line ws-pack__net">
                  NET QUANTITY: {{ l.net.amount }}
                  @if (l.net.symbol) {
                    <span class="ws-pack__unit">{{ l.net.unit }}</span>
                  } @else {
                    {{ l.net.unit }}
                  }
                </div>
                <div class="ws-pack__line">{{ l.mrp }}</div>
                @if (l.unitPrice; as u) {
                  <div class="ws-pack__line">
                    {{ u.text }}
                    @if (u.symbol) {
                      <span class="ws-pack__unit">{{ u.per }}</span>
                    } @else {
                      {{ u.per }}
                    }
                  </div>
                }
                <div class="ws-pack__line">{{ l.made }}</div>
                @if (l.bestBefore) {
                  <div class="ws-pack__line">{{ l.bestBefore }}</div>
                }
                @if (l.madeBy) {
                  <div class="ws-pack__line">{{ l.madeBy }}</div>
                }
                <div class="ws-pack__line">{{ l.packedBy }}</div>
                <div class="ws-pack__line">{{ l.care }}</div>
                @if (codeKind() === 'qr') {
                  @if (qrText(); as text) {
                    <div class="ws-pack__code"><ws-qr [code]="text" [module]="qrModule" /></div>
                  }
                }
                @if (codeKind() === 'barcode') {
                  @if (barcode(); as code) {
                    <div class="ws-pack__code"><ws-barcode [code]="code" [module]="barModule" [height]="barsMm" /></div>
                  }
                }
              </div>
            }
          }
        </div>
        <div class="actions">
          <button type="button" class="ws-btn ws-btn--primary" (click)="print()" [disabled]="!canPrint()">{{ t('labels.print') }}</button>
          <span class="ws-help">{{ t('labels.printHelp') }}</span>
        </div>
      </section>
    </div>
  `,
  styles: `
    .back { margin: 0; }
    .know { margin: 0; padding-left: var(--space-5); display: grid; gap: var(--space-1); }
    .declared { display: grid; grid-template-columns: max-content 1fr; gap: var(--space-1) var(--space-4); margin: 0; }
    .declared dt { color: var(--ink-2); }
    .declared dd { margin: 0; overflow-wrap: anywhere; }
    .found { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
    .found li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-2) var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--surface); }
    .found li span, .chosen span { display: grid; }
    .chosen { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
    .small { width: 8rem; }
    .pair { display: flex; gap: var(--space-2); }
    .pair .small { width: 6rem; }
    .pair .ws-select { flex: 1 1 auto; min-width: 0; }
    .wide { grid-column: 1 / -1; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
    .problems { margin: 0; padding-left: var(--space-5); }
    @media (max-width: 640px) {
      .declared { grid-template-columns: 1fr; }
    }
  `,
})
export class PackLabelsPage implements OnInit, OnDestroy {
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly session = inject(SessionStore);
  private readonly branches = inject(BranchStore);

  protected readonly fields = FIELDS;
  protected readonly areas = DISPLAY_AREAS;
  protected readonly sizes = SIZES;
  protected readonly units = NET_UNITS;
  protected readonly qrModule = QR_MODULE_MM;
  protected readonly barModule = BAR_MODULE_MM;
  protected readonly barsMm = BARS_MM;
  /** Today in India, as YYYY-MM-DD. */
  protected readonly today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

  protected readonly loaded = signal(false);
  protected readonly declarations = signal<PackDeclarations | null>(null);
  protected readonly editing = signal(false);
  protected readonly form = signal<PackDeclarations>({ packerName: '', packerAddress: '', careName: '', careAddress: '', carePhone: '', careEmail: '' });
  protected readonly formErrors = signal<Partial<Record<DeclarationField, string>>>({});
  protected readonly item = signal<ProductView | null>(null);
  protected readonly name = signal('');
  protected readonly quantity = signal('');
  protected readonly unit = signal<NetUnit>('g');
  protected readonly mrp = signal('');
  private mrpTyped = false;
  /** How much of the item one pack is, as typed or proposed; a code on the label tells it to the counter. */
  protected readonly held = signal('');
  private heldTyped = false;
  /** Asked for every time: the month the goods were made is not the month the label is printed. */
  protected readonly made = signal('');
  protected readonly bestBefore = signal('');
  protected readonly madeBy = signal('');
  protected readonly area = signal<DisplayArea>('upTo100');
  protected readonly sizeId = signal<string>('75x50');
  protected readonly codeKind = signal<CodeKind>('none');
  protected readonly copies = signal('1');
  protected readonly q = signal('');
  protected readonly found = signal<ProductView[]>([]);
  protected readonly searching = signal(false);
  protected readonly busy = signal(false);
  protected readonly notice = signal<{ kind: 'error' | 'success'; text: string } | null>(null);
  /** Set after every drawing: whether the label as drawn holds more than its paper. */
  private readonly tooFull = signal(false);
  /** Counts up when the fonts of the page have arrived, so that the label is measured again in its real letters. */
  private readonly fontsLoaded = signal(0);
  private readonly sheet = viewChild<ElementRef<HTMLElement>>('sheet');
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private searchRun = 0;

  protected readonly isOwner = computed(() => this.session.selected()?.role === 'owner');
  protected readonly heightClass = computed(() => HEIGHT_CLASS[this.area()]);
  protected readonly heightMm = computed(() => LETTER_HEIGHT_MM[this.area()]);
  protected readonly copyCount = computed(() => {
    const text = this.copies().trim();
    return /^\d{1,2}$/.test(text) && Number(text) >= 1 ? Number(text) : null;
  });

  /** The label as the rules see it, or null while no item is chosen. */
  private readonly label = computed<PackLabel | null>(() => {
    if (!this.item()) return null;
    return { name: this.name(), quantity: number(this.quantity()), unit: this.unit(), mrp: number(this.mrp()), made: this.made(), bestBefore: this.bestBefore(), madeBy: this.madeBy(), declarations: this.declarations() };
  });

  /** What the rules say of the label: what is missing or cannot be true. */
  private readonly ruleProblems = computed(() => {
    const label = this.label();
    return label ? packLabelProblems(label, this.today) : [];
  });

  /** The barcode the item holds, when it can be drawn. */
  protected readonly barcode = computed(() => {
    const code = this.item()?.barcodes[0];
    return code && symbolFor(code) !== null ? code : null;
  });

  /** How much of the item one pack is, or null while that is not said or is finer than the item is sold. */
  protected readonly packOf = computed(() => {
    const p = this.item();
    const held = number(this.held());
    return p && canBeSold(held, p.unit.decimals) ? held : null;
  });

  /** What the QR code says: the item, how much of it the pack is, the price of the pack and the last day it is sold. */
  protected readonly qrText = computed(() => {
    const p = this.item();
    const label = this.label();
    const held = this.packOf();
    if (!p || !label || held === null || this.ruleProblems().length > 0) return null;
    return labelCode({ item: p.barcodes[0] ?? p.variant.sku, quantity: held, price: label.mrp, ...(label.bestBefore ? { expiry: label.bestBefore } : {}) });
  });

  /**
   * Why the code on the label would not tell the counter the truth. A barcode is the
   * item's own number: the counter takes one of the item for it, so it is refused on
   * a pack that is less or more than one. A QR code says how much.
   */
  private readonly codeProblems = computed<string[]>(() => {
    const p = this.item();
    if (!p || this.codeKind() === 'none') return [];
    if (this.codeKind() === 'barcode' && this.barcode() === null) return ['noBarcode'];
    if (this.packOf() === null) return [number(this.held()) > 0 ? (p.unit.decimals === 0 ? 'heldWhole' : 'heldFine') : 'held'];
    if (this.codeKind() === 'barcode') return this.packOf() === 1 ? [] : ['barcodeOne'];
    const text = this.qrText();
    return text === null || qrSymbol(text) === null ? ['qr'] : [];
  });

  /** Why the label is not printed, as dictionary keys. */
  protected readonly problems = computed<string[]>(() => {
    if (!this.item()) return [];
    const out: string[] = [...this.ruleProblems()];
    if (this.copyCount() === null) out.push('copies');
    // While a declaration is missing the label is not drawn, and its code is not yet worth a word.
    if (this.ruleProblems().length === 0) out.push(...this.codeProblems());
    if (out.length === 0 && this.tooFull()) out.push(this.sizeId() === SIZES[SIZES.length - 1] ? 'tooFullLargest' : 'tooFull');
    return out;
  });
  /** What the messages name: the unit the item is sold in, and how finely. */
  protected readonly problemFacts = computed(() => {
    const p = this.item();
    return { unit: p ? this.unitName(p) : '', decimals: p?.unit.decimals ?? 0 };
  });

  /** What the counter will take when it scans the label, in words, once the label can be printed. */
  protected readonly scanned = computed(() => {
    const p = this.item();
    const held = this.packOf();
    if (!p || held === null || this.codeKind() === 'none' || !this.canPrint()) return null;
    return this.t(this.codeKind() === 'qr' ? 'pack.scan.qr' : 'pack.scan.barcode', { quantity: held, unit: this.unitName(p), item: this.itemName(p), price: formatInr(number(this.mrp())) });
  });

  /** The words on the label, once the rules have everything they need. Whether they fit is looked at after they are drawn. */
  protected readonly words = computed(() => {
    const label = this.label();
    const p = this.item();
    if (!label || !p) return null;
    const said = packLabelText(label, this.today);
    return said === null ? null : { ...said, nameTa: p.nameTa };
  });
  protected readonly sheetCopies = computed(() => Array.from({ length: Math.min(this.copyCount() ?? 1, MOST_LABELS) }, (_, i) => i));
  protected readonly canPrint = computed(() => this.words() !== null && this.problems().length === 0);

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected itemName(p: ProductView): string {
    return this.i18n.lang() === 'ta' && p.nameTa ? p.nameTa : p.name;
  }
  protected unitName(p: ProductView): string {
    return this.i18n.lang() === 'ta' && p.unit.nameTa ? p.unit.nameTa : p.unit.name;
  }
  protected careLine(d: PackDeclarations): string {
    return [d.careAddress ? `${d.careName}, ${d.careAddress}` : d.careName, d.carePhone, d.careEmail].join(' · ');
  }

  constructor() {
    // A label that holds more than its paper is not printed: looked at on the label as drawn, whatever made it so.
    afterRenderEffect({
      read: () => {
        this.words();
        this.sizeId();
        this.area();
        this.codeKind();
        this.qrText();
        this.barcode();
        this.fontsLoaded();
        const drawn = this.sheet()?.nativeElement.querySelector<HTMLElement>('.ws-pack');
        this.tooFull.set(!!drawn && (drawn.scrollHeight > drawn.clientHeight + 1 || drawn.scrollWidth > drawn.clientWidth + 1));
      },
    });
  }

  async ngOnInit(): Promise<void> {
    void document.fonts?.ready.then(() => this.fontsLoaded.update((n) => n + 1));
    try {
      const settings = await this.api.get<Record<string, unknown>>('/settings');
      const stored = settings[SETTING];
      if (stored !== null && stored !== undefined) {
        const parsed = parsePackDeclarations(stored);
        if (parsed.errors.length === 0) this.declarations.set(parsed.value);
      }
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.loaded.set(true);
      if (!this.declarations()) this.form.set(this.proposed());
    }
  }

  ngOnDestroy(): void {
    clearTimeout(this.searchTimer);
  }

  /** What the shop already told the product: its name, and the address of the branch being worked in. The State is added by hand. */
  private proposed(): PackDeclarations {
    const name = this.session.selected()?.tradeName ?? '';
    const a = this.branches.current()?.address ?? {};
    const address = [a.line1, a.line2, a.city, a.pincode].filter((part): part is string => !!part && part.trim().length > 0).join(', ');
    return { packerName: name, packerAddress: address, careName: name, careAddress: '', carePhone: '', careEmail: '' };
  }

  protected startEdit(): void {
    this.form.set(this.declarations() ?? this.proposed());
    this.formErrors.set({});
    this.editing.set(true);
  }

  protected setField(field: DeclarationField, value: string): void {
    this.form.update((f) => ({ ...f, [field]: value }));
    this.formErrors.update((e) => ({ ...e, [field]: undefined }));
  }

  protected async saveDeclarations(event: Event): Promise<void> {
    event.preventDefault();
    const { value, errors } = parsePackDeclarations(this.form());
    if (errors.length > 0) {
      const byField: Partial<Record<DeclarationField, string>> = {};
      for (const e of errors) byField[e.field] ??= e.code;
      this.formErrors.set(byField);
      return;
    }
    this.busy.set(true);
    this.notice.set(null);
    try {
      await this.api.put(`/settings/${SETTING}`, { value });
      this.declarations.set(value);
      this.editing.set(false);
      this.notice.set({ kind: 'success', text: this.t('pack.declared.saved') });
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  protected search(text: string): void {
    this.q.set(text);
    clearTimeout(this.searchTimer);
    if (!text.trim()) {
      this.found.set([]);
      return;
    }
    this.searching.set(true);
    this.searchTimer = setTimeout(async () => {
      const run = ++this.searchRun;
      try {
        const rows = await this.api.get<ProductView[]>(`/catalogue/products?q=${encodeURIComponent(text.trim())}&limit=8`);
        if (run === this.searchRun) this.found.set(rows);
      } catch (error) {
        if (run === this.searchRun) this.notice.set({ kind: 'error', text: this.messageFor(error) });
      } finally {
        if (run === this.searchRun) this.searching.set(false);
      }
    }, 200);
  }

  protected choose(p: ProductView): void {
    this.item.set(p);
    this.name.set(p.name);
    this.unit.set(netUnitFor(p.unit.code));
    this.quantity.set('');
    this.made.set('');
    this.bestBefore.set('');
    this.madeBy.set('');
    this.mrpTyped = false;
    this.mrp.set('');
    this.heldTyped = false;
    this.held.set('');
    this.propose();
    this.q.set('');
    this.found.set([]);
  }

  protected clearItem(): void {
    this.item.set(null);
  }

  protected setQuantity(text: string): void {
    this.quantity.set(text);
    this.quantityChanged();
  }

  protected setUnit(value: string): void {
    if (!(NET_UNITS as readonly string[]).includes(value)) return;
    this.unit.set(value as NetUnit);
    this.quantityChanged();
  }

  protected setHeld(text: string): void {
    this.held.set(text);
    this.heldTyped = true;
    this.propose();
  }

  protected setMrp(text: string): void {
    this.mrp.set(text);
    this.mrpTyped = true;
  }

  protected setArea(value: string): void {
    if ((DISPLAY_AREAS as readonly string[]).includes(value)) this.area.set(value as DisplayArea);
  }

  protected setCode(value: string): void {
    if (value === 'none' || value === 'barcode' || value === 'qr') this.codeKind.set(value);
  }

  /** Another quantity makes what was typed for "one pack is" untrue, so it is asked again rather than kept. */
  private quantityChanged(): void {
    if (this.heldTyped) this.held.set('');
    this.propose();
  }

  /**
   * Propose how much of the item one pack is, where that follows from the net
   * quantity, and the price of the pack: that much of the item at its MRP, or at
   * its price when it has no MRP. What was typed is kept. While the quantity is
   * not one yet, what is shown is left alone: the quantity is what is asked for,
   * and one message says so.
   */
  private propose(): void {
    const p = this.item();
    if (!p) return;
    const quantity = number(this.quantity());
    if (netQuantity(quantity, this.unit()) === null) return;
    if (!this.heldTyped) this.held.set(String(packOfItem(quantity, this.unit(), { unitCode: p.unit.code, decimals: p.unit.decimals }) ?? ''));
    if (this.mrpTyped) return;
    const price = (this.packOf() ?? 0) * (p.variant.mrp ?? p.variant.sellingPrice);
    this.mrp.set(price > 0 ? (Math.round((price + Number.EPSILON) * 100) / 100).toFixed(2) : '');
  }

  protected print(): void {
    if (this.canPrint()) window.print();
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('errors.forbidden');
    }
    return this.t('errors.generic');
  }
}

/** A typed number, or nought for what is not one. */
function number(text: string): number {
  const t = text.trim();
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : 0;
}
