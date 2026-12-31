import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject, input, output, signal } from '@angular/core';
import type { Sheet } from '@webshopify-one/contracts';
import { posDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import { InvoiceSheetComponent } from '@webshopify-one/ui/invoice-sheet';
import type { CounterBridge } from '../../counter/contract';

/** A bill on A4: the last one, or another by its number. Printed, or saved as a PDF. */
@Component({
  selector: 'ws-sheet-page',
  imports: [InvoiceSheetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'key($event)' },
  template: `
    <main>
      <div class="bar no-print">
        <form (submit)="$event.preventDefault(); find()"><label for="sheet-number">{{ t('sheet.find') }}</label><input id="sheet-number" type="text" class="ws-input num" maxlength="16" autocomplete="off" spellcheck="false" [value]="number()" (input)="number.set($any($event.target).value)" /></form>
        @if (sheet()?.copies?.length) { <label class="pick"><input type="checkbox" [checked]="three()" (change)="three.set($any($event.target).checked)" /> {{ t('sheet.three') }}</label> }
        <button type="button" class="ws-btn ws-btn--primary" [disabled]="busy() || !sheet()" (click)="print()">{{ t('sheet.print') }} <kbd>Ctrl P</kbd></button>
        <button type="button" class="ws-btn ws-btn--secondary" [disabled]="busy() || !sheet()" (click)="save()">{{ t('sheet.pdf') }} <kbd>Ctrl S</kbd></button>
        <button type="button" class="ws-btn ws-btn--ghost" (click)="closed.emit()">{{ t('setup.back') }} <kbd>Esc</kbd></button>
      </div>
      <div class="no-print" aria-live="polite">@if (told(); as n) { <div class="ws-banner" [class.ws-banner--error]="n.error" [class.ws-banner--success]="!n.error" data-testid="told">{{ n.text }}</div> }</div>
      @if (sheet(); as s) { <ws-invoice-sheet [sheet]="s" [marks]="three() ? s.copies : s.copies.slice(0, 1)" /> }
    </main>
  `,
  styles: `
    :host { display: block; min-height: 0; overflow: auto; }
    main { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-4); padding: var(--space-4); }
    .bar { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-2) var(--space-3); }
    form { display: grid; gap: var(--space-1); width: 210px; }
    form input { box-sizing: border-box; width: 100%; min-width: 0; }
    label { font-size: 14px; color: var(--ink-muted); }
    .pick { display: flex; align-items: center; gap: var(--space-2); min-height: 44px; cursor: pointer; }
    .pick input { width: 20px; height: 20px; accent-color: var(--brand-600); }
    kbd { margin-left: var(--space-2); padding: 1px 6px; border-radius: var(--radius-sm); background: var(--surface-3); color: var(--ink-muted); font-family: var(--font-mono); font-size: 12px; white-space: nowrap; }
    @media print { :host { overflow: visible; } main { display: block; padding: 0; } }
  `,
})
export class SheetPage implements OnInit {
  readonly lang = input.required<Lang>();
  readonly closed = output<void>();
  private readonly page = inject(DOCUMENT);
  private readonly counter = this.page.defaultView?.counter as CounterBridge;
  protected readonly sheet = signal<Sheet | null>(null);
  protected readonly number = signal('');
  protected readonly three = signal(false);
  protected readonly busy = signal(false);
  protected readonly told = signal<{ error: boolean; text: string } | null>(null);
  protected t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, this.lang(), key, params);

  ngOnInit(): void {
    void this.show(null);
    setTimeout(() => this.page.getElementById('sheet-number')?.focus());
  }

  protected key(event: KeyboardEvent): void {
    const act = event.key === 'Escape' ? () => this.closed.emit() : event.ctrlKey && event.key.toLowerCase() === 'p' ? () => void this.print() : event.ctrlKey && event.key.toLowerCase() === 's' ? () => void this.save() : null;
    if (!act) return;
    event.preventDefault();
    act();
  }

  private async show(id: string | null): Promise<void> {
    try {
      const sheet = await this.counter.sheet(id, this.lang());
      this.told.set(sheet ? null : { error: true, text: this.t(id === null ? 'sheet.none' : 'returns.notFound') });
      if (sheet) this.sheet.set(sheet);
    } catch {
      this.told.set({ error: true, text: this.t('stopped') });
    }
  }

  protected async find(): Promise<void> {
    const text = this.number().trim();
    const found = text ? (await this.counter.findBills(text).catch(() => []))[0] : undefined;
    if (!found) return this.told.set({ error: true, text: this.t('returns.notFound') });
    await this.show(found.id);
  }

  protected print(): Promise<void> {
    return this.run(() => this.counter.printPage(), 'sheet.printed');
  }

  protected save(): Promise<void> {
    return this.run((s) => this.counter.savePdf(s.fileName), 'sheet.saved');
  }

  private async run(work: (sheet: Sheet) => Promise<boolean>, done: string): Promise<void> {
    const s = this.sheet();
    if (!s || this.busy()) return;
    this.busy.set(true);
    this.told.set(null);
    try {
      // Called off by the person: nothing to say.
      if (await work(s)) this.told.set({ error: false, text: this.t(done, { number: s.number }) });
    } catch (error) {
      console.error(error);
      this.told.set({ error: true, text: this.t('sheet.failed') });
    } finally {
      this.busy.set(false);
    }
  }
}
