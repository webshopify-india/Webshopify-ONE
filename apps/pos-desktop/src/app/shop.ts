import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { posDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import type { ClockFault } from '../../counter/clock';
import type { AccountState, CounterBridge, JoinResult } from '../../counter/contract';
import { indianTime } from './time';

/** The shop this counter belongs to: joined with a one-time code, then shown with how up to date it is. */
@Component({
  selector: 'ws-shop-setup',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': '$event.preventDefault(); closed.emit()' },
  templateUrl: './shop.html',
  styleUrl: './setup.scss',
})
export class ShopSetup implements OnInit {
  readonly lang = input.required<Lang>();
  readonly closed = output<void>();
  private readonly page = inject(DOCUMENT);
  private readonly gone = inject(DestroyRef);
  private readonly counter = this.page.defaultView?.counter as CounterBridge;

  protected readonly ready = signal(false);
  protected readonly account = signal<AccountState | null>(null);
  protected readonly waiting = signal(0);
  protected readonly clock = signal<ClockFault | null>(null);
  /** Without a shop, or removed from it: Enter joins one. */
  protected readonly joins = computed(() => this.account()?.removed ?? true);
  protected readonly code = signal('');
  protected readonly busy = signal(false);
  protected readonly told = signal<string | null>(null);

  protected t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, this.lang(), key, params);
  protected when = indianTime;

  async ngOnInit(): Promise<void> {
    await this.look();
    this.focus();
    const every = setInterval(() => void (this.busy() ? undefined : this.look()), 2_000);
    this.gone.onDestroy(() => clearInterval(every));
  }

  private focus(): void {
    setTimeout(() => (this.page.querySelector<HTMLElement>('ws-shop-setup input') ?? this.page.querySelector<HTMLElement>('ws-shop-setup button[type=submit]'))?.focus());
  }

  private async look(): Promise<void> {
    try {
      const s = await this.counter.state();
      this.account.set(s.account);
      this.waiting.set(s.waiting);
      this.clock.set(s.clock);
      this.ready.set(true);
    } catch {
      this.told.set('stopped');
    }
  }

  private async during(work: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.told.set(null);
    try {
      await work();
    } catch (error) {
      console.error(error);
      this.told.set('stopped');
    } finally {
      this.busy.set(false);
    }
  }

  protected join(): Promise<void> {
    return this.during(async () => {
      const result: JoinResult = await this.counter.join(this.code());
      if (result !== 'ok') return this.told.set(`shop.join.${result}`);
      await this.look();
      this.focus();
    });
  }

  protected dateIsRight(): Promise<void> {
    return this.during(async () => {
      await this.counter.dateIsRight();
      await this.look();
    });
  }

  protected chooseCopy(): Promise<void> {
    return this.during(async () => {
      await this.counter.copyTo();
      await this.look();
    });
  }

  protected refresh(): Promise<void> {
    return this.during(async () => {
      await this.counter.refresh();
      await this.look();
    });
  }
}
