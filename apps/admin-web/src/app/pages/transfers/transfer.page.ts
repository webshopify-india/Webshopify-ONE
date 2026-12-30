import { ChangeDetectionStrategy, Component, DOCUMENT, OnInit, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatInr, formatWhenInIndia } from '@webshopify-one/i18n';
import { SessionStore } from '../../core/session.store';
import { ApiError, ApiService, type ApiFieldError } from '../../core/api.service';
import { BranchStore } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import type { BranchEnd, TransferLine, TransferView } from './transfer.types';

/**
 * One transfer (WSO-041, ADR-020): what was sent, from where to where, and what
 * became of it. While it is on its way the branch it is going to says what
 * arrived, and the branch that sent it can take it back. It prints as the
 * delivery challan that may travel with the goods (CGST Rule 55).
 */
@Component({
  selector: 'ws-transfer-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <p class="no-print"><a routerLink="/app/transfers">← {{ t('transfers.title') }}</a></p>

      @if (notice(); as n) {
        <div class="ws-banner no-print" role="status" [class.ws-banner--error]="n.kind === 'error'" [class.ws-banner--success]="n.kind === 'success'">{{ n.text }}</div>
      }

      @if (view(); as v) {
        <header class="ws-row ws-row--between">
          <div class="head">
            <p class="challan only-print">{{ t('transfers.challan') }}</p>
            <h1 class="ws-page-title">{{ t('transfers.heading', { no: v.docNo }) }}</h1>
            <p class="ws-page-subtitle">
              <span class="ws-pill" data-testid="status" [class.ws-pill--pending]="v.status === 'in_transit'" [class.ws-pill--online]="v.status === 'received'" [class.ws-pill--muted]="v.status === 'cancelled'">{{ t('transfers.status.' + v.status) }}</span>
              {{ t('transfers.sentLine', { when: when(v.sentAt), by: v.sentBy ?? '' }) }}
            </p>
          </div>
          <button type="button" class="ws-btn ws-btn--secondary no-print" (click)="print()">{{ t('transfers.print') }}</button>
        </header>

        <section class="ends" [attr.aria-label]="t('transfers.col.branch')">
          <div class="ws-card end">
            <h2 class="end__label">{{ t('transfers.from') }}</h2>
            <p class="end__name">{{ branchName(v.from) }}</p>
            <p class="ws-help">{{ v.shop.legalName }}</p>
            @if (address(v.from); as a) {
              <p class="ws-help">{{ a }}</p>
            }
            @if (v.shop.gstin) {
              <p class="ws-help num">GSTIN {{ v.shop.gstin }}</p>
            }
          </div>
          <div class="ws-card end">
            <h2 class="end__label">{{ t('transfers.toLabel') }}</h2>
            <p class="end__name">{{ branchName(v.to) }}</p>
            <p class="ws-help">{{ v.shop.legalName }}</p>
            @if (address(v.to); as a) {
              <p class="ws-help">{{ a }}</p>
            }
            @if (v.shop.gstin) {
              <p class="ws-help num">GSTIN {{ v.shop.gstin }}</p>
            }
          </div>
        </section>
        @if (v.note) {
          <p class="note">{{ t('transfers.note') }}: {{ v.note }}</p>
        }

        @if (v.status === 'received') {
          <p class="ws-banner" data-testid="closed" [class.ws-banner--warn]="v.closeReason" [class.ws-banner--success]="!v.closeReason">
            {{ t('transfers.receivedLine', { when: when(v.closedAt ?? v.sentAt), by: v.closedBy ?? '' }) }}
            @if (v.closeReason) {
              {{ t('transfers.shortLine', { reason: v.closeReason }) }}
            }
          </p>
        }
        @if (v.status === 'cancelled') {
          <p class="ws-banner ws-banner--warn" data-testid="closed">{{ t('transfers.cancelledLine', { when: when(v.closedAt ?? v.sentAt), by: v.closedBy ?? '', reason: v.closeReason ?? '' }) }}</p>
        }
        @if (v.status === 'in_transit' && !receiving() && !v.can.receive) {
          <p class="ws-banner ws-banner--info no-print">{{ t('transfers.onItsWay', { name: branchName(v.to) }) }}</p>
        }

        <div class="ws-table-wrap">
          <table class="ws-table lines">
            <thead>
              <tr>
                <th scope="col">{{ t('products.item') }}</th>
                <th scope="col" class="hide-sm">{{ t('transfers.col.hsn') }}</th>
                <th scope="col">{{ t('transfers.col.batch') }}</th>
                <th scope="col" class="is-numeric">{{ t('transfers.col.sentQty') }}</th>
                <th scope="col" class="is-numeric">{{ t('transfers.col.arrived') }}</th>
                @if (seesCost()) {
                  <th scope="col" class="is-numeric hide-md">{{ t('transfers.col.value') }}</th>
                }
              </tr>
            </thead>
            <tbody>
              @for (l of v.lines; track l.id; let i = $index) {
                <tr>
                  <td>
                    <strong>{{ lineName(l) }}</strong>
                    @if (otherName(l); as o) {
                      <div class="ws-help">{{ o }}</div>
                    }
                    @if (lineError(i); as e) {
                      <div class="ws-error">{{ e }}</div>
                    }
                  </td>
                  <td class="num hide-sm">{{ l.hsnCode ?? '—' }}</td>
                  <td>
                    @if (l.batchNo) {
                      <span class="num">{{ l.batchNo }}</span>
                      <div class="ws-help">{{ words(l) }}</div>
                    } @else {
                      —
                    }
                  </td>
                  <td class="is-numeric"><span class="num">{{ l.qtySentText }}</span> <span class="unit">{{ unitName(l) }}</span></td>
                  <td class="is-numeric">
                    @if (receiving()) {
                      <input class="ws-input num small" inputmode="decimal" [attr.aria-label]="t('transfers.col.arrived') + ': ' + lineName(l)" [attr.aria-invalid]="lineError(i) ? 'true' : null" [value]="arrived()[l.id] ?? ''" (input)="setArrived(l, value($event))" />
                    } @else if (l.qtyReceivedText !== null) {
                      <span class="num">{{ l.qtyReceivedText }}</span>
                      @if (l.short) {
                        <div class="ws-help short">{{ t('transfers.shortQty', { qty: l.shortText ?? '' }) }}</div>
                      }
                    } @else {
                      —
                    }
                  </td>
                  @if (seesCost()) {
                    <td class="is-numeric num hide-md">{{ l.value === null ? '—' : inr(l.value) }}</td>
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (seesCost()) {
          <p class="total" data-testid="value">
            @if (v.unvalued === v.lines.length) {
              <span class="ws-help">{{ t('transfers.noValue') }}</span>
            } @else {
              {{ t('transfers.total', { value: inr(v.value) }) }}
              @if (v.unvalued > 0) {
                <span class="ws-help">{{ t('transfers.unvalued', { count: v.unvalued }) }}</span>
              }
            }
          </p>
        }

        @if (receiving()) {
          <form class="ws-card ws-stack no-print" (submit)="receive($event)" data-testid="receive-form">
            <p class="ask">{{ t('transfers.receiveHelp') }}</p>
            @if (anyShort()) {
              <div class="ws-field">
                <label class="ws-label" for="tr-reason">{{ t('transfers.shortReason') }}</label>
                <input id="tr-reason" class="ws-input" maxlength="300" [value]="reason()" (input)="reason.set(value($event))" [attr.aria-invalid]="error('reason') ? 'true' : null" />
                @if (error('reason'); as e) {
                  <span class="ws-error">{{ e }}</span>
                }
              </div>
            }
            <div class="ws-row">
              <button type="submit" class="ws-btn ws-btn--primary" [disabled]="busy()">{{ busy() ? t('common.loading') : t('transfers.receiveConfirm') }}</button>
              <button type="button" class="ws-btn ws-btn--ghost" (click)="stop()">{{ t('common.cancel') }}</button>
            </div>
          </form>
        } @else if (cancelling()) {
          <form class="ws-card ws-stack no-print" (submit)="cancel($event)" data-testid="cancel-form">
            <p class="ask">{{ t('transfers.cancelAsk', { name: branchName(v.from) }) }}</p>
            <div class="ws-field">
              <label class="ws-label" for="tr-cancel-reason">{{ t('transfers.cancelReason') }}</label>
              <input id="tr-cancel-reason" class="ws-input" maxlength="300" required [value]="reason()" (input)="reason.set(value($event))" [attr.aria-invalid]="error('reason') ? 'true' : null" />
              @if (error('reason'); as e) {
                <span class="ws-error">{{ e }}</span>
              }
            </div>
            <div class="ws-row">
              <button type="submit" class="ws-btn ws-btn--danger" [disabled]="busy()">{{ busy() ? t('common.loading') : t('transfers.cancelConfirm') }}</button>
              <button type="button" class="ws-btn ws-btn--ghost" (click)="stop()">{{ t('common.cancel') }}</button>
            </div>
          </form>
        } @else if (v.can.receive || v.can.cancel) {
          <div class="ws-row no-print">
            @if (v.can.receive) {
              <button type="button" class="ws-btn ws-btn--primary" (click)="startReceiving(v)">{{ t('transfers.receive') }}</button>
            }
            @if (v.can.cancel) {
              <button type="button" class="ws-btn ws-btn--ghost" (click)="startCancelling()">{{ t('transfers.cancel') }}</button>
            }
          </div>
        }

        <p class="signature only-print">{{ t('transfers.signature') }}</p>
      } @else {
        <p class="ws-help">{{ loading() ? t('common.loading') : '' }}</p>
      }
    </div>
  `,
  styles: `
    .head { flex: 1 1 320px; min-width: 0; }
    .ends { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: var(--space-4); }
    .end { display: flex; flex-direction: column; gap: 2px; }
    .end__label { margin: 0; font-size: 13px; line-height: 18px; font-weight: 500; color: var(--ink-muted); }
    .end__name { margin: 0; font-size: 18px; line-height: 26px; font-weight: 600; }
    .end .ws-help { margin: 0; }
    .note { margin: 0; }
    .small { width: 112px; text-align: right; }
    /* The template's own space between the figure and its unit is dropped by the compiler: the gap is made here. */
    .unit { margin-left: var(--space-1); color: var(--ink-muted); font-size: 14px; }
    .short { color: var(--red-600); }
    .total { margin: 0; font-weight: 600; display: flex; gap: var(--space-3); flex-wrap: wrap; align-items: baseline; }
    .total .ws-help { font-weight: 400; }
    .ask { margin: 0; max-width: 720px; }
    .challan { margin: 0; font-size: 13px; letter-spacing: 0.04em; text-transform: uppercase; }
    .signature { margin-top: 64px; padding-top: var(--space-2); border-top: 1px solid #000; width: 240px; font-size: 13px; }
  `,
})
export class TransferPage implements OnInit {
  protected readonly seesCost = inject(SessionStore).seesCost;
  readonly id = input.required<string>();
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly branches = inject(BranchStore);
  private readonly document = inject(DOCUMENT);

  protected readonly view = signal<TransferView | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly notice = signal<{ kind: 'error' | 'success'; text: string } | null>(null);
  protected readonly receiving = signal(false);
  protected readonly cancelling = signal(false);
  /** What is typed as arrived for each line while receiving. */
  protected readonly arrived = signal<Record<string, string>>({});
  protected readonly reason = signal('');
  protected readonly errors = signal<ApiFieldError[]>([]);
  /** Less typed than was sent on some line: the receipt has to say why. */
  protected readonly anyShort = computed(() => {
    const typed = this.arrived();
    return (this.view()?.lines ?? []).some((l) => (typed[l.id] ?? '').trim() !== '' && Number(typed[l.id]) < l.qtySent);
  });

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected when = (iso: string) => formatWhenInIndia(iso);
  protected inr = (amount: number) => formatInr(amount);
  protected branchName = (b: BranchEnd) => this.branches.nameOf(b);
  /** A batch's expiry date as it is written on the pack, or that it has none. */
  protected words = (l: TransferLine) => l.expiryDate ?? this.t('expiry.noDate');
  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
  protected lineName(l: TransferLine): string {
    return this.i18n.lang() === 'ta' && l.nameTa ? l.nameTa : l.name;
  }
  protected otherName(l: TransferLine): string | null {
    if (!l.nameTa) return null;
    return this.i18n.lang() === 'ta' ? l.name : l.nameTa;
  }
  protected unitName(l: TransferLine): string {
    return this.i18n.lang() === 'ta' && l.unit.nameTa ? l.unit.nameTa : l.unit.name;
  }
  protected address(b: BranchEnd): string {
    return [b.address.line1, b.address.line2, b.address.city, b.address.pincode].filter(Boolean).join(', ');
  }

  async ngOnInit(): Promise<void> {
    await this.load();
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.view.set(await this.api.get<TransferView>(`/inventory/transfers/${this.id()}`));
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.loading.set(false);
    }
  }

  protected print(): void {
    this.document.defaultView?.print();
  }

  /** Receiving starts from "everything arrived": the person changes the lines where it did not. */
  protected startReceiving(v: TransferView): void {
    this.arrived.set(Object.fromEntries(v.lines.map((l) => [l.id, l.qtySentText.replace('−', '-')])));
    this.reason.set('');
    this.errors.set([]);
    this.notice.set(null);
    this.cancelling.set(false);
    this.receiving.set(true);
  }
  protected startCancelling(): void {
    this.reason.set('');
    this.errors.set([]);
    this.notice.set(null);
    this.receiving.set(false);
    this.cancelling.set(true);
  }
  protected stop(): void {
    this.receiving.set(false);
    this.cancelling.set(false);
    this.errors.set([]);
  }
  protected setArrived(l: TransferLine, typed: string): void {
    this.arrived.update((a) => ({ ...a, [l.id]: typed }));
    this.errors.set([]);
  }

  protected async receive(event: Event): Promise<void> {
    event.preventDefault();
    const v = this.view();
    if (!v) return;
    const typed = this.arrived();
    await this.run('transfers.received', () =>
      this.api.post<TransferView>(`/inventory/transfers/${v.id}/receive`, {
        // What is typed goes as a number, or as nothing when it is not one: the API says so at the line.
        lines: v.lines.map((l) => ({ lineId: l.id, qtyReceived: (typed[l.id] ?? '').trim() === '' || Number.isNaN(Number(typed[l.id])) ? null : Number(typed[l.id]) })),
        reason: this.reason().trim() || undefined,
      }),
    );
  }

  protected async cancel(event: Event): Promise<void> {
    event.preventDefault();
    const v = this.view();
    if (!v) return;
    await this.run('transfers.cancelled', () => this.api.post<TransferView>(`/inventory/transfers/${v.id}/cancel`, { reason: this.reason().trim() }));
  }

  private async run(done: string, work: () => Promise<TransferView>): Promise<void> {
    this.busy.set(true);
    this.notice.set(null);
    this.errors.set([]);
    try {
      this.view.set(await work());
      this.stop();
      this.notice.set({ kind: 'success', text: this.t(done) });
    } catch (error) {
      if (error instanceof ApiError && error.errors.length) this.errors.set(error.errors);
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
      // Someone else received or took it back meanwhile: show what it is now.
      if (error instanceof ApiError && error.code === 'TRANSFER_CLOSED') {
        this.stop();
        await this.load();
      }
    } finally {
      this.busy.set(false);
    }
  }

  protected error(field: string): string | null {
    const found = this.errors().find((e) => e.field === field);
    return found ? this.said(found) : null;
  }
  protected lineError(index: number): string | null {
    const found = this.errors().find((e) => e.field === `lines.${index}.qtyReceived`);
    return found ? this.said(found) : null;
  }

  /** A refused field in the reader's language. */
  private said(e: ApiFieldError): string {
    switch (e.code) {
      case 'RECEIVED_MORE':
        return this.t('transfers.error.more');
      case 'QTY_DECIMALS':
        return this.t('transfers.error.decimals');
      case 'QTY_NEEDED':
      case 'RECEIPT_INCOMPLETE':
        return this.t('transfers.error.arrived');
      case 'SHORT_REASON':
        return this.t('transfers.error.shortReason');
      case 'CANCEL_REASON':
        return this.t('transfers.error.cancelReason');
    }
    return this.t('transfers.error.field');
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
      if (error.code === 'TRANSFER_CLOSED') return this.t('transfers.error.closed');
      if (error.code === 'TRANSFER_NOT_FOUND') return this.t('transfers.error.notFound');
      if (error.code === 'BRANCH_CLOSED') return this.t('errors.branchClosed');
      if (error.code === 'BRANCH_NOT_ALLOWED') return this.t('errors.branchNotAllowed');
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('errors.forbidden');
      if (error.errors.length) return this.t('transfers.error.check');
    }
    return this.t('errors.generic');
  }
}
