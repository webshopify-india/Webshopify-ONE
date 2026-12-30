import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ITEM_PREFIXES, WEIGHED_PREFIXES, labelCode, maxScaleCode, maxWeighedValue, weighedCode, weighedSale, type BarcodeScheme } from '@webshopify-one/catalogue/barcode';
import { adminDictionaries, formatInr, translate } from '@webshopify-one/i18n';
import { ApiError, ApiService } from '../../core/api.service';
import { BarcodeComponent, barcodeWidthMm } from '../../core/barcode.component';
import { BranchStore, whenBranchChanges } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { QrComponent, qrSideMm } from '../../core/qr.component';
import type { ProductView } from '../products/catalogue.types';
import type { BatchRow, BatchesView } from '../stock/stock.types';
import { LABEL_EDGE_MM, LABEL_SIDE_MM, LABEL_SIZES, MOST_LABELS, QR_MODULE_MM, type CodeKind, type LabelView, type SchemeView } from './label.types';

type Kind = 'item' | 'weighed';
type Names = 'both' | 'ta' | 'en';
/** Scale code digits, a verifier or none, value digits: the four layouts the standard recommends. */
type Layout = '5v4' | '4v5' | '6-4' | '5-5';

interface ItemRow {
  product: ProductView;
  copies: string;
  /** For an item kept by batch: its batches at the branch being worked in whose stock is not nought; null while they load or when it has none. */
  batches: BatchRow[] | null;
  /** The batch the label names, or '' for none. */
  batchId: string;
}

interface WeighedState {
  label: Omit<LabelView, 'key'> | null;
  /** Why there is no label, as a dictionary key with what it needs. */
  problem: { key: string; params?: Record<string, string | number> } | null;
}

interface SchemeForm {
  itemPrefix: string;
  /** Empty while the shop has no barcodes that carry a weight or a price. */
  weighedPrefix: string;
  layout: Layout;
  weighedValue: 'weight' | 'price';
  weighedDecimals: number;
}

const LAYOUTS: Record<Layout, { digits: number; verifier: boolean }> = {
  '5v4': { digits: 5, verifier: true },
  '4v5': { digits: 4, verifier: true },
  '6-4': { digits: 6, verifier: false },
  '5-5': { digits: 5, verifier: false },
};

/** Symbols of the International System for the platform's units of weight and measure. */
const UNIT_SYMBOLS: Record<string, string> = { KG: 'kg', G: 'g', L: 'L', ML: 'ml', M: 'm' };

function layoutOf(scheme: BarcodeScheme): Layout {
  const found = (Object.keys(LAYOUTS) as Layout[]).find((k) => LAYOUTS[k].digits === scheme.weighedItemDigits && LAYOUTS[k].verifier === scheme.weighedVerifier);
  return found ?? '5-5';
}

/**
 * Labels (WSO-042, ADR-021): a barcode label for an item, and a label for goods
 * weighed for the buyer whose barcode carries the weight or the price. Printed
 * by the browser on a label printer; the shop's own barcodes are set up at the
 * foot of the page. Nothing here is a pack label in the sense of the Legal
 * Metrology rules: that one carries declarations these do not.
 */
