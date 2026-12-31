import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { formatInr, posDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import type { CounterBridge, ShiftResult, ShiftView } from '../../counter/contract';
import { indianTime } from './time';
import { amountPaise } from './typed';

/** The cash drawer: open a shift with what is in it, write down what goes in and out, count and close. */
@Component({
  selector: 'ws-shift',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': '$event.preventDefault(); closed.emit()' },
  templateUrl: './shift.html',
  styleUrls: ['./setup.scss', './shift.scss'],
})
export class ShiftPage implements OnInit {
  readonly lang = input.required<Lang>();
  /** A bill is on the screen behind this page and cannot be paid without a shift. */
  readonly billWaits = input(false);
  readonly closed = output<void>();
  private readonly page = inject(DOCUMENT);
  private readonly counter = this.page.defaultView?.counter as CounterBridge;
  protected readonly view = signal<ShiftView | null>(null);
  protected readonly busy = signal(false);
  protected readonly told = signal<{ error: boolean; text: string } | null>(null);
  protected readonly opening = signal('');
  protected readonly amount = signal('');
  protected readonly moveReason = signal('');
  protected readonly counted = signal('');
  protected readonly reason = signal('');
  /** Counted once and not as expected: both are shown, and a reason is wanted. */
  protected readonly differs = signal<{ expected: number; counted: number } | null>(null);
  /** The report of the shift closed on this page, or, with none open, of the last one. */
  protected readonly report = computed(() => (this.view()?.open ? null : (this.view()?.last ?? null)));

  protected t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, this.lang(), key, params);
  protected inr = (paise: number) => formatInr(paise / 100);
  protected when = indianTime;
  protected abs = Math.abs;
  protected value = (event: Event) => (event.target as HTMLInputElement).value;

  async ngOnInit(): Promise<void> {
    await this.look();
  }

  private async look(): Promise<void> {
    try {
      this.view.set(await this.counter.shift());
      this.focus('ws-shift input');
    } catch {
      this.told.set({ error: true, text: this.t('stopped') });
    }
  }

  private focus(selector: string): void {
    const from = this.page.activeElement;
    setTimeout(() => {
      // Whoever has gone on to another field meanwhile stays there: Enter belongs to the form they are in.
      const at = this.page.activeElement;
      if (at !== from && at?.matches('ws-shift input')) return;
      this.page.querySelector<HTMLInputElement>(selector)?.focus();
    });
  }

  private async ask(question: () => Promise<ShiftResult>, done: string): Promise<ShiftResult | null> {
    if (this.busy()) return null;
    this.busy.set(true);
    this.told.set(null);
    try {
      const result = await question();
      if (result.ok) {
        this.told.set({ error: false, text: done });
        await this.look();
      } else if (result.problem !== 'DIFFERS') this.told.set({ error: true, text: this.t(result.problem === 'STATE' || result.problem === 'REASON' ? `shift.${result.problem}` : `problem.${result.problem}`) });
      return result;
    } catch {
      this.told.set({ error: true, text: this.t('stopped') });
      return null;
    } finally {
      this.busy.set(false);
    }
  }

  /** The amount typed, or null after saying that it is none. */
  private cash(text: string, field: string, least = 0): number | null {
    const paise = amountPaise(text);
    if (paise !== null && paise >= least) return paise;
    this.told.set({ error: true, text: this.t('amount.wrong') });
    this.focus(field);
    return null;
  }

  protected async open(): Promise<void> {
    const cash = this.cash(this.opening(), '#opening');
    if (cash === null) return;
    if ((await this.ask(() => this.counter.openShift(cash), this.t('shift.opened')))?.ok) this.opening.set('');
  }

  protected async move(way: 1 | -1): Promise<void> {
    const cash = this.cash(this.amount(), '#amount', 1);
    if (cash === null) return;
    const result = await this.ask(() => this.counter.moveCash(way * cash, this.moveReason()), this.t(way > 0 ? 'shift.wasIn' : 'shift.wasOut', { amount: this.inr(cash) }));
    if (result && !result.ok && result.problem === 'REASON') return this.focus('#move-reason');
    if (!result?.ok) return;
    this.amount.set('');
    this.moveReason.set('');
    // What was expected is another amount now.
    this.differs.set(null);
  }

  protected async close(): Promise<void> {
    const cash = this.cash(this.counted(), '#counted');
    if (cash === null) return;
    const again = this.differs()?.counted === cash;
    const result = await this.ask(() => this.counter.closeShift(cash, again ? this.reason() : null), this.t('shift.closed'));
    if (!result) return;
    if (!result.ok && result.problem === 'DIFFERS') {
      if (again) this.told.set({ error: true, text: this.t('shift.REASON') });
      this.differs.set({ expected: result.expectedPaise, counted: cash });
      return this.focus('#reason');
    }
    if (!result.ok) return;
    this.differs.set(null);
    this.counted.set('');
    this.reason.set('');
  }
}