@Component({
  selector: 'ws-labels-page',
  imports: [BarcodeComponent, QrComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header>
        <h1 class="ws-page-title">{{ t('labels.title') }}</h1>
        <p class="ws-page-subtitle">{{ t('labels.subtitle') }}</p>
      </header>

      @if (notice(); as n) {
        <div class="ws-banner" [class.ws-banner--error]="n.kind === 'error'" [class.ws-banner--success]="n.kind === 'success'" [attr.role]="n.kind === 'error' ? 'alert' : 'status'">{{ n.text }}</div>
      }

      <section class="ws-card ws-stack" aria-labelledby="lb-what">
        <h2 id="lb-what" class="ws-section-title">{{ t('labels.what') }}</h2>
        <div class="ws-grid">
          <fieldset class="ws-field kinds">
            <legend class="ws-label">{{ t('labels.kind') }}</legend>
            <label class="choice"><input type="radio" name="lb-kind" value="item" [checked]="kind() === 'item'" (change)="setKind('item')" /> {{ t('labels.kind.item') }}</label>
            <label class="choice"><input type="radio" name="lb-kind" value="weighed" [checked]="kind() === 'weighed'" (change)="setKind('weighed')" /> {{ t('labels.kind.weighed') }}</label>
          </fieldset>
          <div class="ws-field">
            <label class="ws-label" for="lb-size">{{ t('labels.size') }}</label>
            <select id="lb-size" class="ws-select" (change)="sizeId.set(value($event))">
              @for (s of sizes; track s.id) {
                <option [value]="s.id" [selected]="s.id === sizeId()">{{ t('labels.size.' + s.id) }}</option>
              }
            </select>
          </div>
          <div class="ws-field">
            <label class="ws-label" for="lb-code">{{ t('labels.code') }}</label>
            <select id="lb-code" class="ws-select" (change)="setCodeKind(value($event))" aria-describedby="lb-code-help">
              <option value="barcode" [selected]="codeKind() === 'barcode'">{{ t('labels.code.barcode') }}</option>
              <option value="qr" [selected]="codeKind() === 'qr'">{{ t('labels.code.qr') }}</option>
            </select>
          </div>
          <div class="ws-field">
            <label class="ws-label" for="lb-names">{{ t('labels.names') }}</label>
            <select id="lb-names" class="ws-select" (change)="setNames(value($event))">
              <option value="both" [selected]="names() === 'both'">{{ t('labels.names.both') }}</option>
              <option value="ta" [selected]="names() === 'ta'">{{ t('labels.names.ta') }}</option>
              <option value="en" [selected]="names() === 'en'">{{ t('labels.names.en') }}</option>
            </select>
          </div>
        </div>
        <p class="ws-help">{{ kind() === 'item' ? t('labels.kind.itemHelp') : t('labels.kind.weighedHelp') }}</p>
        <p class="ws-help" data-testid="pack-link">{{ t('labels.packHelp') }} <a routerLink="/app/labels/pack">{{ t('pack.title') }}</a></p>
        <p id="lb-code-help" class="ws-help" data-testid="code-help">{{ codeKind() === 'qr' ? t('labels.code.qrHelp') : t('labels.code.barcodeHelp') }}</p>
      </section>

      @if (kind() === 'weighed' && codeKind() === 'barcode' && weighedOff()) {
        <p class="ws-banner ws-banner--info" data-testid="weighed-off">{{ t(canManage() ? 'labels.weighedOffManage' : 'labels.weighedOff') }}</p>
      } @else {
        @if (kind() === 'item' || !weighed()) {
          <div class="ws-field">
            <label class="ws-label" for="lb-search">{{ kind() === 'item' ? t('labels.addItem') : t('labels.weighed.choose') }}</label>
            <input id="lb-search" class="ws-input" type="search" autocomplete="off" [value]="q()" (input)="search(value($event))" />
          </div>
          @if (q().trim()) {
            <ul class="found">
              @for (p of found(); track p.id) {
                <li>
                  <span>
                    <strong>{{ itemName(p) }}</strong>
                    <span class="ws-help">{{ inr(p.variant.sellingPrice) }} · {{ p.barcodes[0] ?? t('labels.noBarcode') }}</span>
                  </span>
                  <button type="button" class="ws-btn ws-btn--secondary" (click)="choose(p)" [disabled]="has(p)" [attr.aria-label]="t('purchases.add') + ': ' + itemName(p)">{{ t('purchases.add') }}</button>
                </li>
              } @empty {
                <li class="ws-help">{{ searching() ? t('common.loading') : kind() === 'item' ? t('products.noMatch') : t('labels.weighed.none') }}</li>
              }
            </ul>
          }
        }

        @if (kind() === 'item') {
          <div class="ws-table-wrap">
            <table class="ws-table lines">
              <caption class="visually-hidden">{{ t('labels.items') }}</caption>
              <thead>
                <tr>
                  <th scope="col">{{ t('products.item') }}</th>
                  <th scope="col" class="is-numeric">{{ t('products.price') }}</th>
                  <th scope="col" class="is-numeric">{{ t('labels.copies') }}</th>
                  <th scope="col"><span class="visually-hidden">{{ t('purchases.remove') }}</span></th>
                </tr>
              </thead>
              <tbody>
                @for (r of rows(); track r.product.id) {
                  <tr>
                    <td>
                      <strong>{{ itemName(r.product) }}</strong>
                      @if (codeKind() === 'qr') {
                        <div class="ws-help num">{{ t('labels.qrCarries', { code: rowCode(r) }) }}</div>
                        @if (r.batches; as batches) {
                          <select class="ws-select batch" [attr.aria-label]="t('labels.batch') + ': ' + itemName(r.product)" (change)="setBatch(r, value($event))">
                            <option value="" [selected]="r.batchId === ''">{{ t('labels.batch.none') }}</option>
                            @for (b of batches; track b.batchId) {
                              <option [value]="b.batchId" [selected]="r.batchId === b.batchId">{{ batchWords(b) }}</option>
                            }
                          </select>
                        } @else if (r.product.trackBatches) {
                          <div class="ws-help">{{ t('labels.batch.noneHere') }}</div>
                        }
                      } @else if (r.product.barcodes[0]; as code) {
                        <div class="ws-help num">{{ code }}</div>
                      } @else {
                        <div class="ws-error">{{ t('labels.noBarcode') }}</div>
                        @if (canManage()) {
                          <button type="button" class="ws-btn ws-btn--secondary give" (click)="giveBarcode(r)" [disabled]="busy()" [attr.aria-label]="t('labels.giveBarcode') + ': ' + itemName(r.product)">{{ t('labels.giveBarcode') }}</button>
                        } @else {
                          <div class="ws-help">{{ t('labels.askManager') }}</div>
                        }
                      }
                      @if (codeKind() === 'barcode' && r.product.trackBatches && r.product.barcodes[0]) {
                        <div class="ws-help">{{ t('labels.batch.barcodeHint') }}</div>
                      }
                      @if (rowProblem(r); as problem) {
                        @if (problem !== 'labels.noBarcode') {
                          <div class="ws-error">{{ t(problem) }}</div>
                        }
                      }
                    </td>
                    <td class="is-numeric">{{ inr(r.product.variant.sellingPrice) }}</td>
                    <td class="is-numeric">
                      <input class="ws-input num small" inputmode="numeric" [attr.aria-label]="t('labels.copies') + ': ' + itemName(r.product)" [attr.aria-invalid]="copiesOf(r.copies) === null ? 'true' : null" [value]="r.copies" (input)="setCopies(r, value($event))" />
                    </td>
                    <td class="is-numeric">
                      <button type="button" class="ws-btn ws-btn--ghost" (click)="remove(r)" [attr.aria-label]="t('purchases.remove') + ': ' + itemName(r.product)">{{ t('purchases.remove') }}</button>
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="4" class="empty">{{ t('labels.noItems') }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        } @else if (weighed(); as p) {
          <section class="ws-card ws-stack" data-testid="weighed-item">
            <div class="chosen">
              <span>
                <strong>{{ itemName(p) }}</strong>
                <span class="ws-help">{{ t('labels.weighed.rate', { price: inr(p.variant.sellingPrice), unit: unitName(p) }) }}</span>
              </span>
              <button type="button" class="ws-btn ws-btn--ghost" (click)="weighed.set(null)">{{ t('labels.weighed.change') }}</button>
            </div>
            <div class="ws-grid">
              <div class="ws-field" [hidden]="codeKind() === 'qr'">
                <label class="ws-label" for="lb-scale">{{ t('labels.scaleCode') }}</label>
                @if (canManage()) {
                  <div class="inline">
                    <input id="lb-scale" class="ws-input num small" inputmode="numeric" [value]="scaleInput()" (input)="scaleInput.set(value($event))" [attr.aria-describedby]="'lb-scale-help'" />
                    <button type="button" class="ws-btn ws-btn--secondary" (click)="saveScaleCode(p)" [disabled]="busy() || !scaleInput().trim()">{{ t('labels.scaleCode.save') }}</button>
                    @if (p.variant.scaleCode === null) {
                      <button type="button" class="ws-btn ws-btn--secondary" (click)="nextScaleCode(p)" [disabled]="busy()">{{ t('labels.scaleCode.next') }}</button>
                    }
                  </div>
                } @else {
                  <span id="lb-scale" class="num">{{ p.variant.scaleCode ?? '—' }}</span>
                }
                <span id="lb-scale-help" class="ws-help">{{ t('labels.scaleCodeHelp') }}</span>
              </div>
              <div class="ws-field">
                <label class="ws-label" for="lb-weight">{{ t('labels.weighed.weight', { unit: unitName(p) }) }}</label>
                <input id="lb-weight" class="ws-input num small" inputmode="decimal" [value]="weight()" (input)="weight.set(value($event))" [attr.aria-invalid]="weighedState().problem ? 'true' : null" />
                @if (weighedState().label; as l) {
                  <span class="ws-help">{{ t('labels.weighed.price') }}: <strong>{{ l.price }}</strong></span>
                }
              </div>
              @if (codeKind() === 'qr' && weighedBatches(); as batches) {
                <div class="ws-field">
                  <label class="ws-label" for="lb-batch">{{ t('labels.batch') }}</label>
                  <select id="lb-batch" class="ws-select" (change)="weighedBatchId.set(value($event))">
                    <option value="" [selected]="weighedBatchId() === ''">{{ t('labels.batch.none') }}</option>
                    @for (b of batches; track b.batchId) {
                      <option [value]="b.batchId" [selected]="weighedBatchId() === b.batchId">{{ batchWords(b) }}</option>
                    }
                  </select>
                </div>
              }
              <div class="ws-field">
                <label class="ws-label" for="lb-copies">{{ t('labels.copies') }}</label>
                <input id="lb-copies" class="ws-input num small" inputmode="numeric" [value]="weighedCopies()" (input)="weighedCopies.set(value($event))" [attr.aria-invalid]="copiesOf(weighedCopies()) === null ? 'true' : null" />
              </div>
            </div>
            @if (weighedState().problem; as problem) {
              <p class="ws-error" data-testid="weighed-problem">{{ t(problem.key, problem.params) }}</p>
            }
          </section>
        }
      }

      <section class="ws-stack" aria-labelledby="lb-preview">
        <h2 id="lb-preview" class="ws-section-title">{{ t('labels.preview') }}</h2>
        <p class="ws-help">{{ labels().length === 1 ? t('labels.countOne') : t('labels.count', { count: labels().length }) }} · {{ t('labels.previewHelp') }}</p>
        @if (labels().length > most) {
          <p class="ws-error">{{ t('labels.tooMany', { most: most }) }}</p>
        }
        <div class="ws-stickers" data-testid="label-sheet">
          @for (l of labels(); track l.key) {
            @if (l.codeKind === 'qr') {
              <div class="ws-sticker ws-sticker--{{ size().id }} ws-sticker--qr" data-testid="label">
                <div class="ws-sticker__qr"><ws-qr [code]="l.code" [module]="qrModule" /></div>
                <div class="ws-sticker__words">
                  <div class="ws-sticker__name">{{ l.name }}</div>
                  @if (l.second) {
                    <div class="ws-sticker__second">{{ l.second }}</div>
                  }
                  @if (l.batch) {
                    <div class="ws-sticker__batch">{{ l.batch }}</div>
                  }
                  <div class="ws-sticker__foot">
                    <span class="ws-sticker__detail"
                      >{{ l.detail }}@if (l.mrp) {
                        <span class="ws-sticker__mrp">{{ l.mrp }}</span>
                      }</span
                    >
                    <span class="ws-sticker__price">{{ l.price }}</span>
                  </div>
                </div>
              </div>
            } @else {
              <div class="ws-sticker ws-sticker--{{ size().id }}" data-testid="label">
                <div class="ws-sticker__name">{{ l.name }}</div>
                @if (l.second) {
                  <div class="ws-sticker__second">{{ l.second }}</div>
                }
                <div class="ws-sticker__code"><ws-barcode [code]="l.code" [module]="size().moduleMm" [height]="size().barsMm" /></div>
                <div class="ws-sticker__foot">
                  <span class="ws-sticker__detail"
                    >{{ l.detail }}@if (l.mrp) {
                      <span class="ws-sticker__mrp">{{ l.mrp }}</span>
                    }</span
                  >
                  <span class="ws-sticker__price">{{ l.price }}</span>
                </div>
              </div>
            }
          }
        </div>
        <div class="actions">
          <button type="button" class="ws-btn ws-btn--primary" (click)="print()" [disabled]="!canPrint()">{{ t('labels.print') }}</button>
          <span class="ws-help">{{ t('labels.printHelp') }}</span>
        </div>
      </section>

      @if (view(); as v) {
        <details class="ws-card scheme" [open]="schemeOpen()" (toggle)="schemeOpen.set($any($event.target).open)">
          <summary>{{ t('labels.scheme.title') }}</summary>
          <div class="ws-stack scheme-body">
            <p class="ws-help">{{ t('labels.scheme.help') }}</p>
            @if (v.can.manage) {
              <form class="ws-stack" (submit)="saveScheme($event)">
                <div class="ws-grid">
                  <div class="ws-field">
                    <label class="ws-label" for="sc-item">{{ t('labels.scheme.itemPrefix') }}</label>
                    <select id="sc-item" class="ws-select" (change)="patch({ itemPrefix: value($event) })" [attr.aria-describedby]="'sc-item-help'">
                      @for (p of itemPrefixes; track p) {
                        <option [value]="p" [selected]="p === form().itemPrefix">{{ p }}</option>
                      }
                    </select>
                    <span id="sc-item-help" class="ws-help">{{ t('labels.scheme.itemPrefixHelp') }} {{ t('labels.scheme.numbered', { count: v.itemsNumbered }) }}</span>
                  </div>
                  <div class="ws-field">
                    <label class="ws-label" for="sc-weighed">{{ t('labels.scheme.weighedPrefix') }}</label>
                    <select id="sc-weighed" class="ws-select" (change)="patch({ weighedPrefix: value($event) })" [attr.aria-invalid]="formError() ? 'true' : null" [attr.aria-describedby]="'sc-weighed-help'">
                      <option value="" [selected]="form().weighedPrefix === ''">{{ t('labels.scheme.notUsed') }}</option>
                      @for (p of weighedPrefixes; track p) {
                        <option [value]="p" [selected]="p === form().weighedPrefix">{{ p }}</option>
                      }
                    </select>
                    <span id="sc-weighed-help" class="ws-help">{{ t('labels.scheme.weighedHelp') }}</span>
                    @if (formError(); as e) {
                      <span class="ws-error">{{ e }}</span>
                    }
                  </div>
                </div>
                @if (form().weighedPrefix !== '') {
                  <div class="ws-field">
                    <label class="ws-label" for="sc-layout">{{ t('labels.scheme.layout') }}</label>
                    <select id="sc-layout" class="ws-select" (change)="setLayout(value($event))">
                      @for (l of layouts; track l) {
                        <option [value]="l" [selected]="l === form().layout">{{ t('labels.scheme.layout.' + l) }}</option>
                      }
                    </select>
                  </div>
                  <div class="ws-grid">
                    <div class="ws-field">
                      <label class="ws-label" for="sc-value">{{ t('labels.scheme.value') }}</label>
                      <select id="sc-value" class="ws-select" (change)="setValueKind(value($event))">
                        <option value="weight" [selected]="form().weighedValue === 'weight'">{{ t('labels.scheme.value.weight') }}</option>
                        <option value="price" [selected]="form().weighedValue === 'price'">{{ t('labels.scheme.value.price') }}</option>
                      </select>
                    </div>
                    <div class="ws-field">
                      <label class="ws-label" for="sc-decimals">{{ t('labels.scheme.decimals') }}</label>
                      <select id="sc-decimals" class="ws-select" (change)="patch({ weighedDecimals: +value($event) })">
                        @for (d of decimalChoices(); track d) {
                          <option [value]="d" [selected]="d === form().weighedDecimals">{{ d }}</option>
                        }
                      </select>
                    </div>
                  </div>
                  @if (example(); as ex) {
                    <p class="ws-help" data-testid="scheme-example">{{ t('labels.scheme.example', { code: ex.code, value: ex.value }) }} {{ t('labels.scheme.most', { most: ex.most, codes: ex.codes }) }}</p>
                  }
                  <p class="ws-help">{{ t('labels.scheme.changeWarning') }}</p>
                }
                <div class="actions">
                  <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy()">{{ t('labels.scheme.save') }}</button>
                </div>
              </form>
            } @else {
              <p>{{ t('labels.scheme.readonly.item', { prefix: v.scheme.itemPrefix }) }}</p>
              <p>{{ v.scheme.weighedPrefix ? t('labels.scheme.readonly.weighed', { prefix: v.scheme.weighedPrefix }) : t('labels.scheme.readonly.none') }}</p>
            }
          </div>
        </details>
      }
    </div>
  `,
  styles: `
    .kinds { border: 0; padding: 0; margin: 0; min-width: 0; }
    .choice { display: flex; align-items: center; gap: var(--space-2); min-height: 32px; }
    .found { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
    .found li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-2) var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--surface); }
    .found li span { display: grid; }
    .small { width: 7rem; }
    .batch { margin-top: var(--space-2); max-width: 22rem; }
    .give { margin-top: var(--space-2); }
    .empty { text-align: center; color: var(--ink-subtle); padding: var(--space-8) var(--space-4); }
    .chosen { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
    .chosen span { display: grid; }
    .inline { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
    .scheme summary { cursor: pointer; font-weight: 600; min-height: 32px; }
    .scheme-body { margin-top: var(--space-4); }
  `,
})
export class LabelsPage implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly branches = inject(BranchStore);

  protected readonly sizes = LABEL_SIZES;
  protected readonly most = MOST_LABELS;
  protected readonly itemPrefixes = ITEM_PREFIXES;
  protected readonly weighedPrefixes = WEIGHED_PREFIXES;
  protected readonly layouts = Object.keys(LAYOUTS) as Layout[];

  protected readonly kind = signal<Kind>('item');
  protected readonly sizeId = signal(LABEL_SIZES[0].id);
  protected readonly names = signal<Names>('both');
  /** Bars, which every scanner reads, or a QR code, which says more and needs a scanner that reads them. */
  protected readonly codeKind = signal<CodeKind>('barcode');
  protected readonly qrModule = QR_MODULE_MM;
  protected readonly view = signal<SchemeView | null>(null);
  protected readonly rows = signal<ItemRow[]>([]);
  protected readonly weighed = signal<ProductView | null>(null);
  protected readonly weight = signal('');
  /** The weighed item's batches with stock at the branch being worked in, when it is kept by batch. */
  protected readonly weighedBatches = signal<BatchRow[] | null>(null);
  protected readonly weighedBatchId = signal('');
  protected readonly weighedCopies = signal('1');
  protected readonly scaleInput = signal('');
  protected readonly q = signal('');
  protected readonly found = signal<ProductView[]>([]);
  protected readonly searching = signal(false);
  protected readonly busy = signal(false);
  protected readonly notice = signal<{ kind: 'error' | 'success'; text: string } | null>(null);
  protected readonly schemeOpen = signal(false);
  protected readonly form = signal<SchemeForm>({ itemPrefix: '04', weighedPrefix: '', layout: '5-5', weighedValue: 'weight', weighedDecimals: 3 });
  protected readonly formError = signal<string | null>(null);
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private searchRun = 0;

  protected readonly size = computed(() => LABEL_SIZES.find((s) => s.id === this.sizeId()) ?? LABEL_SIZES[0]);
  protected readonly canManage = computed(() => this.view()?.can.manage ?? false);
  protected readonly weighedOff = computed(() => {
    const v = this.view();
    return v !== null && v.scheme.weighedPrefix === null;
  });

  /** The scheme as the form has it, or null while the form asks for something the scheme cannot be. */
  private readonly formScheme = computed<BarcodeScheme>(() => {
    const f = this.form();
    return {
      itemPrefix: f.itemPrefix,
      weighedPrefix: f.weighedPrefix === '' ? null : f.weighedPrefix,
      weighedItemDigits: LAYOUTS[f.layout].digits,
      weighedVerifier: LAYOUTS[f.layout].verifier,
      weighedValue: f.weighedValue,
      weighedDecimals: f.weighedDecimals,
    };
  });
  protected readonly decimalChoices = computed(() => (this.form().weighedValue === 'price' ? [0, 1, 2] : [0, 1, 2, 3]));
  /** A barcode as the form's layout would write it: scale code 42 and the digits 250 as the value. */
  protected readonly example = computed(() => {
    const scheme = this.formScheme();
    if (scheme.weighedPrefix === null) return null;
    const value = 250 / 10 ** scheme.weighedDecimals;
    const made = weighedCode(scheme, 42, value);
    if (!('code' in made)) return null;
    return { code: made.code, value: value.toFixed(scheme.weighedDecimals), most: maxWeighedValue(scheme).toFixed(scheme.weighedDecimals), codes: String(maxScaleCode(scheme)) };
  });

  /** What stands on the weighed label, or why there is none yet. */
  protected readonly weighedState = computed<WeighedState>(() => {
    const none: WeighedState = { label: null, problem: null };
    const problem = (key: string, params?: Record<string, string | number>): WeighedState => ({ label: null, problem: { key, params } });
    const p = this.weighed();
    const scheme = this.view()?.scheme;
    const qr = this.codeKind() === 'qr';
    if (!p || !scheme) return none;
    if (!qr && p.variant.scaleCode === null) return problem('labels.problem.noScaleCode');
    const text = this.weight().trim();
    if (!text) return none;
    const value = Number(text);
    if (!/^\d+(\.\d+)?$/.test(text) || !(value > 0)) return problem('labels.problem.weight');
    const sale = weighedSale({ value, valueIs: 'weight' }, { sellingPrice: p.variant.sellingPrice, unitDecimals: p.unit.decimals });
    if ('error' in sale) return problem('labels.problem.fine', { decimals: p.unit.decimals });
    if (!(sale.price > 0)) return problem('labels.problem.noPrice');
    let code: string;
    if (qr) {
      // A QR code has room for the item's own code, the weight and the price: no scale code, no layout to set up.
      const named = this.batchOf(this.weighedBatches(), this.weighedBatchId());
      const said = labelCode({ item: this.itemCode(p), quantity: value, price: sale.price, ...this.batchFacts(named) });
      if (said === null) return problem(named ? 'labels.problem.batchChars' : 'labels.problem.qrTooMuch');
      const tooLarge = this.qrProblem(said);
      if (tooLarge) return problem(tooLarge);
      code = said;
    } else {
      const made = weighedCode(scheme, p.variant.scaleCode as number, scheme.weighedValue === 'price' ? sale.price : value);
      if (!('code' in made)) {
        if (made.error === 'VALUE_TOO_LARGE') return problem('labels.problem.tooLarge', { most: maxWeighedValue(scheme).toFixed(scheme.weighedDecimals) });
        if (made.error === 'VALUE_TOO_FINE') return problem('labels.problem.fineForCode', { decimals: scheme.weighedDecimals });
        if (made.error === 'SCALE_CODE_TOO_LONG') return problem('labels.problem.scaleCodeLong');
        return problem('labels.problem.weight');
      }
      code = made.code;
    }
    const batch = qr ? this.batchLine(this.batchOf(this.weighedBatches(), this.weighedBatchId())) : null;
    const label = { ...this.namesOf(p), codeKind: this.codeKind(), code, batch, detail: `${value.toFixed(p.unit.decimals)} ${this.labelUnit(p)} × ${formatInr(p.variant.sellingPrice)}`, price: formatInr(sale.price), mrp: null };
    return { label, problem: null };
  });

  protected readonly labels = computed<LabelView[]>(() => {
    const out: LabelView[] = [];
    if (this.kind() === 'item') {
      for (const row of this.rows()) {
        const copies = this.copiesOf(row.copies);
        if (copies === null || this.rowProblem(row) !== null) continue;
        const p = row.product;
        const mrp = p.variant.mrp !== null && p.variant.mrp !== p.variant.sellingPrice ? this.t('labels.mrp', { price: formatInr(p.variant.mrp) }) : null;
        const named = this.codeKind() === 'qr' ? this.batchOf(row.batches, row.batchId) : null;
        const code = this.codeKind() === 'qr' ? (labelCode({ item: this.itemCode(p), ...this.batchFacts(named) }) as string) : p.barcodes[0];
        const base = { ...this.namesOf(p), codeKind: this.codeKind(), code, batch: this.batchLine(named), detail: p.unit.decimals > 0 ? `1 ${this.labelUnit(p)}` : p.variant.sku, price: formatInr(p.variant.sellingPrice), mrp };
        for (let i = 0; i < copies; i++) out.push({ ...base, key: `${p.id}:${i}` });
      }
      return out;
    }
    const label = this.weighedState().label;
    const copies = this.copiesOf(this.weighedCopies());
    if (label && copies !== null && (this.codeKind() === 'qr' || !this.weighedOff())) for (let i = 0; i < copies; i++) out.push({ ...label, key: `w:${i}` });
    return out;
  });
  protected readonly canPrint = computed(() => this.labels().length > 0 && this.labels().length <= MOST_LABELS);

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (n: number) => formatInr(n);
  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected itemName(p: ProductView): string {
    return this.i18n.lang() === 'ta' && p.nameTa ? p.nameTa : p.name;
  }
  protected unitName(p: ProductView): string {
    return this.i18n.lang() === 'ta' && p.unit.nameTa ? p.unit.nameTa : p.unit.name;
  }

  constructor() {
    // A batch has its stock at a branch: with another branch chosen, the batches offered are that branch's.
    whenBranchChanges(() => {
      this.rows.update((rows) => rows.map((r) => ({ ...r, batches: null, batchId: '' })));
      this.weighedBatches.set(null);
      this.weighedBatchId.set('');
      for (const r of this.rows()) void this.loadBatches(r.product);
      const weighed = this.weighed();
      if (weighed) void this.loadBatches(weighed);
    });
  }

  async ngOnInit(): Promise<void> {
    try {
      const view = await this.api.get<SchemeView>('/catalogue/barcode-scheme');
      this.applyView(view);
      const item = this.route.snapshot.queryParamMap.get('item');
      if (item) {
        const product = await this.api.get<ProductView>(`/catalogue/products/${encodeURIComponent(item)}`);
        this.rows.set([{ product, copies: '1', batches: null, batchId: '' }]);
        void this.loadBatches(product);
      }
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    }
  }

  protected setKind(kind: Kind): void {
    this.kind.set(kind);
    this.q.set('');
    this.found.set([]);
    this.notice.set(null);
  }

  protected setCodeKind(value: string): void {
    this.codeKind.set(value === 'qr' ? 'qr' : 'barcode');
    this.notice.set(null);
  }

  /** What stands for the item in a QR code: a barcode it holds, or its SKU, which every item has. */
  protected itemCode(p: ProductView): string {
    return p.barcodes[0] ?? p.variant.sku;
  }

  /** Why a QR code cannot be on this label, as a dictionary key, or null. */
  private qrProblem(text: string): string | null {
    const side = qrSideMm(text, QR_MODULE_MM);
    if (side === null) return 'labels.problem.qrTooMuch';
    return side > this.size().heightMm - 2 * LABEL_EDGE_MM ? 'labels.problem.qrTooLarge' : null;
  }

  protected setNames(value: string): void {
    this.names.set(value === 'ta' || value === 'en' ? value : 'both');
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
        // A weighed label is for what is sold by weight or measure.
        if (run === this.searchRun) this.found.set(this.kind() === 'weighed' ? rows.filter((p) => p.unit.decimals > 0) : rows);
      } catch (error) {
        if (run === this.searchRun) this.notice.set({ kind: 'error', text: this.messageFor(error) });
      } finally {
        if (run === this.searchRun) this.searching.set(false);
      }
    }, 200);
  }

  protected has(p: ProductView): boolean {
    return this.kind() === 'item' && this.rows().some((r) => r.product.id === p.id);
  }

  protected choose(p: ProductView): void {
    if (this.kind() === 'item') {
      if (!this.has(p)) this.rows.update((rows) => [...rows, { product: p, copies: '1', batches: null, batchId: '' }]);
    } else {
      this.weighed.set(p);
      this.scaleInput.set(p.variant.scaleCode === null ? '' : String(p.variant.scaleCode));
      this.weight.set('');
      this.weighedBatches.set(null);
      this.weighedBatchId.set('');
    }
    void this.loadBatches(p);
    this.q.set('');
    this.found.set([]);
  }

  /** What the QR code of a row's label says, word for word: the item's code, and its batch when one is chosen. */
  protected rowCode(row: ItemRow): string {
    return labelCode({ item: this.itemCode(row.product), ...this.batchFacts(this.batchOf(row.batches, row.batchId)) }) ?? this.itemCode(row.product);
  }

  protected setBatch(row: ItemRow, batchId: string): void {
    this.rows.update((rows) => rows.map((r) => (r === row ? { ...r, batchId } : r)));
  }

  /** A batch in the chooser: its number and when it expires. */
  protected batchWords(b: BatchRow): string {
    return b.expiryDate ? `${b.batchNo} · ${this.t('labels.exp')} ${this.shortDate(b.expiryDate)}` : `${b.batchNo} · ${this.t('expiry.noDate')}`;
  }

  /**
   * The batches of an item kept by batch as the stock list has them at the branch being worked in: those whose stock
   * is not nought, first-expiring first. The first that is not past its date is proposed, as the stock itself is used.
   */
  private async loadBatches(p: ProductView): Promise<void> {
    if (!p.trackBatches) return;
    const branchId = this.branches.current()?.id;
    if (!branchId) return;
    try {
      const view = await this.api.get<BatchesView>(`/inventory/batches?variantId=${p.variant.id}&branchId=${branchId}`);
      const batches = view.batches.length > 0 ? view.batches : null;
      const proposed = (view.batches.find((b) => b.state !== 'expired') ?? view.batches[0])?.batchId ?? '';
      this.rows.update((rows) => rows.map((r) => (r.product.id === p.id ? { ...r, batches, batchId: proposed } : r)));
      if (this.weighed()?.id === p.id) {
        this.weighedBatches.set(batches);
        this.weighedBatchId.set(proposed);
      }
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    }
  }

  private batchOf(batches: BatchRow[] | null, batchId: string): BatchRow | null {
    return batchId === '' ? null : (batches?.find((b) => b.batchId === batchId) ?? null);
  }

  /** What the QR code says of a batch: its number, and its expiry date when it has one. */
  private batchFacts(b: BatchRow | null): { batch?: string; expiry?: string } {
    return b === null ? {} : { batch: b.batchNo, ...(b.expiryDate ? { expiry: b.expiryDate } : {}) };
  }

  /** What the label says of a batch in words, the date first so that a long batch number never pushes it off. */
  private batchLine(b: BatchRow | null): string | null {
    if (b === null) return null;
    const tamil = this.names() === 'ta' || (this.names() === 'both' && this.i18n.lang() === 'ta');
    return b.expiryDate ? `${translate(adminDictionaries, tamil ? 'ta' : 'en', 'labels.exp')} ${this.shortDate(b.expiryDate)} · ${b.batchNo}` : b.batchNo;
  }

  /** A date as a label has room for it: day, month, year in two digits each. */
  private shortDate(iso: string): string {
    return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}`;
  }

  protected remove(row: ItemRow): void {
    this.rows.update((rows) => rows.filter((r) => r !== row));
  }

  protected setCopies(row: ItemRow, copies: string): void {
    this.rows.update((rows) => rows.map((r) => (r === row ? { ...r, copies } : r)));
  }

  /** A whole number of copies from 1 to 99, or null. */
  protected copiesOf(text: string): number | null {
    const n = Number(text.trim());
    return /^\d{1,2}$/.test(text.trim()) && n >= 1 ? n : null;
  }

  /** Why a row prints no label, as a dictionary key, or null. */
  protected rowProblem(row: ItemRow): string | null {
    if (this.codeKind() === 'qr') {
      const said = labelCode({ item: this.itemCode(row.product), ...this.batchFacts(this.batchOf(row.batches, row.batchId)) });
      if (said === null) return 'labels.problem.batchChars';
      return this.qrProblem(said) ?? (this.copiesOf(row.copies) === null ? 'labels.problem.copies' : null);
    }
    const code = row.product.barcodes[0];
    if (!code) return 'labels.noBarcode';
    const width = barcodeWidthMm(code, this.size().moduleMm);
    if (width === null) return 'labels.problem.unprintable';
    if (width > this.size().widthMm - 2 * LABEL_SIDE_MM) return 'labels.problem.tooWide';
    return this.copiesOf(row.copies) === null ? 'labels.problem.copies' : null;
  }

  protected async giveBarcode(row: ItemRow): Promise<void> {
    await this.run(async () => {
      const product = await this.api.post<ProductView>(`/catalogue/products/${row.product.id}/barcode`);
      this.rows.update((rows) => rows.map((r) => (r === row ? { ...r, product } : r)));
      this.notice.set({ kind: 'success', text: this.t('labels.gave', { name: this.itemName(product), code: product.barcodes[0] }) });
      await this.reloadView();
    });
  }

  protected async saveScaleCode(p: ProductView): Promise<void> {
    const text = this.scaleInput().trim();
    if (!/^\d{1,6}$/.test(text) || Number(text) < 1) {
      this.notice.set({ kind: 'error', text: this.t('labels.error.scaleCodeFormat') });
      return;
    }
    await this.setScaleCode(p, Number(text));
  }

  protected async nextScaleCode(p: ProductView): Promise<void> {
    await this.setScaleCode(p, 'next');
  }

  protected print(): void {
    if (this.canPrint()) window.print();
  }

  protected patch(change: Partial<SchemeForm>): void {
    this.form.update((f) => ({ ...f, ...change }));
    this.formError.set(null);
  }

  protected setLayout(value: string): void {
    if (value in LAYOUTS) this.patch({ layout: value as Layout });
  }

  protected setValueKind(value: string): void {
    const weighedValue = value === 'price' ? 'price' : 'weight';
    // A price keeps two decimals at most.
    this.patch({ weighedValue, weighedDecimals: weighedValue === 'price' ? Math.min(this.form().weighedDecimals, 2) : this.form().weighedDecimals });
  }

  protected async saveScheme(event: Event): Promise<void> {
    event.preventDefault();
    const scheme = this.formScheme();
    if (scheme.weighedPrefix !== null && scheme.weighedPrefix === scheme.itemPrefix) {
      this.formError.set(this.t('labels.scheme.error.clash'));
      return;
    }
    await this.run(async () => {
      const view = await this.api.put<SchemeView>('/catalogue/barcode-scheme', scheme);
      this.applyView(view);
      this.notice.set({ kind: 'success', text: this.t('labels.scheme.saved') });
    });
  }

  private async setScaleCode(p: ProductView, scaleCode: number | 'next'): Promise<void> {
    await this.run(async () => {
      const product = await this.api.put<ProductView>(`/catalogue/products/${p.id}/scale-code`, { scaleCode });
      this.weighed.set(product);
      this.scaleInput.set(product.variant.scaleCode === null ? '' : String(product.variant.scaleCode));
      this.notice.set({ kind: 'success', text: this.t('labels.scaleCode.saved', { code: product.variant.scaleCode ?? '' }) });
      await this.reloadView();
    });
  }

  private async run(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.notice.set(null);
    try {
      await work();
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  private async reloadView(): Promise<void> {
    const view = await this.api.get<SchemeView>('/catalogue/barcode-scheme');
    this.view.set(view);
  }

  private applyView(view: SchemeView): void {
    this.view.set(view);
    const s = view.scheme;
    this.form.set({ itemPrefix: s.itemPrefix, weighedPrefix: s.weighedPrefix ?? '', layout: layoutOf(s), weighedValue: s.weighedValue, weighedDecimals: s.weighedDecimals });
    this.formError.set(null);
  }

  /** The name on the label, and under it the name in the other language when both are asked for. */
  private namesOf(p: ProductView): { name: string; second: string | null } {
    const ta = p.nameTa?.trim() || null;
    const choice = this.names();
    if (choice === 'en' || ta === null) return { name: p.name, second: null };
    if (choice === 'ta') return { name: ta, second: null };
    return this.i18n.lang() === 'ta' ? { name: ta, second: p.name } : { name: p.name, second: ta };
  }

  /**
   * The unit as the label says it: in Tamil where the names are, and otherwise the
   * symbol of the unit where it has one (kg, not Kilogram: a label is small).
   */
  private labelUnit(p: ProductView): string {
    const tamil = this.names() === 'ta' || (this.names() === 'both' && this.i18n.lang() === 'ta');
    if (tamil && p.unit.nameTa) return p.unit.nameTa;
    return UNIT_SYMBOLS[p.unit.code] ?? p.unit.name;
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      const field = error.errors[0]?.code;
      if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
      if (error.code === 'HAS_BARCODE') return this.t('labels.error.hasBarcode');
      if (error.code === 'NUMBERS_USED_UP') return this.t('labels.error.numbersUsedUp');
      if (error.code === 'UNIT_NOT_MEASURED') return this.t('labels.error.unitNotMeasured');
      if (error.code === 'SCALE_CODE_IN_USE') return this.t('labels.error.scaleCodeInUse', { code: this.scaleInput().trim(), name: String(error.details['name'] ?? '') });
      if (error.code === 'SCALE_CODES_USED_UP') return this.t('labels.error.scaleCodesUsedUp');
      if (error.code === 'SCALE_CODES_TOO_LONG') return this.t('labels.scheme.error.codesTooLong', { code: String(error.details['largestScaleCode'] ?? '') });
      if (field === 'SCALE_CODE_TOO_LONG') return this.t('labels.error.scaleCodeTooLong', { most: maxScaleCode(this.view()?.scheme ?? { weighedItemDigits: 5 }) });
      if (field === 'SCALE_CODE_FORMAT') return this.t('labels.error.scaleCodeFormat');
      if (field === 'PREFIXES_CLASH') return this.t('labels.scheme.error.clash');
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('errors.forbidden');
    }
    return this.t('errors.generic');
  }
}
